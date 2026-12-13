"""FastAPI backend for Kaya: side-by-side Graph vs Vector RAG, Benchmarks, Corpus Explorer, and Cypher."""

from __future__ import annotations

import asyncio
import json
import logging
import time
from contextlib import asynccontextmanager
from typing import ClassVar, Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .config import EVAL_RESULTS_DIR, ROOT_DIR, get_settings
from .data import BenchmarkQuestion, FilingChunk, filter_cohort, load_benchmark
from .db import FIN_SCHEMA, HydraHTTPClient, make_selfgraph
from .graph_rag import KayaGraphEngine
from .guard import UnsafeCypher, assert_read_only
from .llm import KayaLLM, LLMRateLimitError
from .vector_rag import VectorIndex

FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"


class AppState:
    chunks: ClassVar[list[FilingChunk]] = []
    questions: ClassVar[list[BenchmarkQuestion]] = []
    vector_index: VectorIndex | None = None
    graph_engine: KayaGraphEngine | None = None
    llm: KayaLLM | None = None
    cached_counts: ClassVar[dict] = {}
    cached_counts_ts: ClassVar[float] = 0.0
    cached_ready: ClassVar[bool] = False


state = AppState()


async def _get_graph_engine() -> KayaGraphEngine:
    if state.graph_engine is None:
        engine = KayaGraphEngine(state.chunks)
        await engine.__aenter__()
        state.graph_engine = engine
    return state.graph_engine


async def _refresh_health_cache() -> None:
    http_client = HydraHTTPClient()
    hydradb_ok = await asyncio.to_thread(http_client.ready)
    state.cached_ready = hydradb_ok
    if hydradb_ok:
        try:
            g = make_selfgraph(with_llm=False)
            async with g:
                rd = await g.readiness()
                state.cached_counts = dict(rd.counts) if rd.counts else {}
        except Exception as exc:  # noqa: BLE001
            logging.getLogger(__name__).warning("Health refresh failed: %s", exc)
    state.cached_counts_ts = time.monotonic()


@asynccontextmanager
async def lifespan(app: FastAPI):
    chunks, questions, _ = load_benchmark()
    state.chunks = chunks
    state.questions = questions
    state.vector_index = await asyncio.to_thread(VectorIndex, chunks)
    try:
        state.llm = KayaLLM()
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).warning("LLM client disabled at startup: %s", exc)
        state.llm = None
    http_client = HydraHTTPClient()
    state.cached_ready = await asyncio.to_thread(http_client.ready)
    if state.cached_ready:
        asyncio.create_task(_refresh_health_cache())
        asyncio.create_task(_get_graph_engine())
    yield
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


@app.get("/api/health")
async def health():
    if state.cached_counts_ts == 0.0 or (time.monotonic() - state.cached_counts_ts) > 300.0:
        state.cached_counts_ts = time.monotonic()
        asyncio.create_task(_refresh_health_cache())
    hydradb_ok = state.cached_ready
    counts = state.cached_counts
    return {
        "status": "ok" if hydradb_ok else "degraded",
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
    """Curated multi-hop examples over the 15-company cohort spanning 3-hop, cross-year, and cross-company chains."""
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
            detail="GEMINI_API_KEY is not configured; set it in .env or Render env vars for live synthesis.",
        )
    try:
        return await asyncio.to_thread(state.llm.answer, question, context)
    except LLMRateLimitError as exc:
        raise HTTPException(
            status_code=429,
            detail="Gemini API rate limit reached across fallback models. Wait a few seconds and retry.",
        ) from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"LLM synthesis failed: {exc}") from exc


@app.post("/api/query")
async def run_query(req: QueryRequest):
    if state.vector_index is None:
        raise HTTPException(status_code=503, detail="Backend still initializing")

    out: dict = {"question": req.question, "as_of": req.as_of}

    async def _run_kaya_arm() -> dict:
        engine = await _get_graph_engine()
        gres = await engine.retrieve_evidence(req.question, as_of=req.as_of, include_answerability=False)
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
        vctx = state.vector_index.format_context(vhits, budget_tokens=3000)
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

    tasks: dict[str, asyncio.Task] = {}
    if req.mode in ("compare", "all", "kaya"):
        tasks["kaya"] = asyncio.create_task(_run_kaya_arm())
    if req.mode in ("compare", "all", "vector"):
        tasks["vector_rag"] = asyncio.create_task(_run_vector_arm())

    results = await asyncio.gather(*tasks.values())
    for key, val in zip(tasks.keys(), results, strict=True):
        out[key] = val

    if req.mode == "all":
        hhits, hlat = state.vector_index.search_filtered_hybrid(req.question, top_k=6)
        hctx = state.vector_index.format_context(hhits, budget_tokens=3000)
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
    data: dict = {"has_full_eval": bench_path.exists(), "has_baselines": base_path.exists()}
    if bench_path.exists():
        data["benchmark"] = json.loads(bench_path.read_text(encoding="utf-8"))
    if base_path.exists():
        data["baselines"] = json.loads(base_path.read_text(encoding="utf-8"))
    return data


@app.get("/api/corpus")
def get_corpus(ticker: str | None = None, year: int | None = None, limit: int = 40):
    filings: dict[str, dict] = {}
    for c in state.chunks:
        entry = filings.setdefault(
            c.source_file,
            {"source_file": c.source_file, "ticker": c.ticker, "fiscal_year": c.fiscal_year, "chunks": 0},
        )
        entry["chunks"] += 1

    filtered = [
        c
        for c in state.chunks
        if (not ticker or c.ticker == ticker.upper()) and (not year or c.fiscal_year == year)
    ]
    return {
        "total_filings": len(filings),
        "total_chunks": len(state.chunks),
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
                "text": c.text,
            }
            for c in filtered[:limit]
        ],
        "schema": {
            "entities": [e.name for e in FIN_SCHEMA.entities],
            "relations": [r.type for r in FIN_SCHEMA.relations],
        },
    }


@app.post("/api/cypher")
async def run_cypher(req: CypherRequest):
    try:
        assert_read_only(req.query)
    except UnsafeCypher as exc:
        raise HTTPException(status_code=400, detail=exc.rejection.as_dict()) from exc
    client = HydraHTTPClient()
    try:
        res = await asyncio.to_thread(client.query, req.query, read_only=True)
        return res
    except Exception as exc:
        raise HTTPException(status_code=400, detail={"message": str(exc)}) from exc


if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    async def spa_fallback(full_path: str):
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.exists() and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")
