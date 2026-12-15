"""FastAPI backend for Kaya: side-by-side Graph vs Vector RAG, Benchmarks, Corpus Explorer, and Cypher."""

from __future__ import annotations

import asyncio
import gc
import json
import logging
import os
import re
import time
from contextlib import asynccontextmanager
from typing import Annotated, ClassVar, Literal

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .config import EVAL_RESULTS_DIR, ROOT_DIR, get_settings
from .data import BenchmarkQuestion, FilingChunk, filter_cohort, load_benchmark
from .db import FIN_SCHEMA, HydraHTTPClient
from .graph_rag import KayaGraphEngine
from .guard import UnsafeCypher, assert_read_only
from .ingest import chunk_document, ingest_live_chunks, load_uploaded_chunks
from .llm import KayaLLM, LLMRateLimitError
from .vector_rag import VectorIndex

FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"

_ISSUER_ALIASES: dict[str, tuple[str, ...]] = {
    "JPM": ("JPMORGAN", "J.P. MORGAN"),
    "GS": ("GOLDMAN SACHS",),
    "BLK": ("BLACKROCK",),
    "MET": ("METLIFE",),
    "COF": ("CAPITAL ONE",),
    "INTC": ("INTEL",),
    "NVDA": ("NVIDIA",),
    "TXN": ("TEXAS INSTRUMENTS",),
    "DUK": ("DUKE ENERGY",),
    "NEE": ("NEXTERA",),
    "XOM": ("EXXON", "EXXONMOBIL"),
    "CAT": ("CATERPILLAR",),
    "GE": ("GENERAL ELECTRIC", "GE AEROSPACE", "GE VERNOVA"),
    "RTX": ("RAYTHEON", "PRATT & WHITNEY"),
    "CMCSA": ("COMCAST", "NBCUNIVERSAL"),
    "BA": ("BOEING",),
    "BAC": ("BANK OF AMERICA",),
    "MS": ("MORGAN STANLEY",),
    "MSFT": ("MICROSOFT",),
    "AAPL": ("APPLE",),
    "GOOGL": ("ALPHABET", "GOOGLE"),
    "AMZN": ("AMAZON",),
    "CVX": ("CHEVRON",),
    "PG": ("PROCTER",),
}

_TEMPORAL_BOILERPLATE: frozenset[str] = frozenset(
    {"company", "the company", "corporation", "registrant", "issuer"}
)


def _is_retired_boilerplate(entity_sid: str | None, entity_name: str | None) -> bool:
    """Return True when a retired relation endpoint is a generic placeholder node."""
    sid_clean = str(entity_sid or "").rsplit(":", 1)[-1].replace("-", " ").replace("_", " ").strip().lower()
    name_clean = re.sub(r"[-_]+", " ", str(entity_name or "")).strip().lower()
    return sid_clean in _TEMPORAL_BOILERPLATE or name_clean in _TEMPORAL_BOILERPLATE


def _entity_hay_matches_ticker(hay_upper: str, hay_norm_upper: str, ticker: str) -> bool:
    """Match a ticker symbol or its issuer aliases against uppercased entity text."""
    pat_t = rf"(?<![A-Z0-9]){re.escape(ticker)}(?![A-Z0-9])"
    if re.search(pat_t, hay_upper) or re.search(pat_t, hay_norm_upper):
        return True
    for alias in _ISSUER_ALIASES.get(ticker, ()):
        pat_a = rf"(?<![A-Z0-9]){re.escape(alias)}(?![A-Z0-9])"
        if re.search(pat_a, hay_upper) or re.search(pat_a, hay_norm_upper):
            return True
    return False


class AppState:
    chunks: ClassVar[list[FilingChunk]] = []
    questions: ClassVar[list[BenchmarkQuestion]] = []
    uploaded_source_ids: ClassVar[set[str]] = set()
    vector_index: VectorIndex | None = None
    graph_engine: KayaGraphEngine | None = None
    llm: KayaLLM | None = None
    cached_counts: ClassVar[dict] = {}
    cached_counts_ts: ClassVar[float] = 0.0
    cached_ready: ClassVar[bool] = False


state = AppState()
_engine_lock: asyncio.Lock | None = None
_health_lock: asyncio.Lock | None = None


def _get_engine_lock() -> asyncio.Lock:
    global _engine_lock
    if _engine_lock is None:
        _engine_lock = asyncio.Lock()
    return _engine_lock


def _get_health_lock() -> asyncio.Lock:
    global _health_lock
    if _health_lock is None:
        _health_lock = asyncio.Lock()
    return _health_lock


