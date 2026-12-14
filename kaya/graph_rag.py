"""Kaya Graph Retrieval & Temporal Verification Engine over SelfGraph + HydraDB 0.5.0."""

from __future__ import annotations

import asyncio
import logging
import os
import re
import time
from collections import defaultdict
from dataclasses import dataclass
from typing import Self

from selfgraph.errors import SelfGraphError
from selfgraph.models import RetrievalResult

from .config import Settings, get_settings
from .data import FilingChunk
from .db import HydraHTTPClient, make_selfgraph
from .text import BM25

_SOURCE_TAG_RE = re.compile(r"\[([^\]]+#page_[^#\]]+#chunk_[^\]]+)\]")
_SV_PREFIX_RE = re.compile(r"^(sv:[A-Za-z0-9_-]+)")
_YEAR_RE = re.compile(r"\b(202[0-5])\b")

# Standard public SEC issuer names -> tickers (domain vocabulary; plus dynamic discovery from ingested chunks).
_ISSUER_NAME_TO_TICKER: dict[str, str] = {
    "apple": "AAPL",
    "blackrock": "BLK",
    "capital one": "COF",
    "caterpillar": "CAT",
    "comcast": "CMCSA",
    "duke energy": "DUK",
    "exxon": "XOM",
    "ge aerospace": "GE",
    "general electric": "GE",
    "goldman sachs": "GS",
    "intel": "INTC",
    "jpmorgan": "JPM",
    "jp morgan": "JPM",
    "metlife": "MET",
    "nextera": "NEE",
    "nvidia": "NVDA",
    "raytheon": "RTX",
    "texas instruments": "TXN",
}


@dataclass(frozen=True)
class GraphQueryResult:
    answerability: str
    missing_terms: tuple[str, ...]
    context: str
    retrieved_source_ids: tuple[str, ...]
    sources: list[dict]
    nodes: list[dict]
    edges: list[dict]
    path_steps: list[dict]
    conflicts: list[dict]
    retrieval_ms: float
    as_of_years: tuple[int, ...]


def extract_source_ids_from_result(
    res: RetrievalResult,
    *,
    sv_to_sid: dict[str, str] | None = None,
    allowed_sids: set[str] | frozenset[str] | dict[str, FilingChunk] | None = None,
) -> list[str]:
    """Resolve HydraDB SourceVersion sub-chunk IDs (`sv:<id>:chunk:N`) and bracketed source tags into source_ids."""
    seen: list[str] = []
    sv_map = sv_to_sid or {}
    for ev in res.evidence or []:
        if ev.kind != "passage":
            continue
        sid: str | None = None
        if sv_map and ev.id:
            m_sv = _SV_PREFIX_RE.match(ev.id.strip())
            if m_sv:
                sid = sv_map.get(m_sv.group(1))
        if not sid:
            m_tag = _SOURCE_TAG_RE.search(ev.text.strip())
            if m_tag:
                sid = m_tag.group(1)
        if not sid:
            continue
        if allowed_sids is not None and sid not in allowed_sids:
            continue
        if sid not in seen:
            seen.append(sid)
    return seen


