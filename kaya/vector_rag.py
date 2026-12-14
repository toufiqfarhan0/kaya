"""Fair Vector RAG and Metadata-Filtered Hybrid RAG baselines over the 826 SEC 10-K chunks."""

from __future__ import annotations

import os
import re
import time
from dataclasses import dataclass

import numpy as np

from .config import DATA_DIR, get_settings
from .data import FilingChunk
from .db import get_local_embedder
from .text import BM25

_YEAR_RE = re.compile(r"\b(202[0-5])\b")


@dataclass(frozen=True)
class RetrievedChunk:
    chunk: FilingChunk
    score: float


class VectorIndex:
    """In-memory normalized dense + BM25 index over the exact benchmark chunks."""

    def __init__(self, chunks: list[FilingChunk], embed_model: str | None = None):
        self.chunks = chunks
        self.embed_model_name = embed_model or get_settings().embed_model
        self._embedder = None
        self.embeddings = self._load_or_compute_embeddings()
        self.bm25 = BM25()
        for i, c in enumerate(chunks):
            self.bm25.add(i, f"{c.ticker} {c.fiscal_year} {c.text}")
        self.tickers = sorted({c.ticker for c in chunks})
        self._enc = None

    def _count_tokens(self, text: str) -> int:
        if os.getenv("KAYA_LOW_MEMORY") == "1":
            return max(1, len(text) // 4)
        if self._enc is None:
            import tiktoken

            self._enc = tiktoken.get_encoding("o200k_base")
        return len(self._enc.encode(text))

    @property
    def embedder(self):
        if self._embedder is None:
            self._embedder = get_local_embedder(self.embed_model_name)._get_model()
        return self._embedder

    def _load_or_compute_embeddings(self) -> np.ndarray:
        cache_path = DATA_DIR / "cache" / f"embeddings_{len(self.chunks)}.npy"
        if cache_path.exists():
            arr = np.load(cache_path)
            if arr.shape[0] == len(self.chunks):
                return arr
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        texts = [f"[{c.ticker} 10-K FY{c.fiscal_year}] {c.text}" for c in self.chunks]
        vecs = list(self.embedder.embed(texts, batch_size=32))
        mat = np.asarray(vecs, dtype=np.float32)
        norms = np.linalg.norm(mat, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        mat = mat / norms
        np.save(cache_path, mat)
        return mat

    def _embed_query(self, query: str) -> np.ndarray:
        vec = np.asarray(next(self.embedder.embed([query])), dtype=np.float32)
        n = np.linalg.norm(vec)
        return vec / n if n > 0 else vec

    def search_vector(self, query: str, top_k: int = 6) -> tuple[list[RetrievedChunk], float]:
        t0 = time.perf_counter()
        qv = self._embed_query(query)
        sims = self.embeddings @ qv
        k = min(top_k, len(self.chunks))
        top_idx = np.argpartition(-sims, k - 1)[:k]
        top_idx = top_idx[np.argsort(-sims[top_idx])]
        hits = [RetrievedChunk(chunk=self.chunks[int(i)], score=float(sims[int(i)])) for i in top_idx]
        return hits, (time.perf_counter() - t0) * 1000.0

    def search_filtered_hybrid(self, query: str, top_k: int = 6) -> tuple[list[RetrievedChunk], float]:
        """Stronger baseline: Dense + BM25 RRF + metadata ticker/year filter boost."""
        t0 = time.perf_counter()
        q_upper = query.upper()
        matched_tickers = {t for t in self.tickers if re.search(rf"\b{re.escape(t)}\b", q_upper)}
        matched_years = {int(y) for y in _YEAR_RE.findall(query)}

        qv = self._embed_query(query)
        sims = self.embeddings @ qv
        dense_rank_idx = np.argsort(-sims)[:40]
        bm25_hits = self.bm25.search(query, top=40)

        rrf: dict[int, float] = {}
        for rank, idx in enumerate(dense_rank_idx):
            rrf[int(idx)] = rrf.get(int(idx), 0.0) + 1.0 / (60.0 + rank + 1)
        for rank, (idx, _) in enumerate(bm25_hits):
            rrf[int(idx)] = rrf.get(int(idx), 0.0) + 1.0 / (60.0 + rank + 1)

        # Metadata boost when query names tickers or years
        if matched_tickers or matched_years:
            for idx in list(rrf.keys()):
                c = self.chunks[idx]
                boost = 0.0
                if matched_tickers and c.ticker in matched_tickers:
                    boost += 0.012
                if matched_years and c.fiscal_year in matched_years:
                    boost += 0.008
                rrf[idx] += boost

        ranked = sorted(rrf.items(), key=lambda x: -x[1])[:top_k]
        hits = [RetrievedChunk(chunk=self.chunks[i], score=s) for i, s in ranked]
        return hits, (time.perf_counter() - t0) * 1000.0

    def add_chunks(self, new_chunks: list[FilingChunk]) -> None:
        """Append newly ingested chunks to the dense + BM25 index live without recomputing existing rows."""
        existing = {c.source_id for c in self.chunks}
        fresh = [c for c in new_chunks if c.source_id not in existing]
        if not fresh:
            return
        texts = [f"[{c.ticker} 10-K FY{c.fiscal_year}] {c.text}" for c in fresh]
        vecs = np.asarray(list(self.embedder.embed(texts, batch_size=16)), dtype=np.float32)
        norms = np.linalg.norm(vecs, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        vecs = vecs / norms
        start_idx = len(self.chunks)
        for offset, c in enumerate(fresh):
            self.chunks.append(c)
            self.bm25.add(start_idx + offset, f"{c.ticker} {c.fiscal_year} {c.text}")
        self.embeddings = np.vstack([self.embeddings, vecs]) if len(self.embeddings) else vecs
        self.tickers = sorted({c.ticker for c in self.chunks})

    def format_context(self, hits: list[RetrievedChunk], budget_tokens: int = 3000) -> str:
        lines: list[str] = []
        used = 0
        for i, h in enumerate(hits, start=1):
            c = h.chunk
            block = f"[{i}] ({c.source_file}, {c.page_id}, {c.chunk_id}, FY{c.fiscal_year}):\n{c.text}"
            toks = self._count_tokens(block)
            if used + toks > budget_tokens and lines:
                break
            lines.append(block)
            used += toks
        return "\n\n".join(lines)
