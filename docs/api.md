# Kaya HTTP and MCP API reference

Base server: `uvicorn kaya.api:app --host 127.0.0.1 --port 8000`.

## HTTP endpoints

| Method & Path | Purpose | Notes |
|---|---|---|
| `GET /api/health` | HydraDB connection status, active namespace (`kaya_v2`), node/relation counts, and configured LLM/embedder models. | Reads live counts via SelfGraph against `127.0.0.1:7687`. |
| `GET /api/examples?limit=12` | Returns multi-hop benchmark questions from `FinReflectKG-MultiHopQA` along with gold `[Filing, Page, Chunk]` source IDs. | Used by `/workbench`. |
| `POST /api/query` | Executes `compare`, `kaya`, or `vector` arm (`question`, optional `as_of` ISO date, `mode`). | Runs Kaya and Vector RAG concurrently on the same LLM and chunks. |
| `GET /api/benchmarks` | Serves `eval/results/benchmark.json` plus baseline metrics when present. | Populates Landing Page and `/benchmarks`. |
| `GET /api/corpus` | Filters ingested/test 10-K chunks by optional `ticker` and `year` plus SelfGraph schema tags. | Powers `/explorer`. |
| `POST /api/cypher` | Runs a guarded read-only OpenCypher query against HydraDB `0.5.0`. | Mutations and multi-statements return `400` from `kaya/guard.py`. |

## Read-only FastMCP tools (`python -m kaya.mcp_server`)

- `health()`: checks HydraDB readiness and graph counts.
- `schema()`: returns the 10 SelfGraph financial entity types, 10 relation types, and Cypher guard constraints.
- `check_answerable(question, as_of=None)`: verifies entity/term coverage before running synthesis.
- `trace_question(question, as_of=None)`: returns answerability, shortest path steps, nodes, edges, and `[Filing, Page, Chunk]` sources.
- `cypher(query)`: executes validated read-only OpenCypher queries over stdio MCP.