async def _get_graph_engine() -> KayaGraphEngine:
    async with _get_engine_lock():
        if state.graph_engine is None:
            engine = KayaGraphEngine(state.chunks)
            await engine.__aenter__()
            state.graph_engine = engine
        return state.graph_engine


async def _refresh_health_cache() -> None:
    lock = _get_health_lock()
    if lock.locked():
        return
    async with lock:
        state.cached_counts_ts = time.monotonic()
        http_client = HydraHTTPClient()
        hydradb_ok = await asyncio.to_thread(http_client.ready)
        state.cached_ready = hydradb_ok
        if hydradb_ok:
            ns = get_settings().namespace
            try:
                # Lightweight parallel HTTP OpenCypher counts (~5-13s total, safe in low-memory and full modes)
                ent_q = asyncio.to_thread(
                    http_client.query,
                    "MATCH (n:Entity {ns: $ns}) RETURN count(*) AS cnt",
                    read_only=True,
                    parameters={"ns": ns},
                )
                rel_q = asyncio.to_thread(
                    http_client.query,
                    "MATCH (:Entity {ns: $ns})-[r:RELATES]->() WHERE r.ns = $ns RETURN count(*) AS cnt",
                    read_only=True,
                    parameters={"ns": ns},
                )
                sv_q = asyncio.to_thread(
                    http_client.query,
                    "MATCH (sv:SourceVersion {ns: $ns}) RETURN sv.source_id AS sid LIMIT 5000",
                    read_only=True,
                    parameters={"ns": ns},
                )
                ent_res, rel_res, sv_res = await asyncio.gather(ent_q, rel_q, sv_q)
                ent_cnt = int((ent_res.get("rows") or [[0]])[0][0] or 0)
                rel_cnt = int((rel_res.get("rows") or [[0]])[0][0] or 0)
                sids = {row[0] for row in (sv_res.get("rows") or []) if row and row[0]}
                state.cached_counts = {
                    "entities": ent_cnt,
                    "relations": rel_cnt,
                    "sources": len(sids) or (len(state.graph_engine._sv_to_sid) if state.graph_engine is not None else 0),
                }
            except Exception as exc:  # noqa: BLE001
                logging.getLogger(__name__).warning("Health refresh failed: %s", exc)
                if state.graph_engine is not None and not state.cached_counts:
                    state.cached_counts = {"sources": len(state.graph_engine._sv_to_sid)}
        state.cached_counts_ts = time.monotonic()


async def _hydradb_boot_watcher() -> None:
    """Wait in the background until loopback or compose HydraDB finishes startup."""
    http_client = HydraHTTPClient()
    for _ in range(90):
        ready = await asyncio.to_thread(http_client.ready)
        state.cached_ready = ready
        if ready:
            await _refresh_health_cache()
            return
        await asyncio.sleep(2.0)


@asynccontextmanager
async def lifespan(app: FastAPI):
    chunks, questions, _ = load_benchmark()
    uploaded = load_uploaded_chunks()
    seen_sids = {c.source_id for c in chunks}
    extra_uploaded = [c for c in uploaded if c.source_id not in seen_sids]
    state.uploaded_source_ids = {c.source_id for c in extra_uploaded}
    all_chunks = [*chunks, *extra_uploaded]
    state.chunks = all_chunks
    state.questions = questions
    state.vector_index = await asyncio.to_thread(VectorIndex, all_chunks)
    try:
        state.llm = KayaLLM()
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).warning("LLM client disabled at startup: %s", exc)
        state.llm = None
    http_client = HydraHTTPClient()
    state.cached_ready = await asyncio.to_thread(http_client.ready)
    watcher = asyncio.create_task(_hydradb_boot_watcher())
    try:
        yield
    finally:
        watcher.cancel()
        try:
            await watcher
        except asyncio.CancelledError:
            pass
    if state.graph_engine is not None:
        try:
            await state.graph_engine.__aexit__(None, None, None)
        except Exception as exc:  # noqa: BLE001
            logging.getLogger(__name__).debug("Graph engine shutdown warning: %s", exc)
        state.graph_engine = None


