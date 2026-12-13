"""Kaya Graph Retrieval & Temporal Verification Engine over SelfGraph + HydraDB 0.5.0."""

from __future__ import annotations

import asyncio
import logging
import re
import time
from dataclasses import dataclass
from typing import Self

from selfgraph.errors import SelfGraphError
from selfgraph.models import RetrievalResult

from .config import Settings, get_settings
from .data import FilingChunk
from .db import make_selfgraph

_SOURCE_TAG_RE = re.compile(r"^\[([^\]]+#page_[^#\]]+#chunk_[^\]]+)\]")
_YEAR_RE = re.compile(r"\b(202[0-5])\b")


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


def extract_source_ids_from_result(res: RetrievalResult) -> list[str]:
    seen: list[str] = []
    for ev in res.evidence or []:
        if ev.kind != "passage":
            continue
        m = _SOURCE_TAG_RE.match(ev.text.strip())
        if m:
            sid = m.group(1)
            if sid not in seen:
                seen.append(sid)
    return seen


class KayaGraphEngine:
    def __init__(self, chunks: list[FilingChunk], settings: Settings | None = None):
        self.settings = settings or get_settings()
        self.chunks_by_sid = {c.source_id: c for c in chunks}
        self._graph = make_selfgraph(self.settings, with_llm=False)

    async def __aenter__(self) -> Self:
        await self._graph.__aenter__()
        return self

    async def __aexit__(self, *args) -> None:
        await self._graph.__aexit__(*args)

    async def retrieve_evidence(
        self,
        question: str,
        *,
        as_of: str | None = None,
        depth: int = 3,
        k: int = 16,
        budget_tokens: int = 4500,
        include_answerability: bool = False,
    ) -> GraphQueryResult:
        t0 = time.perf_counter()
        years = sorted({int(y) for y in _YEAR_RE.findall(question)})
        hist_years = years[:-1] if (as_of is None and len(years) >= 2) else []

        primary_task = self._graph.retrieve(
            question,
            strategy="ppr",
            depth=depth,
            k=k,
            max_nodes=120,
            budget_tokens=budget_tokens,
            seeds="embeddings",
            rerank="lexical",
            skip_hubs=True,
            numbered=True,
            as_of=as_of,
        )
        # Dual-seed graph walk: catch exact ticker/acronym/synonym seeds alongside semantic BGE seeds
        lexical_task = self._graph.retrieve(
            question,
            strategy="ppr",
            depth=depth,
            k=k,
            max_nodes=100,
            budget_tokens=4000,
            seeds="synonyms",
            rerank="lexical",
            skip_hubs=True,
            numbered=True,
            as_of=as_of,
        )
        hist_tasks = [
            self._graph.retrieve(
                question,
                strategy="ppr",
                depth=depth,
                k=min(10, k),
                max_nodes=80,
                budget_tokens=2500,
                seeds="embeddings",
                skip_hubs=True,
                numbered=True,
                as_of=f"{y}-12-31T23:59:59Z",
            )
            for y in hist_years
        ]

        if include_answerability:
            ans_task = self._graph.check_answerable(question, as_of=as_of, depth=min(depth, 2))
            gathered = await asyncio.gather(ans_task, primary_task, lexical_task, *hist_tasks)
            ans = gathered[0]
            primary = gathered[1]
            lexical_res = gathered[2]
            historical_results = list(gathered[3:])
            verdict = ans.verdict
            missing_terms = tuple(ans.missing)
        else:
            gathered = await asyncio.gather(primary_task, lexical_task, *hist_tasks)
            primary = gathered[0]
            lexical_res = gathered[1]
            historical_results = list(gathered[2:])
            verdict = "pending"
            missing_terms = ()

        # Interleave passages from semantic PPR, lexical/synonym PPR, and historical as_of walks
        all_results = [primary, lexical_res, *historical_results]
        per_arm_sids = [extract_source_ids_from_result(res) for res in all_results]
        sids: list[str] = []
        max_len = max((len(lst) for lst in per_arm_sids), default=0)
        for pos in range(max_len):
            for lst in per_arm_sids:
                if pos < len(lst) and lst[pos] not in sids:
                    sids.append(lst[pos])

        # Fallback/augment via SelfGraph passage search if PPR returned fewer than 6 unique passages
        if len(sids) < 6:
            try:
                p_search = await self._graph.search(
                    question,
                    kinds=["passage"],
                    k=10,
                    seeds="bm25",
                    as_of=as_of,
                )
                for hit in p_search.hits:
                    if hit.passage is None:
                        continue
                    candidate_sid = hit.passage.source_id
                    if candidate_sid not in self.chunks_by_sid:
                        m = _SOURCE_TAG_RE.match(hit.passage.text.strip())
                        if m:
                            candidate_sid = m.group(1)
                    if candidate_sid in self.chunks_by_sid and candidate_sid not in sids:
                        sids.append(candidate_sid)
            except (SelfGraphError, TimeoutError, OSError, RuntimeError) as exc:
                logging.getLogger("kaya").debug("passage search fallback skipped: %s", exc)

        # Collect path between distinct seed entities across semantic + lexical seeds
        path_steps: list[dict] = []
        seen_seed_ids: list[str] = []
        for res in (primary, lexical_res):
            for seed in res.seeds:
                if seed.id not in seen_seed_ids:
                    seen_seed_ids.append(seed.id)
        if len(seen_seed_ids) >= 2:
            for second_id in seen_seed_ids[1:3]:
                if path_steps:
                    break
                try:
                    pr = await self._graph.find_path(
                        seen_seed_ids[0],
                        second_id,
                        max_depth=4,
                        as_of=as_of,
                    )
                    if pr.found and pr.steps:
                        for step in pr.steps:
                            path_steps.append(
                                {
                                    "from_id": step.relation.from_entity if step.relation else "",
                                    "relation": step.relation.type if step.relation else "",
                                    "to_id": step.relation.to_entity if step.relation else "",
                                    "entity_name": step.entity.name if step.entity else "",
                                    "event_time": str(step.relation.event_time) if step.relation and step.relation.event_time else None,
                                    "is_current": step.relation.is_current if step.relation else True,
                                }
                            )
                        break
                except (SelfGraphError, TimeoutError, OSError, RuntimeError) as exc:
                    logging.getLogger("kaya").debug("find_path skipped: %s", exc)

        # Deduplicate nodes, edges, and conflicts for UI + synthesis
        nodes_map: dict[str, dict] = {}
        edges_map: dict[str, dict] = {}
        conflicts: list[dict] = []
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
                conflicts.append(
                    {
                        "endpoint": c.endpoint,
                        "side": c.side,
                        "type": c.type,
                        "relations": list(c.relations),
                    }
                )

        # Build clean, source-grounded context: put verified 10-K passages FIRST (so token caps never crop sources),
        # followed by a concise HydraDB graph-edge summary.
        sources: list[dict] = []
        passage_blocks: list[str] = []
        for idx, sid in enumerate(sids[:6], start=1):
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
            passage_blocks.append(f"[{idx}] ({c.source_file}, {c.page_id}, {c.chunk_id}, FY{c.fiscal_year}):\n{c.text}")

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