def _truncate_chunk_for_query(text: str, question: str, max_chars: int = 2400) -> str:
    """Compact oversized filing chunks around query terms so all top-6 sources + graph paths stay inside token limits."""
    if len(text) <= max_chars:
        return text
    lines = text.splitlines()
    q_terms = {w.lower() for w in re.findall(r"[A-Za-z0-9]{3,}", question)}
    scored = []
    for idx, line in enumerate(lines):
        toks = set(re.findall(r"[A-Za-z0-9]{3,}", line.lower()))
        overlap = len(q_terms & toks)
        scored.append((overlap, -abs(idx - len(lines) // 2), idx))
    # Keep head context + best-matching slice
    head = "\n".join(lines[:4])
    if len(lines) <= 6:
        return text[:max_chars]
    best_idx = max(scored)[2]
    lo = max(4, best_idx - 8)
    hi = min(len(lines), best_idx + 14)
    middle = "\n".join(lines[lo:hi])
    combined = f"{head}\n...\n{middle}"
    return combined[:max_chars]


class KayaGraphEngine:
    def __init__(self, chunks: list[FilingChunk], settings: Settings | None = None):
        self.settings = settings or get_settings()
        self.chunks: list[FilingChunk] = list(chunks)
        self.chunks_by_sid: dict[str, FilingChunk] = {c.source_id: c for c in self.chunks}
        self._graph = make_selfgraph(self.settings, with_llm=False)
        self._sv_to_sid: dict[str, str] = {}
        self._tickers: set[str] = {c.ticker for c in self.chunks}

    async def __aenter__(self) -> Self:
        await self._graph.__aenter__()
        if os.getenv("KAYA_LOW_MEMORY") != "1":
            await self.refresh_sources()
        return self

    async def __aexit__(self, *args) -> None:
        await self._graph.__aexit__(*args)

    async def refresh_sources(self) -> None:
        """Load SourceVersion -> source_id mappings from HydraDB so sub-chunks resolve cleanly."""
        try:
            client = HydraHTTPClient(self.settings)
            resp = await asyncio.to_thread(
                client.query,
                "MATCH (sv:SourceVersion {ns: $ns}) RETURN sv.sid AS sv_sid, sv.source_id AS sid LIMIT 5000",
                read_only=True,
                parameters={"ns": self.settings.namespace},
            )
            mapping = {
                str(r[0]): str(r[1])
                for r in resp.get("rows", [])
                if len(r) >= 2 and r[0] and r[1]
            }
            if mapping:
                self._sv_to_sid = mapping
        except Exception as exc:  # noqa: BLE001
            logging.getLogger("kaya").debug("SourceVersion cache refresh skipped: %s", exc)

    def register_chunks(self, new_chunks: list[FilingChunk]) -> None:
        """Append newly ingested chunks in memory and update ticker lookup."""
        for c in new_chunks:
            if c.source_id not in self.chunks_by_sid:
                self.chunks.append(c)
            self.chunks_by_sid[c.source_id] = c
            self._tickers.add(c.ticker)

    def _detect_query_tickers(self, question: str) -> list[str]:
        q_upper = question.upper()
        q_lower = question.lower()
        found: list[str] = []
        for t in sorted(self._tickers):
            if re.search(rf"\b{re.escape(t)}\b", q_upper):
                found.append(t)
        for name, ticker in _ISSUER_NAME_TO_TICKER.items():
            if ticker in self._tickers and name in q_lower and ticker not in found:
                found.append(ticker)
        return found

    def _rerank_graph_candidates(
        self,
        question: str,
        per_arm_sids: list[list[str]],
        matched_tickers: list[str],
        years: list[int],
    ) -> list[str]:
        """Fuse & rerank ONLY HydraDB-retrieved candidate source_ids using RRF + lexical relevance."""
        rrf: dict[str, float] = defaultdict(float)
        for lst in per_arm_sids:
            for rank, sid in enumerate(lst):
                rrf[sid] += 1.0 / (35.0 + rank + 1)

        cand_sids = list(rrf.keys())
        if not cand_sids:
            return []

        bm25 = BM25()
        for idx, sid in enumerate(cand_sids):
            c = self.chunks_by_sid[sid]
            bm25.add(idx, f"{c.ticker} {c.fiscal_year} {c.text}")
        bm_scores = dict(bm25.search(question, top=len(cand_sids)))
        max_bm = max(bm_scores.values(), default=1.0) or 1.0

        yr_set = set(years)
        t_set = set(matched_tickers)
        scored: dict[str, float] = {}
        for idx, sid in enumerate(cand_sids):
            c = self.chunks_by_sid[sid]
            lex_norm = bm_scores.get(idx, 0.0) / max_bm
            meta_boost = 0.012 if c.ticker in t_set else 0.0
            if yr_set and c.fiscal_year in yr_set:
                meta_boost += 0.008
            scored[sid] = rrf[sid] + 0.025 * lex_norm + meta_boost

        ranked = sorted(cand_sids, key=lambda s: -scored[s])

        # Ensure multi-company comparisons keep representation from each mentioned ticker in top-6.
        if len(matched_tickers) >= 2:
            balanced: list[str] = []
            for t in matched_tickers[:3]:
                t_hits = [s for s in ranked if self.chunks_by_sid[s].ticker == t and s not in balanced]
                balanced.extend(t_hits[:2])
            for s in ranked:
                if s not in balanced:
                    balanced.append(s)
            return balanced
        return ranked

    async def retrieve_evidence(
        self,
        question: str,
        *,
        as_of: str | None = None,
        depth: int = 3,
        k: int = 16,
        budget_tokens: int = 4500,
        include_answerability: bool = False,
        include_historical_subwalks: bool = True,
        include_passage_fallback: bool = True,
        include_path: bool = True,
    ) -> GraphQueryResult:
        t0 = time.perf_counter()
        low_mem = os.getenv("KAYA_LOW_MEMORY") == "1"
        if not self._sv_to_sid:
            await self.refresh_sources()

        years = sorted({int(y) for y in _YEAR_RE.findall(question)})
        hist_years = years[:1] if (include_historical_subwalks and as_of is None and len(years) >= 2) else []
        matched_tickers = self._detect_query_tickers(question)

        def _make_primary():
            return self._graph.retrieve(
                question,
                strategy="ppr",
                depth=depth,
                k=10 if low_mem else max(k, 20),
                max_nodes=60 if low_mem else 130,
                budget_tokens=3000 if low_mem else max(budget_tokens, 6000),
                seeds="synonyms" if low_mem else "embeddings",
                rerank="lexical",
                skip_hubs=True,
                numbered=True,
                as_of=as_of,
            )

        def _make_lexical():
            return self._graph.retrieve(
                question,
                strategy="ppr",
                depth=depth,
                k=10 if low_mem else max(k, 20),
                max_nodes=50 if low_mem else 110,
                budget_tokens=2500 if low_mem else 5000,
                seeds="bm25" if low_mem else "synonyms",
                rerank="lexical",
                skip_hubs=True,
                numbered=True,
                as_of=as_of,
            )

        def _make_hist(y: int):
            return self._graph.retrieve(
                question,
                strategy="ppr",
                depth=min(depth, 2),
                k=min(8 if low_mem else 14, max(k, 14)),
                max_nodes=45 if low_mem else 70,
                budget_tokens=2000 if low_mem else 3000,
                seeds="bm25" if low_mem else "synonyms",
                skip_hubs=True,
                numbered=True,
                as_of=f"{y}-12-31T23:59:59Z",
            )

        def _make_company_arm(ticker: str):
            return self._graph.retrieve(
                f"{ticker} {question}",
                strategy="ppr",
                depth=min(depth, 2),
                k=12,
                max_nodes=80,
                budget_tokens=3000,
                seeds="synonyms",
                rerank="lexical",
                skip_hubs=False,
                numbered=True,
                as_of=as_of,
            )

        company_tickers = matched_tickers[1:2] if (not low_mem and len(matched_tickers) >= 2) else []

        if low_mem:
            primary = await _make_primary()
            lexical_res = None
            historical_results: list[RetrievalResult] = []
            company_results: list[RetrievalResult] = []
            verdict = "pending"
            missing_terms: tuple[str, ...] = ()
            if include_answerability:
                ans = await self._graph.check_answerable(question, as_of=as_of, depth=min(depth, 2))
                verdict = ans.verdict
                missing_terms = tuple(ans.missing)
        elif include_answerability:
            ans_task = self._graph.check_answerable(question, as_of=as_of, depth=min(depth, 2))
            tasks = [
                ans_task,
                _make_primary(),
                _make_lexical(),
                *(_make_hist(y) for y in hist_years),
                *(_make_company_arm(t) for t in company_tickers),
            ]
            gathered = await asyncio.gather(*tasks)
            ans = gathered[0]
            primary = gathered[1]
            lexical_res = gathered[2]
            split = 3 + len(hist_years)
            historical_results = list(gathered[3:split])
            company_results = list(gathered[split:])
            verdict = ans.verdict
            missing_terms = tuple(ans.missing)
        else:
            tasks = [
                _make_primary(),
                _make_lexical(),
                *(_make_hist(y) for y in hist_years),
                *(_make_company_arm(t) for t in company_tickers),
            ]
            gathered = await asyncio.gather(*tasks)
            primary = gathered[0]
            lexical_res = gathered[1]
            split = 2 + len(hist_years)
            historical_results = list(gathered[2:split])
            company_results = list(gathered[split:])
            verdict = "pending"
            missing_terms = ()

        all_results = [r for r in (primary, lexical_res, *historical_results, *company_results) if r is not None]
        per_arm_sids = [
            extract_source_ids_from_result(res, sv_to_sid=self._sv_to_sid, allowed_sids=self.chunks_by_sid)
            for res in all_results
        ]
        sids = self._rerank_graph_candidates(question, per_arm_sids, matched_tickers, years)

        # Fallback/augment via SelfGraph passage search only if PPR yielded fewer than needed passages
        if include_passage_fallback and len(sids) < (3 if low_mem else 6):
            try:
                p_search = await self._graph.search(
                    question,
                    kinds=["passage"],
                    k=12,
                    seeds="bm25",
                    as_of=as_of,
                )
                for hit in p_search.hits:
                    if hit.passage is None:
                        continue
                    candidate_sid = hit.passage.source_id
                    pid = getattr(hit.passage, "id", None)
                    if candidate_sid not in self.chunks_by_sid and pid:
                        m_sv = _SV_PREFIX_RE.match(str(pid).strip())
                        if m_sv:
                            candidate_sid = self._sv_to_sid.get(m_sv.group(1), candidate_sid)
                    if candidate_sid not in self.chunks_by_sid:
                        m = _SOURCE_TAG_RE.search(hit.passage.text.strip())
                        if m:
                            candidate_sid = m.group(1)
                    if candidate_sid in self.chunks_by_sid and candidate_sid not in sids:
                        sids.append(candidate_sid)
            except (SelfGraphError, TimeoutError, OSError, RuntimeError) as exc:
                logging.getLogger("kaya").debug("passage search fallback skipped: %s", exc)

        # Deduplicate nodes, edges, and conflicts for UI + synthesis
        nodes_map: dict[str, dict] = {}
        edges_map: dict[str, dict] = {}
        conflicts: list[dict] = []
        seen_conflict_keys: set[tuple[str, str, str]] = set()
        for res in all_results:
            for ent in res.subgraph.entities:
                if ent.id not in nodes_map:
                    nodes_map[ent.id] = {
                        "id": ent.id,
                        "name": ent.name,
                        "type": ent.type,
                        "aliases": list(ent.aliases or []),
                    }
            for rel in res.subgraph.relations:
                if rel.id not in edges_map:
                    edges_map[rel.id] = {
                        "id": rel.id,
                        "from": rel.from_entity,
                        "type": rel.type,
                        "to": rel.to_entity,
                        "properties": dict(rel.properties or {}),
                        "event_time": str(rel.event_time) if rel.event_time else None,
                        "is_current": bool(rel.is_current),
                        "invalidated_at": str(rel.invalidated_at) if rel.invalidated_at else None,
                    }
            for c in res.conflicts:
                key = (c.endpoint, c.side, c.type)
                if key not in seen_conflict_keys:
                    seen_conflict_keys.add(key)
                    conflicts.append(
                        {
                            "endpoint": c.endpoint,
                            "side": c.side,
                            "type": c.type,
                            "relations": list(c.relations),
                        }
                    )

        # Surface HydraDB temporal supersessions attached to traversed subgraph entities
        for edge in edges_map.values():
            if not edge["is_current"]:
                key = (edge["from"], edge["to"], f"SUPERSEDED:{edge['type']}")
                if key not in seen_conflict_keys:
                    seen_conflict_keys.add(key)
                    retired_at = edge["invalidated_at"] or "superseded by newer filing"
                    conflicts.append(
                        {
                            "endpoint": edge["from"],
                            "side": edge["to"],
                            "type": f"SUPERSEDED:{edge['type']}",
                            "relations": [f"{edge['from']} -[{edge['type']}]-> {edge['to']} ({retired_at})"],
                        }
                    )

        # Collect path between distinct seed entities across arms, falling back to connected subgraph chain
        path_steps: list[dict] = []
        seen_seed_ids: list[str] = []
        for res in (primary, lexical_res, *company_results):
            if res is None:
                continue
            for seed in res.seeds:
                if seed.id not in seen_seed_ids:
                    seen_seed_ids.append(seed.id)
        if include_path and len(seen_seed_ids) >= 2:
            for second_id in seen_seed_ids[1:2]:
                try:
                    pr = await asyncio.wait_for(
                        self._graph.find_path(
                            seen_seed_ids[0],
                            second_id,
                            max_depth=3,
                            as_of=as_of,
                        ),
                        timeout=4.0,
                    )
                    if pr.found and pr.steps:
                        for step in pr.steps:
                            ent_id = step.relation.to_entity if step.relation else ""
                            ent_name = (
                                step.entity.name
                                if step.entity and step.entity.name
                                else nodes_map.get(ent_id, {}).get("name", ent_id)
                            )
                            path_steps.append(
                                {
                                    "from_id": step.relation.from_entity if step.relation else "",
                                    "relation": step.relation.type if step.relation else "",
                                    "to_id": step.relation.to_entity if step.relation else "",
                                    "entity_name": ent_name,
                                    "event_time": str(step.relation.event_time) if step.relation and step.relation.event_time else None,
                                    "is_current": step.relation.is_current if step.relation else True,
                                }
                            )
                        break
                except (SelfGraphError, TimeoutError, OSError, RuntimeError) as exc:
                    logging.getLogger("kaya").debug("find_path skipped: %s", exc)

        if include_path and not path_steps and edges_map:
            seed_set = set(seen_seed_ids)
            prioritized_edges = sorted(
                edges_map.values(),
                key=lambda e: (
                    int(e["from"] in seed_set or e["to"] in seed_set),
                    int(not e["is_current"]),
                ),
                reverse=True,
            )
            for e in prioritized_edges[:4]:
                path_steps.append(
                    {
                        "from_id": e["from"],
                        "relation": e["type"],
                        "to_id": e["to"],
                        "entity_name": nodes_map.get(e["to"], {}).get("name", e["to"]),
                        "event_time": e["event_time"],
                        "is_current": e["is_current"],
                    }
                )

        # Build clean, source-grounded context fitting all top-6 sources + graph paths inside token parity cap.
        sources: list[dict] = []
        passage_blocks: list[str] = []
        selected_sids = sids[:6]
        per_chunk_chars = 2400 if len(selected_sids) >= 4 else 4000
        for idx, sid in enumerate(selected_sids, start=1):
            c = self.chunks_by_sid.get(sid)
            if c is None:
                continue
            sources.append(
                {
                    "n": idx,
                    "source_id": c.source_id,
                    "source_file": c.source_file,
                    "ticker": c.ticker,
                    "fiscal_year": c.fiscal_year,
                    "page_id": c.page_id,
                    "chunk_id": c.chunk_id,
                    "text": c.text,
                }
            )
            excerpt = _truncate_chunk_for_query(c.text, question, max_chars=per_chunk_chars)
            passage_blocks.append(f"[{idx}] ({c.source_file}, {c.page_id}, {c.chunk_id}, FY{c.fiscal_year}):\n{excerpt}")

        context_parts: list[str] = []
        if passage_blocks:
            context_parts.append("VERIFIED 10-K SOURCES:\n" + "\n\n".join(passage_blocks))
        elif primary.context:
            context_parts.append(primary.context)

        if edges_map:
            edge_lines = []
            for e in list(edges_map.values())[:10]:
                status = "CURRENT" if e["is_current"] else f"SUPERSEDED({e['invalidated_at']})"
                yr = e["event_time"][:4] if e["event_time"] else ""
                props = f" {e['properties']}" if e["properties"] else ""
                edge_lines.append(f"- [{status} {yr}] {e['from']} -[{e['type']}]-> {e['to']}{props}")
            context_parts.append("HYDRADB GRAPH PATHS:\n" + "\n".join(edge_lines))

        if not include_answerability:
            if sources and (edges_map or path_steps):
                verdict = "answerable"
            elif sources or nodes_map:
                verdict = "partial"
            else:
                verdict = "not_answerable"

        retrieval_ms = (time.perf_counter() - t0) * 1000.0
        return GraphQueryResult(
            answerability=verdict,
            missing_terms=missing_terms,
            context="\n\n".join(context_parts),
            retrieved_source_ids=tuple(sids),
            sources=sources,
            nodes=list(nodes_map.values()),
            edges=list(edges_map.values()),
            path_steps=path_steps,
            conflicts=conflicts,
            retrieval_ms=retrieval_ms,
            as_of_years=tuple(years),
        )