app = FastAPI(
    title="Kaya — SEC 10-K Risk Graph",
    version="0.1.0",
    lifespan=lifespan,
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class QueryRequest(BaseModel):
    question: str = Field(min_length=3, max_length=2000)
    as_of: str | None = None
    mode: Literal["compare", "all", "kaya", "vector"] = "compare"


class CypherRequest(BaseModel):
    query: str = Field(min_length=5, max_length=4000)


class TemporalDiffRequest(BaseModel):
    question: str = Field(min_length=3, max_length=2000)
    ticker: str | None = None
    earlier_as_of: str = "2022-12-31T23:59:59Z"
    later_as_of: str = ""
    include_synthesis: bool = True


class IngestTextRequest(BaseModel):
    ticker: str = Field(min_length=1, max_length=12)
    fiscal_year: int = Field(ge=2015, le=2030, default=2024)
    title: str = Field(default="Uploaded Filing Excerpt", max_length=160)
    text: str = Field(min_length=40, max_length=250_000)


async def _ensure_hydradb_ready(timeout_s: float = 15.0) -> None:
    if state.cached_ready:
        return
    deadline = time.monotonic() + timeout_s
    client = HydraHTTPClient()
    while time.monotonic() < deadline:
        if await asyncio.to_thread(client.ready):
            state.cached_ready = True
            return
        await asyncio.sleep(1.0)
    raise HTTPException(
        status_code=503,
        detail="HydraDB store is still warming up; retry in a few seconds.",
        headers={"Retry-After": "5"},
    )


@app.get("/api/health")
async def health():
    counts_stale = state.cached_counts_ts > 0.0 and (time.monotonic() - state.cached_counts_ts) > 3600.0
    missing_counts = (
        state.cached_ready
        and state.cached_counts.get("entities") is None
        and os.getenv("KAYA_LOW_MEMORY") != "1"
        and state.cached_counts_ts > 0.0
        and (time.monotonic() - state.cached_counts_ts) > 30.0
    )
    if counts_stale or missing_counts:
        state.cached_counts_ts = time.monotonic()
        asyncio.create_task(_refresh_health_cache())
    hydradb_ok = state.cached_ready
    counts = state.cached_counts
    return {
        "status": "ok" if hydradb_ok else "warming",
        "hydradb_ready": hydradb_ok,
        "namespace": get_settings().namespace,
        "llm_model": get_settings().llm_model,
        "embed_model": get_settings().embed_model,
        "corpus_chunks": len(state.chunks),
        "benchmark_questions": len(state.questions),
        "graph_counts": counts,
    }


@app.get("/api/examples")
def list_examples(limit: int = 12):
    """Curated multi-hop examples over the 14-company cohort spanning 3-hop, cross-year, and cross-company chains."""
    _, cohort_qs = filter_cohort(state.chunks, state.questions)
    pool = cohort_qs or state.questions
    prioritized = sorted(
        pool,
        key=lambda q: (
            0 if q.document_relationship == "inter_document_cross_company" else 1 if q.document_relationship == "inter_document_same_company" else 2,
            -q.hop_count,
            q.question_id,
        ),
    )
    chosen: list[BenchmarkQuestion] = []
    seen_signatures: set[tuple[tuple[str, ...], tuple[int, ...], str]] = set()
    # First pass: pick distinct (tickers, years, relationship) examples
    for q in prioritized:
        sig = (q.tickers_in_hops, q.years_in_hops, q.document_relationship)
        if sig not in seen_signatures:
            seen_signatures.add(sig)
            chosen.append(q)
            if len(chosen) >= limit:
                break
    if len(chosen) < limit:
        chosen_ids = {q.question_id for q in chosen}
        for q in prioritized:
            if q.question_id not in chosen_ids:
                chosen.append(q)
                if len(chosen) >= limit:
                    break

    picked = [
        {
            "question_id": q.question_id,
            "question": q.question,
            "gold_answer": q.answer,
            "hop_count": q.hop_count,
            "document_relationship": q.document_relationship,
            "pattern": q.pattern,
            "tickers": list(q.tickers_in_hops),
            "years": list(q.years_in_hops),
            "gold_sources": list(q.gold_source_ids),
        }
        for q in chosen
    ]
    return {"examples": picked, "total_questions": len(state.questions)}


async def _safe_llm_answer(question: str, context: str):
    if state.llm is None:
        raise HTTPException(
            status_code=503,
            detail="GEMINI_API_KEY is not configured; set it in .env or environment variables for live synthesis.",
        )
    try:
        return await asyncio.to_thread(state.llm.answer, question, context)
    except LLMRateLimitError as exc:
        raise HTTPException(
            status_code=429,
            detail="Gemini API rate limit reached across fallback models. Wait a few seconds and retry.",
        ) from exc
    except Exception as exc:
        logging.getLogger("kaya").exception("LLM synthesis failed")
        raise HTTPException(status_code=503, detail=f"LLM synthesis failed: {str(exc).splitlines()[0][:200]}") from exc


@app.post("/api/query")
async def run_query(req: QueryRequest):
    if state.vector_index is None:
        raise HTTPException(status_code=503, detail="Backend still initializing")
    if req.mode in ("compare", "all", "kaya"):
        await _ensure_hydradb_ready()

    out: dict = {"question": req.question, "as_of": req.as_of}

    async def _run_kaya_arm() -> dict:
        engine = await _get_graph_engine()
        gres = await engine.retrieve_evidence(req.question, as_of=req.as_of, budget_tokens=4000, include_answerability=False)
        if gres.answerability == "not_answerable" and not gres.sources:
            return {
                "answer": "Insufficient evidence in the ingested S&P 10-K graph to verify this claim.",
                "answerability": gres.answerability,
                "missing_terms": list(gres.missing_terms),
                "retrieval_ms": round(gres.retrieval_ms, 2),
                "llm_ms": 0.0,
                "total_ms": round(gres.retrieval_ms, 2),
                "input_tokens": 0,
                "output_tokens": 0,
                "cost_usd": 0.0,
                "sources": [],
                "nodes": [],
                "edges": [],
                "path_steps": [],
                "conflicts": [],
            }
        reply = await _safe_llm_answer(req.question, gres.context)
        return {
            "answer": reply.text,
            "answerability": gres.answerability,
            "missing_terms": list(gres.missing_terms),
            "retrieval_ms": round(gres.retrieval_ms, 2),
            "llm_ms": round(reply.latency_ms, 2),
            "total_ms": round(gres.retrieval_ms + reply.latency_ms, 2),
            "input_tokens": reply.input_tokens,
            "output_tokens": reply.output_tokens,
            "cost_usd": round(reply.cost_usd, 6),
            "sources": gres.sources,
            "nodes": gres.nodes[:45],
            "edges": gres.edges[:60],
            "path_steps": gres.path_steps,
            "conflicts": gres.conflicts,
        }

    async def _run_vector_arm() -> dict:
        assert state.vector_index is not None
        vhits, vlat = await asyncio.to_thread(state.vector_index.search_vector, req.question, 6)
        vctx = state.vector_index.format_context(vhits, budget_tokens=4000)
        vreply = await _safe_llm_answer(req.question, vctx)
        return {
            "answer": vreply.text,
            "retrieval_ms": round(vlat, 2),
            "llm_ms": round(vreply.latency_ms, 2),
            "total_ms": round(vlat + vreply.latency_ms, 2),
            "input_tokens": vreply.input_tokens,
            "output_tokens": vreply.output_tokens,
            "cost_usd": round(vreply.cost_usd, 6),
            "sources": [
                {
                    "n": idx,
                    "source_id": h.chunk.source_id,
                    "source_file": h.chunk.source_file,
                    "ticker": h.chunk.ticker,
                    "fiscal_year": h.chunk.fiscal_year,
                    "page_id": h.chunk.page_id,
                    "chunk_id": h.chunk.chunk_id,
                    "score": round(h.score, 4),
                    "text": h.chunk.text,
                }
                for idx, h in enumerate(vhits, start=1)
            ],
        }

    runners = []
    if req.mode in ("compare", "all", "vector"):
        runners.append(("vector_rag", _run_vector_arm))
    if req.mode in ("compare", "all", "kaya"):
        runners.append(("kaya", _run_kaya_arm))

    if os.getenv("KAYA_LOW_MEMORY") == "1":
        for key, fn in runners:
            out[key] = await fn()
            gc.collect()
    else:
        tasks = {key: asyncio.create_task(fn()) for key, fn in runners}
        results = await asyncio.gather(*tasks.values())
        for key, val in zip(tasks.keys(), results, strict=True):
            out[key] = val

    if req.mode == "all":
        hhits, hlat = await asyncio.to_thread(state.vector_index.search_filtered_hybrid, req.question, 6)
        hctx = state.vector_index.format_context(hhits, budget_tokens=4000)
        hreply = await _safe_llm_answer(req.question, hctx)
        out["filtered_hybrid_rag"] = {
            "answer": hreply.text,
            "retrieval_ms": round(hlat, 2),
            "llm_ms": round(hreply.latency_ms, 2),
            "total_ms": round(hlat + hreply.latency_ms, 2),
            "input_tokens": hreply.input_tokens,
            "output_tokens": hreply.output_tokens,
            "cost_usd": round(hreply.cost_usd, 6),
            "sources": [
                {
                    "n": idx,
                    "source_id": h.chunk.source_id,
                    "source_file": h.chunk.source_file,
                    "ticker": h.chunk.ticker,
                    "fiscal_year": h.chunk.fiscal_year,
                    "page_id": h.chunk.page_id,
                    "chunk_id": h.chunk.chunk_id,
                    "score": round(h.score, 4),
                    "text": h.chunk.text,
                }
                for idx, h in enumerate(hhits, start=1)
            ],
        }

    return out


@app.get("/api/benchmarks")
def get_benchmarks():
    bench_path = EVAL_RESULTS_DIR / "benchmark.json"
    base_path = EVAL_RESULTS_DIR / "baselines.json"
    load_path = EVAL_RESULTS_DIR / "load.json"
    data: dict = {"has_full_eval": bench_path.exists(), "has_baselines": base_path.exists()}
    if bench_path.exists():
        data["benchmark"] = json.loads(bench_path.read_text(encoding="utf-8"))
    if base_path.exists():
        data["baselines"] = json.loads(base_path.read_text(encoding="utf-8"))
    if load_path.exists():
        data["load"] = json.loads(load_path.read_text(encoding="utf-8"))
    return data


@app.get("/api/corpus")
def get_corpus(ticker: str | None = None, year: int | None = None, q: str | None = None, offset: int = 0, limit: int = 40):
    filings: dict[str, dict] = {}
    for c in state.chunks:
        entry = filings.setdefault(
            c.source_file,
            {"source_file": c.source_file, "ticker": c.ticker, "fiscal_year": c.fiscal_year, "chunks": 0},
        )
        entry["chunks"] += 1

    needle = (q or "").strip().lower()
    filtered = [
        c
        for c in state.chunks
        if (not ticker or c.ticker == ticker.upper())
        and (not year or c.fiscal_year == year)
        and (not needle or needle in c.text.lower() or needle in c.source_file.lower())
    ]
    safe_offset = max(0, offset)
    safe_limit = max(1, min(limit, 120))
    return {
        "total_filings": len(filings),
        "total_chunks": len(state.chunks),
        "total_filtered": len(filtered),
        "offset": safe_offset,
        "limit": safe_limit,
        "tickers": sorted({c.ticker for c in state.chunks}),
        "years": sorted({c.fiscal_year for c in state.chunks}),
        "filings": sorted(filings.values(), key=lambda f: (f["ticker"], f["fiscal_year"])),
        "chunks": [
            {
                "source_id": c.source_id,
                "source_file": c.source_file,
                "ticker": c.ticker,
                "fiscal_year": c.fiscal_year,
                "page_id": c.page_id,
                "chunk_id": c.chunk_id,
                "uploaded": c.source_id in state.uploaded_source_ids,
                "text": c.text,
            }
            for c in filtered[safe_offset : safe_offset + safe_limit]
        ],
        "schema": {
            "entities": [e.name for e in FIN_SCHEMA.entities],
            "relations": [r.type for r in FIN_SCHEMA.relations],
        },
    }


@app.get("/api/portfolio")
async def get_portfolio(ticker: str | None = None):
    """Issuer-level diligence summary: filings timeline, uploaded documents, and HydraDB retired disclosures."""
    by_ticker: dict[str, dict] = {}
    for c in state.chunks:
        entry = by_ticker.setdefault(
            c.ticker,
            {
                "ticker": c.ticker,
                "fiscal_years": set(),
                "filings": {},
                "chunk_count": 0,
                "uploaded_count": 0,
            },
        )
        entry["fiscal_years"].add(c.fiscal_year)
        entry["chunk_count"] += 1
        if c.source_id in state.uploaded_source_ids:
            entry["uploaded_count"] += 1
        f_entry = entry["filings"].setdefault(
            c.source_file,
            {"source_file": c.source_file, "fiscal_year": c.fiscal_year, "chunks": 0, "uploaded": c.source_id in state.uploaded_source_ids},
        )
        f_entry["chunks"] += 1

    retired_by_ticker: dict[str, list[dict]] = {t: [] for t in by_ticker}
    if state.cached_ready:
        try:
            ns = get_settings().namespace
            client = HydraHTTPClient()
            res = await asyncio.to_thread(
                client.query,
                "MATCH (a:Entity {ns: $ns})-[r:RELATES]->(b) WHERE r.ns = $ns AND r.is_current = false "
                "RETURN a.sid AS from_entity, a.name AS from_name, r.etype AS relation, "
                "b.sid AS to_entity, b.name AS to_name, "
                "r.event_time AS event_time, r.invalidated_at AS invalidated_at LIMIT 200",
                read_only=True,
                parameters={"ns": ns},
            )
            cols = res.get("columns", [])
            for row in res.get("rows", []):
                rec = dict(zip(cols, row, strict=False))
                hay_upper = " ".join(
                    str(rec.get(k) or "")
                    for k in ("from_entity", "from_name", "to_entity", "to_name")
                ).upper()
                hay_norm_upper = re.sub(r"[^A-Z0-9]+", " ", hay_upper)
                for t in by_ticker:
                    if len(retired_by_ticker[t]) >= 12:
                        continue
                    if _entity_hay_matches_ticker(hay_upper, hay_norm_upper, t):
                        retired_by_ticker[t].append(rec)
        except Exception as exc:  # noqa: BLE001
            logging.getLogger(__name__).debug("Portfolio retired relation query skipped: %s", exc)

    selected = ticker.upper() if ticker else None
    issuers = []
    for t in sorted(by_ticker.keys()):
        if selected and t != selected:
            continue
        item = by_ticker[t]
        issuers.append(
            {
                "ticker": t,
                "fiscal_years": sorted(item["fiscal_years"]),
                "chunk_count": item["chunk_count"],
                "uploaded_count": item["uploaded_count"],
                "filings": sorted(item["filings"].values(), key=lambda f: (f["fiscal_year"], f["source_file"])),
                "retired_disclosures": retired_by_ticker.get(t, []),
            }
        )
    return {"total_issuers": len(by_ticker), "issuers": issuers}


async def _register_live_ingest(new_chunks: list[FilingChunk]) -> dict:
    await _ensure_hydradb_ready()
    summary = await ingest_live_chunks(new_chunks, get_settings(), persist=True)
    existing_sids = {c.source_id for c in state.chunks}
    fresh = [c for c in new_chunks if c.source_id not in existing_sids]
    for c in fresh:
        state.chunks.append(c)
        state.uploaded_source_ids.add(c.source_id)
    if state.vector_index is not None:
        await asyncio.to_thread(state.vector_index.add_chunks, fresh)
    if state.graph_engine is not None:
        state.graph_engine.register_chunks(fresh)
        await state.graph_engine.refresh_sources()
    asyncio.create_task(_refresh_health_cache())
    return {"ok": True, **summary}


@app.post("/api/ingest")
async def ingest_text_filing(req: IngestTextRequest):
    """Ingest pasted filing/contract/release text live into HydraDB via SelfGraph."""
    if state.vector_index is None:
        raise HTTPException(status_code=503, detail="Backend still initializing")
    new_chunks = chunk_document(
        ticker=req.ticker,
        fiscal_year=req.fiscal_year,
        source_file=f"{req.ticker.upper()}_{req.title.replace(' ', '_')}_{req.fiscal_year}.txt",
        text=req.text,
        start_idx=10000 + len(state.chunks),
    )
    try:
        return await _register_live_ingest(new_chunks)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc).splitlines()[0][:200]) from exc
    except Exception as exc:
        logging.getLogger("kaya").exception("Live ingestion failed")
        raise HTTPException(status_code=500, detail=f"Live ingestion failed: {str(exc).splitlines()[0][:200]}") from exc


