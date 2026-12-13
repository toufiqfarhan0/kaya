"""Chronological SelfGraph -> HydraDB 0.5.0 ingestion of all 826 S&P 10-K chunks."""

from __future__ import annotations

import argparse
import asyncio
import dataclasses
import json
import time
from collections import defaultdict
from pathlib import Path

from kaya.config import DATA_DIR, get_settings
from kaya.data import BenchmarkQuestion, FilingChunk, load_benchmark
from kaya.db import make_selfgraph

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


def select_tier0_source_ids(questions: list[BenchmarkQuestion], top_n_questions: int = 16) -> set[str]:
    """Collect gold source chunk IDs for the highest-priority showcase multi-hop questions."""
    prioritized = sorted(
        questions,
        key=lambda q: (
            0
            if q.document_relationship == "inter_document_cross_company"
            else 1
            if q.document_relationship == "inter_document_same_company"
            else 2,
            -q.hop_count,
            q.question_id,
        ),
    )
    # Pick diverse questions across companies/patterns so workbench showcase covers 2-hop & 3-hop chains
    sids: set[str] = set()
    seen_pairs: set[tuple[tuple[str, ...], str]] = set()
    picked_count = 0
    for q in prioritized:
        key = (q.tickers_in_hops, q.document_relationship)
        if key in seen_pairs and picked_count < top_n_questions // 2:
            continue
        seen_pairs.add(key)
        sids.update(q.gold_source_ids)
        picked_count += 1
        if picked_count >= top_n_questions:
            break
    return sids


def select_balanced_source_ids(questions: list[BenchmarkQuestion]) -> list[str]:
    """Order gold source IDs so incremental ingestion completes balanced questions across all slices."""
    buckets: dict[str, list[BenchmarkQuestion]] = defaultdict(list)
    for q in sorted(questions, key=lambda x: (-x.hop_count, x.question_id)):
        buckets[q.document_relationship].append(q)

    ordered_sids: list[str] = []
    seen_sids: set[str] = set()
    # Cycle through cross_company, inter_document_same_company (cross-year), and intra_document
    keys = ["inter_document_same_company", "inter_document_cross_company", "intra_document"]
    max_len = max((len(buckets[k]) for k in keys), default=0)
    for i in range(max_len):
        for k in keys:
            if i < len(buckets[k]):
                for sid in buckets[k][i].gold_source_ids:
                    if sid not in seen_sids:
                        seen_sids.add(sid)
                        ordered_sids.append(sid)
    return ordered_sids


