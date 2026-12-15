"""Blind chronological SelfGraph -> HydraDB 0.5.0 ingestion over SEC 10-K corpus chunks.

Ingests chunks strictly in chronological filing order (FY2022 -> FY2023 -> FY2024)
without inspecting test questions.
"""

from __future__ import annotations

import argparse
import asyncio
import dataclasses
import hashlib
import io
import json
import logging
import re
import time
from collections import defaultdict
from pathlib import Path

from pypdf import PdfReader

from kaya.config import DATA_DIR, Settings, get_settings
from kaya.data import COHORT_TICKERS, FilingChunk, load_benchmark
from kaya.db import HydraHTTPClient, make_selfgraph

EXTRACTION_INSTRUCTIONS = {
    "entities": (
        "Extract financial entities from SEC 10-K filings: companies (ORG), subsidiaries/JVs (COMP), "
        "regulators (ORG_REG), executives (PERSON), business segments (SEGMENT), financial instruments/debt (FIN_INST), "
        "financial metrics (FIN_METRIC), risk factors (RISK_FACTOR), products (PRODUCT), and locations (GPE). "
        "Keep every entity name concise (1 to 5 words max) and always include the specific company name or ticker "
        "(e.g., 'Intel Corporation (INTC)', 'Exxon Mobil (XOM)'). Put real ticker symbols and official legal names in aliases. "
        "NEVER use or alias generic placeholder nouns such as 'Company', 'the Company', 'Registrant', 'Issuer', "
        "'Corporation', 'Subsidiary', 'Partnership', 'Bank', or 'Firm'."
    ),
    "relations": (
        "Extract factual corporate, ownership, financing, regulatory, executive, and risk-impact relationships "
        "with exact percentages, dollar amounts, and dates in properties."
    ),
}


def progress_path(namespace: str | None = None) -> Path:
    ns = namespace or get_settings().namespace
    return DATA_DIR / "cache" / f"ingested_sources_{ns}.json"


def load_ingested_ids(path: Path | None = None) -> set[str]:
    target = path or progress_path()
    if not target.exists():
        return set()
    return set(json.loads(target.read_text(encoding="utf-8")))


def save_ingested_ids(ids: set[str], path: Path | None = None) -> None:
    target = path or progress_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(sorted(ids), indent=2), encoding="utf-8")


UPLOADS_DIR = DATA_DIR / "uploads"


def load_uploaded_chunks(uploads_dir: Path = UPLOADS_DIR) -> list[FilingChunk]:
    """Load any user-ingested filings persisted under data/uploads/."""
    if not uploads_dir.exists():
        return []
    loaded: list[FilingChunk] = []
    for file in sorted(uploads_dir.glob("*.json")):
        try:
            items = json.loads(file.read_text(encoding="utf-8"))
            for row in items:
                loaded.append(FilingChunk(**row))
        except Exception as exc:  # noqa: BLE001
            logging.getLogger(__name__).debug("Skipped corrupt upload cache %s: %s", file.name, exc)
    return loaded


def extract_pdf_pages(raw_bytes: bytes) -> list[tuple[int, str]]:
    """Extract readable per-page text from an uploaded PDF filing."""
    reader = PdfReader(io.BytesIO(raw_bytes))
    pages: list[tuple[int, str]] = []
    for idx, page in enumerate(reader.pages, start=1):
        txt = (page.extract_text() or "").strip()
        if txt:
            pages.append((idx, txt))
    return pages