@app.post("/api/ingest-file")
async def ingest_file_filing(
    file: Annotated[UploadFile, File()],
    ticker: Annotated[str, Form(min_length=1, max_length=12)],
    fiscal_year: Annotated[int, Form(ge=2015, le=2030)] = 2024,
):
    """Ingest an uploaded PDF/TXT/MD filing live into HydraDB via SelfGraph."""
    if state.vector_index is None:
        raise HTTPException(status_code=503, detail="Backend still initializing")
    raw = await file.read(12_000_001)
    if not raw or len(raw) > 12_000_000:
        raise HTTPException(status_code=400, detail="File must be non-empty and under 12 MB.")
    filename = file.filename or f"{ticker.upper()}_10k_{fiscal_year}.txt"
    is_pdf = filename.lower().endswith(".pdf") or file.content_type == "application/pdf"
    try:
        new_chunks = chunk_document(
            ticker=ticker,
            fiscal_year=fiscal_year,
            source_file=filename,
            pdf_bytes=raw if is_pdf else None,
            text=None if is_pdf else raw.decode("utf-8", errors="replace"),
            start_idx=10000 + len(state.chunks),
        )
        if not new_chunks:
            raise HTTPException(status_code=400, detail="Could not extract readable text from file.")
        return await _register_live_ingest(new_chunks)
    except HTTPException:
        raise
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc).splitlines()[0][:200]) from exc
    except Exception as exc:
        logging.getLogger("kaya").exception("File ingestion failed")
        raise HTTPException(status_code=500, detail=f"File ingestion failed: {str(exc).splitlines()[0][:200]}") from exc


