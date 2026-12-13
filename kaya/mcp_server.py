"""Read-only MCP server over Kaya's HydraDB 0.5.0 SEC 10-K graph (adapted from hydradb-oss-hack)."""

from __future__ import annotations

import asyncio
import json

from mcp.server.fastmcp import FastMCP

from .config import get_settings
from .data import load_benchmark
from .db import FIN_SCHEMA, HydraHTTPClient, make_selfgraph
from .graph_rag import KayaGraphEngine
from .guard import UnsafeCypher, assert_read_only

mcp = FastMCP("kaya")

_CHUNKS_CACHE = None


def _get_chunks():
    global _CHUNKS_CACHE
    if _CHUNKS_CACHE is None:
        _CHUNKS_CACHE, _, _ = load_benchmark()
    return _CHUNKS_CACHE


@mcp.tool()
async def schema() -> str:
    """Return the Kaya SEC 10-K ontology and HydraDB OpenCypher read rules."""
    entities = [e.name for e in FIN_SCHEMA.entities]
    rels = [r.type for r in FIN_SCHEMA.relations]
    return json.dumps(
        {
            "namespace": get_settings().namespace,
            "entity_types": entities,
            "relation_types": rels,
            "hydradb_rules": [
                "Always anchor MATCH clauses with an id or explicit label/property predicate.",
                "Project explicit node/edge properties (RETURN n.id, n.name), not bare edge variables.",
                "All mutations are blocked by Kaya's read-only Cypher guard.",
            ],
        },
        indent=2,
    )


@mcp.tool()
async def check_answerable(question: str, as_of: str | None = None) -> str:
    """Check whether the HydraDB graph contains grounded entities and paths for a question."""
    g = make_selfgraph(with_llm=False)
    async with g:
        rep = await g.check_answerable(question, as_of=as_of, depth=3)
        return rep.model_dump_json(indent=2)


@mcp.tool()
async def trace_question(question: str, as_of: str | None = None, depth: int = 3) -> str:
    """Traverse HydraDB from question seeds and return graph paths, conflicts, and 10-K sources."""
    chunks = _get_chunks()
    async with KayaGraphEngine(chunks) as engine:
        res = await engine.retrieve_evidence(question, as_of=as_of, depth=depth)
        return json.dumps(
            {
                "answerability": res.answerability,
                "missing_terms": list(res.missing_terms),
                "retrieval_ms": round(res.retrieval_ms, 2),
                "path_steps": res.path_steps,
                "nodes": res.nodes[:30],
                "edges": res.edges[:30],
                "conflicts": res.conflicts,
                "sources": res.sources,
            },
            indent=2,
        )


@mcp.tool()
async def cypher(query: str) -> str:
    """Execute a read-only OpenCypher query against HydraDB 0.5.0."""
    try:
        assert_read_only(query)
    except UnsafeCypher as exc:
        return json.dumps({"error": exc.rejection.as_dict()}, indent=2)
    client = HydraHTTPClient()
    res = await asyncio.to_thread(client.query, query, read_only=True)
    return json.dumps(res, indent=2)


if __name__ == "__main__":
    mcp.run()