def chunk_document(
    *,
    ticker: str,
    fiscal_year: int,
    source_file: str,
    text: str | None = None,
    pdf_bytes: bytes | None = None,
    max_chars: int = 3600,
    start_idx: int = 10000,
) -> list[FilingChunk]:
    """Split uploaded PDF or plain text into dated FilingChunk objects ready for HydraDB."""
    clean_ticker = re.sub(r"[^A-Za-z0-9_.-]", "", ticker.upper())[:12] or "CUSTOM"
    clean_file = re.sub(r"[^A-Za-z0-9_.-]", "_", source_file.strip()) or f"{clean_ticker}_10k_{fiscal_year}.txt"
    event_time = f"{fiscal_year}-12-31T23:59:59Z"

    raw_pages: list[tuple[int, str]] = []
    if pdf_bytes:
        raw_pages = extract_pdf_pages(pdf_bytes)
    elif text:
        raw_pages = [(1, text.strip())]

    out: list[FilingChunk] = []
    seq = start_idx
    for page_num, page_text in raw_pages:
        parts: list[str] = []
        cur: list[str] = []
        cur_len = 0
        for para in re.split(r"\n\s*\n", page_text):
            para = para.strip()
            if not para:
                continue
            if cur_len + len(para) + 2 > max_chars and cur:
                parts.append("\n\n".join(cur))
                cur = [para]
                cur_len = len(para)
            else:
                cur.append(para)
                cur_len += len(para) + 2
        if cur:
            parts.append("\n\n".join(cur))
        if not parts and page_text.strip():
            parts = [page_text[i : i + max_chars] for i in range(0, len(page_text), max_chars)]

        for chunk_num, body in enumerate(parts, start=1):
            page_id = f"page_{page_num}"
            chunk_id = f"chunk_{chunk_num}"
            sid = f"{clean_file}#{page_id}#{chunk_id}"
            out.append(
                FilingChunk(
                    idx=seq,
                    source_id=sid,
                    source_file=clean_file,
                    ticker=clean_ticker,
                    fiscal_year=fiscal_year,
                    event_time=event_time,
                    page_id=page_id,
                    chunk_id=chunk_id,
                    text=body,
                )
            )
            seq += 1
    return out


async def ingest_live_chunks(
    chunks_slice: list[FilingChunk],
    settings: Settings | None = None,
    *,
    persist: bool = True,
) -> dict:
    """Ingest user-uploaded filing chunks into HydraDB via SelfGraph with temporal contradiction checks."""
    if not chunks_slice:
        raise ValueError("No readable text chunks could be extracted from the uploaded filing.")
    s = settings or get_settings()
    if not s.gemini_api_key:
        raise RuntimeError("GEMINI_API_KEY is required for live entity and relation extraction.")

    graph = make_selfgraph(
        s,
        with_llm=True,
        entities_model=s.llm_model,
        relations_model=getattr(s, "relations_model", s.llm_model),
    )
    nodes_out: list[dict] = []
    edges_out: list[dict] = []
    seen_n: set[str] = set()
    seen_e: set[str] = set()
    warnings: list[str] = []

    async with graph:
        for chunk in chunks_slice:
            text_with_header = (
                f"[{chunk.source_id}] [{chunk.ticker} Form 10-K, FY{chunk.fiscal_year}, {chunk.page_id}]\n"
                f"{chunk.text}"
            )
            res = await graph.insert.text(
                text_with_header,
                source_id=chunk.source_id,
                event_time=chunk.event_time,
                metadata={
                    "ticker": chunk.ticker,
                    "fiscal_year": chunk.fiscal_year,
                    "source_file": chunk.source_file,
                    "page_id": chunk.page_id,
                    "chunk_id": chunk.chunk_id,
                },
                instructions=EXTRACTION_INSTRUCTIONS,
                chunking="markdown",
            )
            for ent in res.entities:
                if ent.id not in seen_n:
                    seen_n.add(ent.id)
                    nodes_out.append({"id": ent.id, "name": ent.name, "type": ent.type})
            for rel in res.relations:
                eid = f"{rel.from_entity}:{rel.type}:{rel.to_entity}"
                if eid not in seen_e:
                    seen_e.add(eid)
                    edges_out.append(
                        {
                            "from": rel.from_entity,
                            "type": rel.type,
                            "to": rel.to_entity,
                            "is_current": bool(rel.is_current),
                            "event_time": str(rel.event_time) if rel.event_time else chunk.event_time,
                        }
                    )
            for w in res.warnings:
                warnings.append(w.message[:140])

    # Check if HydraDB recorded any invalidated/superseded edges mentioning these tickers
    superseded: list[dict] = []
    try:
        http = HydraHTTPClient(s)
        r = await asyncio.to_thread(
            http.query,
            "MATCH (a:Entity {ns: $ns})-[rel:RELATES]->(b) WHERE rel.ns = $ns AND rel.is_current = false "
            "RETURN a.sid AS from_entity, rel.etype AS relation, b.sid AS to_entity, "
            "rel.event_time AS event_time, rel.invalidated_at AS invalidated_at LIMIT 60",
            read_only=True,
            parameters={"ns": s.namespace},
        )
        cols = r.get("columns", [])
        tickers_lower = {c.ticker.lower() for c in chunks_slice}
        for row in r.get("rows", []):
            rec = dict(zip(cols, row, strict=False))
            hay = f"{rec.get('from_entity', '')} {rec.get('to_entity', '')}".lower()
            if any(t in hay for t in tickers_lower):
                superseded.append(rec)
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).debug("Superseded relation check skipped: %s", exc)

    if persist:
        UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha1(chunks_slice[0].source_id.encode("utf-8")).hexdigest()[:10]
        save_path = UPLOADS_DIR / f"{chunks_slice[0].ticker}_{chunks_slice[0].fiscal_year}_{digest}.json"
        save_path.write_text(
            json.dumps([dataclasses.asdict(c) for c in chunks_slice], indent=2),
            encoding="utf-8",
        )

    return {
        "source_ids": [c.source_id for c in chunks_slice],
        "chunks_added": len(chunks_slice),
        "entities_extracted": len(nodes_out),
        "relations_extracted": len(edges_out),
        "nodes": nodes_out[:30],
        "edges": edges_out[:40],
        "superseded_edges": superseded[:20],
        "warnings": warnings[:5],
    }