@app.post("/api/temporal-diff")
async def run_temporal_diff(req: TemporalDiffRequest):
    """Compare a HydraDB temporal snapshot at two dates plus superseded vs active graph edges."""
    if state.vector_index is None:
        raise HTTPException(status_code=503, detail="Backend still initializing")
    await _ensure_hydradb_ready()

    engine = await _get_graph_engine()
    ns = get_settings().namespace
    earlier_iso = req.earlier_as_of.strip() or "2022-12-31T23:59:59Z"
    later_iso = req.later_as_of.strip() or None

    client = HydraHTTPClient()
    retired_cypher = (
        "MATCH (a:Entity {ns: $ns})-[r:RELATES]->(b) "
        "WHERE r.ns = $ns AND r.is_current = false "
        "RETURN a.sid AS from_entity, a.name AS from_name, r.etype AS relation, "
        "b.sid AS to_entity, b.name AS to_name, "
        "r.event_time AS event_time, r.invalidated_at AS invalidated_at LIMIT 400"
    )
    low_mem = os.getenv("KAYA_LOW_MEMORY") == "1"
    earlier_res, later_res, retired_res = await asyncio.gather(
        engine.retrieve_evidence(
            req.question,
            as_of=earlier_iso,
            depth=1 if low_mem else 2,
            k=5 if low_mem else 6,
            budget_tokens=2000 if low_mem else 2500,
            include_historical_subwalks=False,
            include_passage_fallback=not low_mem,
            include_path=False,
        ),
        engine.retrieve_evidence(
            req.question,
            as_of=later_iso,
            depth=1 if low_mem else 2,
            k=5 if low_mem else 6,
            budget_tokens=2000 if low_mem else 2500,
            include_historical_subwalks=False,
            include_passage_fallback=not low_mem,
            include_path=False,
        ),
        asyncio.to_thread(
            client.query, retired_cypher, read_only=True, parameters={"ns": ns}
        ),
    )

    earlier_edges = {e["id"]: e for e in earlier_res.edges}
    later_edges = {e["id"]: e for e in later_res.edges}
    retired_in_walk = [e for e in earlier_res.edges if e["id"] not in later_edges or not e.get("is_current", True)]
    added_or_current = [e for e in later_res.edges if e["id"] not in earlier_edges and e.get("is_current", True)]
    persisted = [e for e in later_res.edges if e["id"] in earlier_edges and e.get("is_current", True)]

    target_tickers: list[str] = []
    if req.ticker and req.ticker.strip():
        target_tickers.append(req.ticker.strip().upper())
    for t in engine._detect_query_tickers(req.question):
        if t not in target_tickers:
            target_tickers.append(t)
    q_upper = req.question.upper()
    q_norm_upper = re.sub(r"[^A-Z0-9]+", " ", q_upper)
    for t in _ISSUER_ALIASES:
        if t not in target_tickers and _entity_hay_matches_ticker(q_upper, q_norm_upper, t):
            target_tickers.append(t)

    terms = [t.lower() for t in re.findall(r"[A-Za-z]{2,}", f"{req.ticker or ''} {req.question}") if len(t) >= 3]
    retired_cols = retired_res.get("columns", [])
    retired_global: list[dict] = []
    for row in retired_res.get("rows", []):
        rec = dict(zip(retired_cols, row, strict=False))
        if _is_retired_boilerplate(rec.get("from_entity"), rec.get("from_name")) or _is_retired_boilerplate(
            rec.get("to_entity"), rec.get("to_name")
        ):
            continue
        entity_hay = " ".join(
            str(rec.get(k) or "") for k in ("from_entity", "from_name", "to_entity", "to_name")
        )
        hay_upper = entity_hay.upper()
        hay_norm_upper = re.sub(r"[^A-Z0-9]+", " ", hay_upper)
        hay_lower = f"{entity_hay} {rec.get('relation', '')}".lower()
        ticker_hit = any(_entity_hay_matches_ticker(hay_upper, hay_norm_upper, t) for t in target_tickers)
        score = sum(1 for tok in terms if tok in hay_lower)
        if ticker_hit:
            score += 10
        rec["_ticker_hit"] = ticker_hit
        rec["_match"] = score
        retired_global.append(rec)

    retired_global.sort(key=lambda r: (-int(r["_ticker_hit"]), -r["_match"], str(r.get("invalidated_at") or "")))
    if target_tickers:
        matched_retired = [
            {k: v for k, v in r.items() if k not in ("_match", "_ticker_hit")}
            for r in retired_global
            if r["_ticker_hit"]
        ][:12]
    else:
        matched_retired = [
            {k: v for k, v in r.items() if k not in ("_match", "_ticker_hit")}
            for r in retired_global
            if r["_match"] > 0
        ][:12]
        if not matched_retired:
            matched_retired = [
                {k: v for k, v in r.items() if k not in ("_match", "_ticker_hit")}
                for r in retired_global[:8]
            ]

    summary_text = ""
    llm_ms = 0.0
    cost_usd = 0.0
    if req.include_synthesis and state.llm is not None:
        earlier_ctx = re.sub(r"(?m)^\[(\d+)\]\s+", r"[A\1] ", earlier_res.context[:5500])
        later_ctx = re.sub(r"(?m)^\[(\d+)\]\s+", r"[B\1] ", later_res.context[:5500])
        diff_prompt = (
            f"Question: {req.question}\n\n"
            f"Compare what the SEC 10-K temporal graph recorded AS OF {earlier_iso} versus {later_iso or 'CURRENT'}.\n"
            "Call out facts, debt limits, risks, or ownership links that were retired/superseded vs newly active.\n"
            "Cite Snapshot A evidence inline as [A1], [A2], ... and Snapshot B evidence as [B1], [B2], ..., "
            "or cite (filing, page, FY) explicitly so footnotes never collide.\n\n"
            f"--- SNAPSHOT A ({earlier_iso}) ---\n{earlier_ctx}\n\n"
            f"--- SNAPSHOT B ({later_iso or 'CURRENT FY2024'}) ---\n{later_ctx}"
        )
        try:
            reply = await _safe_llm_answer(req.question, diff_prompt)
            summary_text = reply.text
            llm_ms = round(reply.latency_ms, 2)
            cost_usd = round(reply.cost_usd, 6)
        except HTTPException:
            summary_text = "Synthesis skipped (API key missing or rate limited); inspect verified temporal graph deltas below."

    return {
        "question": req.question,
        "earlier_as_of": earlier_iso,
        "later_as_of": later_iso or "current",
        "synthesis": summary_text,
        "llm_ms": llm_ms,
        "cost_usd": cost_usd,
        "earlier": {
            "retrieval_ms": round(earlier_res.retrieval_ms, 2),
            "answerability": earlier_res.answerability,
            "sources": earlier_res.sources,
            "edges": earlier_res.edges[:30],
        },
        "later": {
            "retrieval_ms": round(later_res.retrieval_ms, 2),
            "answerability": later_res.answerability,
            "sources": later_res.sources,
            "edges": later_res.edges[:30],
        },
        "delta": {
            "retired_or_superseded": retired_in_walk[:20],
            "newly_active": added_or_current[:20],
            "persisted": persisted[:20],
            "hydradb_invalidated_relations": matched_retired,
            "total_invalidated_in_graph": len(retired_global),
        },
    }


@app.post("/api/cypher")
async def run_cypher(req: CypherRequest):
    try:
        assert_read_only(req.query)
    except UnsafeCypher as exc:
        raise HTTPException(status_code=400, detail=exc.rejection.as_dict()) from exc
    await _ensure_hydradb_ready()
    client = HydraHTTPClient()
    try:
        res = await asyncio.to_thread(client.query, req.query, read_only=True)
        return res
    except Exception as exc:
        raise HTTPException(status_code=400, detail={"message": str(exc).splitlines()[0][:200]}) from exc


if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    _dist_root = FRONTEND_DIST.resolve()

    @app.get("/{full_path:path}")
    async def spa_fallback(full_path: str):
        candidate = (_dist_root / full_path).resolve()
        if full_path and candidate.is_relative_to(_dist_root) and candidate.exists() and candidate.is_file():
            headers = {"Cache-Control": "no-cache, must-revalidate"} if candidate.name == "index.html" else None
            return FileResponse(candidate, headers=headers)
        return FileResponse(
            FRONTEND_DIST / "index.html",
            headers={"Cache-Control": "no-cache, must-revalidate"},
        )