async def ingest_chunks(
    *,
    limit: int = 0,
    concurrency: int = 1,
    pace_seconds: float = 4.5,
    reset_progress: bool = False,
    tier0_only: bool = False,
    key_index: int = 0,
) -> dict:
    settings = get_settings()
    keys = settings.gemini_api_keys or (settings.gemini_api_key,)
    if key_index > 0 and key_index < len(keys):
        settings = dataclasses.replace(settings, gemini_api_key=keys[key_index])
    chunks, questions, _ = load_benchmark()
    tier0_ids = select_tier0_source_ids(questions, top_n_questions=16)

    done_ids = set() if reset_progress else load_ingested_ids()
    tier0_chunks = [c for c in chunks if c.source_id in tier0_ids and c.source_id not in done_ids]

    balanced_sids = select_balanced_source_ids(questions)
    rank_map = {sid: idx for idx, sid in enumerate(balanced_sids)}
    rest_chunks = [c for c in chunks if c.source_id not in tier0_ids and c.source_id not in done_ids]
    rest_chunks.sort(key=lambda c: (rank_map.get(c.source_id, 999999), c.fiscal_year, c.source_id))

    if tier0_only:
        pending = sorted(tier0_chunks, key=lambda c: (c.fiscal_year, c.source_id))
    else:
        t0_sorted = sorted(tier0_chunks, key=lambda c: (c.fiscal_year, c.source_id))
        if limit > 0:
            rem_limit = max(0, limit - len(t0_sorted))
            # Pick top balanced rest_chunks, then sort picked slice chronologically (FY2022 -> 2023 -> 2024)
            picked_rest = sorted(rest_chunks[:rem_limit], key=lambda c: (c.fiscal_year, c.source_id))
            pending = t0_sorted + picked_rest
        else:
            pending = t0_sorted + sorted(rest_chunks, key=lambda c: (c.fiscal_year, c.source_id))

    if limit > 0 and tier0_only:
        pending = pending[:limit]

    phases: list[tuple[str, list[FilingChunk]]] = []
    if pending:
        t0_set = {c.source_id for c in tier0_chunks}
        p_tier0 = [c for c in pending if c.source_id in t0_set]
        p_rest = [c for c in pending if c.source_id not in t0_set]
        if p_tier0:
            phases.append(("Tier-0 Showcase", p_tier0))
        if p_rest:
            by_year: dict[int, list[FilingChunk]] = defaultdict(list)
            for c in p_rest:
                by_year[c.fiscal_year].append(c)
            for yr in sorted(by_year.keys()):
                phases.append((f"FY{yr}", by_year[yr]))

    print(
        f"Ingesting into HydraDB namespace='{settings.namespace}' "
        f"(entities=gemini-3.5-flash-lite, relations=gemini-3.1-flash-lite, embedder={settings.embed_model}): "
        f"{len(pending)} pending ({len(tier0_chunks)} Tier-0) / {len(chunks)} total chunks",
        flush=True,
    )

    t0 = time.perf_counter()
    total_entities = 0
    total_relations = 0
    total_warnings = 0
    errors: list[str] = []

    graph = make_selfgraph(
        settings,
        with_llm=True,
        entities_model="gemini-3.5-flash-lite",
        relations_model="gemini-3.1-flash-lite",
    )
    sem = asyncio.Semaphore(concurrency)

    async with graph:
        for phase_name, phase_chunks in phases:
            print(f"--- {phase_name}: {len(phase_chunks)} chunks ---", flush=True)

            async def _one(chunk: FilingChunk) -> tuple[str, int, int, int, str | None]:
                text_with_header = (
                    f"[{chunk.source_id}] [{chunk.ticker} Form 10-K, FY{chunk.fiscal_year}, {chunk.page_id}]\n"
                    f"{chunk.text}"
                )
                async with sem:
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
                            await asyncio.sleep(20.0)
                            return (chunk.source_id, 0, 0, len(res.warnings), fatal_errs[0].message)
                        elapsed = time.perf_counter() - t_start
                        if pace_seconds > elapsed:
                            await asyncio.sleep(pace_seconds - elapsed)
                        return (
                            chunk.source_id,
                            len(res.entities),
                            len(res.relations),
                            len(res.warnings),
                            None,
                        )
                    except Exception as exc:  # noqa: BLE001
                        await asyncio.sleep(10.0)
                        return (chunk.source_id, 0, 0, 0, str(exc))

            for start in range(0, len(phase_chunks), 4):
                batch = phase_chunks[start : start + 4]
                results = await asyncio.gather(*[_one(c) for c in batch])
                for sid, ne, nr, nw, err in results:
                    if err is None:
                        done_ids.add(sid)
                        total_entities += ne
                        total_relations += nr
                        total_warnings += nw
                    else:
                        errors.append(f"{sid}: {err[:160]}")
                save_ingested_ids(done_ids)
                elapsed = time.perf_counter() - t0
                print(
                    f"  {phase_name} progress: {len(done_ids)}/{len(chunks)} chunks | "
                    f"+{total_entities} entities, +{total_relations} rels, {len(errors)} errs | {elapsed:.1f}s",
                    flush=True,
                )

        readiness = await graph.readiness()
        counts = dict(readiness.counts) if readiness.counts else {}

    summary = {
        "namespace": settings.namespace,
        "ingested_chunks": len(done_ids),
        "total_chunks": len(chunks),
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
    parser.add_argument("--limit", type=int, default=0, help="Ingest first N chunks (0 = all 826)")
    parser.add_argument("--concurrency", type=int, default=1)
    parser.add_argument("--pace-seconds", type=float, default=4.5)
    parser.add_argument("--reset-progress", action="store_true")
    parser.add_argument("--tier0-only", action="store_true", help="Ingest only showcase Tier-0 multi-hop chunks")
    parser.add_argument("--key-index", type=int, default=0, help="Index into configured Gemini API keys (0=primary, 1=GEMINI_API_KEY_1)")
    args = parser.parse_args()
    asyncio.run(
        ingest_chunks(
            limit=args.limit,
            concurrency=args.concurrency,
            pace_seconds=args.pace_seconds,
            reset_progress=args.reset_progress,
            tier0_only=args.tier0_only,
            key_index=args.key_index,
        )
    )


if __name__ == "__main__":
    main()