async def _ingest_slice(
    worker_name: str,
    chunks_slice: list[FilingChunk],
    api_key: str,
    done_ids: set[str],
    lock: asyncio.Lock,
    total_target: int,
    *,
    pace_seconds: float,
    t0: float,
) -> tuple[int, int, int, list[str]]:
    if not chunks_slice:
        return (0, 0, 0, [])

    settings = dataclasses.replace(get_settings(), gemini_api_key=api_key)
    graph = make_selfgraph(
        settings,
        with_llm=True,
        entities_model=settings.llm_model,
        relations_model=getattr(settings, "relations_model", settings.llm_model),
    )

    entities_added = 0
    relations_added = 0
    warnings_count = 0
    errors: list[str] = []

    by_year: dict[int, list[FilingChunk]] = defaultdict(list)
    for c in chunks_slice:
        by_year[c.fiscal_year].append(c)

    async with graph:
        for yr in sorted(by_year.keys()):
            yr_chunks = by_year[yr]
            print(f"  [{worker_name}] FY{yr}: {len(yr_chunks)} chunks", flush=True)
            for idx, chunk in enumerate(yr_chunks, start=1):
                text_with_header = (
                    f"[{chunk.source_id}] [{chunk.ticker} Form 10-K, FY{chunk.fiscal_year}, {chunk.page_id}]\n"
                    f"{chunk.text}"
                )
                t_start = time.perf_counter()
                try:
                    res = await graph.insert.text(
                        text_with_header,
                        source_id=chunk.source_id,
                        event_time=chunk.event_time,
                        metadata={
                            "ticker": chunk.ticker,
                            "fiscal_year": chunk.fiscal_year,
                            "source_file": chunk.source_file,
                            "page_id": chunk.page_id,
                            "chunk_id": chunk.chunk_id,
                        },
                        instructions=EXTRACTION_INSTRUCTIONS,
                        chunking="markdown",
                    )
                    fatal_errs = [
                        w
                        for w in res.warnings
                        if w.code == "extraction_partial_failure"
                        and ("429" in w.message or "RESOURCE_EXHAUSTED" in w.message or "timed out" in w.message.lower())
                    ]
                    if fatal_errs and len(res.entities) == 0:
                        errors.append(f"{chunk.source_id}: {fatal_errs[0].message[:140]}")
                        await asyncio.sleep(18.0)
                    else:
                        entities_added += len(res.entities)
                        relations_added += len(res.relations)
                        warnings_count += len(res.warnings)
                        async with lock:
                            done_ids.add(chunk.source_id)
                            save_ingested_ids(done_ids)
                except Exception as exc:  # noqa: BLE001
                    errors.append(f"{chunk.source_id}: {str(exc)[:140]}")
                    await asyncio.sleep(12.0)

                elapsed_call = time.perf_counter() - t_start
                if pace_seconds > elapsed_call:
                    await asyncio.sleep(pace_seconds - elapsed_call)

                if idx % 5 == 0 or idx == len(yr_chunks):
                    print(
                        f"  [{worker_name}] FY{yr} {idx}/{len(yr_chunks)} | "
                        f"total_done={len(done_ids)}/{total_target} | "
                        f"+{entities_added} ent, +{relations_added} rel, {len(errors)} err | "
                        f"{time.perf_counter() - t0:.1f}s",
                        flush=True,
                    )

    return (entities_added, relations_added, warnings_count, errors)


async def ingest_chunks(
    *,
    limit: int = 0,
    pace_seconds: float = 5.2,
    reset_progress: bool = False,
    cohort_only: bool = True,
    key_index: int = 0,
    dual_keys: bool = True,
) -> dict:
    settings = get_settings()
    chunks, _questions, _ = load_benchmark()
    scoped_chunks = [c for c in chunks if c.ticker in COHORT_TICKERS] if cohort_only else chunks

    done_ids = set() if reset_progress else load_ingested_ids()
    # Strictly chronological filing order; never touches test questions
    pending = sorted(
        [c for c in scoped_chunks if c.source_id not in done_ids],
        key=lambda c: (c.fiscal_year, c.idx, c.source_id),
    )
    if limit > 0:
        pending = pending[:limit]

    keys = list(settings.gemini_api_keys or (settings.gemini_api_key,))
    print(
        f"Ingesting scope={'15-co cohort' if cohort_only else 'full 826'} "
        f"into namespace='{settings.namespace}' ({len(pending)} pending / {len(scoped_chunks)} scoped, "
        f"{len(done_ids)} already done, keys={len(keys)}, pace={pace_seconds}s)",
        flush=True,
    )

    t0 = time.perf_counter()
    lock = asyncio.Lock()

    if dual_keys and len(keys) >= 2 and len(pending) >= 4:
        # Allocate 30% to Key 0 (~190 RPD headroom left on 3.5-flash-lite) and 70% to Key 1 (~414 RPD headroom)
        # Interleave cleanly within each fiscal year so FY2022 finishes before FY2023/FY2024
        worker_0_chunks: list[FilingChunk] = []
        worker_1_chunks: list[FilingChunk] = []
        for idx, ch in enumerate(pending):
            if idx % 10 < 3:
                worker_0_chunks.append(ch)
            else:
                worker_1_chunks.append(ch)
        r0, r1 = await asyncio.gather(
            _ingest_slice("key0", worker_0_chunks, keys[0], done_ids, lock, len(scoped_chunks), pace_seconds=pace_seconds, t0=t0),
            _ingest_slice("key1", worker_1_chunks, keys[1], done_ids, lock, len(scoped_chunks), pace_seconds=pace_seconds, t0=t0),
        )
        total_entities = r0[0] + r1[0]
        total_relations = r0[1] + r1[1]
        total_warnings = r0[2] + r1[2]
        errors = r0[3] + r1[3]
    else:
        chosen = keys[key_index] if key_index < len(keys) else keys[0]
        total_entities, total_relations, total_warnings, errors = await _ingest_slice(
            f"key{key_index}", pending, chosen, done_ids, lock, len(scoped_chunks), pace_seconds=pace_seconds, t0=t0
        )

    counts = {}
    async with make_selfgraph(settings, with_llm=False) as g:
        rd = await g.readiness()
        counts = dict(rd.counts) if rd.counts else {}

    summary = {
        "namespace": settings.namespace,
        "scope": "cohort" if cohort_only else "all",
        "ingested_chunks": len(done_ids),
        "scoped_total_chunks": len(scoped_chunks),
        "total_corpus_chunks": len(chunks),
        "new_entities": total_entities,
        "new_relations": total_relations,
        "warnings": total_warnings,
        "errors": len(errors),
        "error_samples": errors[:5],
        "graph_counts": counts,
        "elapsed_seconds": round(time.perf_counter() - t0, 2),
    }
    print("Ingestion summary:", json.dumps(summary, indent=2), flush=True)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int, default=0, help="Ingest first N pending chunks (0 = all pending)")
    parser.add_argument("--pace-seconds", type=float, default=5.2, help="Per-key pacing (~11.5 RPM < 15 RPM limit)")
    parser.add_argument("--reset-progress", action="store_true")
    parser.add_argument("--all-corpus", action="store_true", help="Ingest all 826 chunks instead of 14-company cohort")
    parser.add_argument("--key-index", type=int, default=0)
    parser.add_argument("--single-key", action="store_true", help="Disable dual-key parallel ingestion")
    args = parser.parse_args()
    asyncio.run(
        ingest_chunks(
            limit=args.limit,
            pace_seconds=args.pace_seconds,
            reset_progress=args.reset_progress,
            cohort_only=not args.all_corpus,
            key_index=args.key_index,
            dual_keys=not args.single_key,
        )
    )


if __name__ == "__main__":
    main()
