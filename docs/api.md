# Kaya HTTP and MCP API reference

Base server: `uvicorn kaya.api:app --host 127.0.0.1 --port 8000`.

## HTTP endpoints

| Method & Path | Purpose | Notes |
|---|---|---|
| `GET /api/health` | HydraDB connection status, active namespace (`kaya_v2`), node/relation counts, and configured LLM/embedder models. | Reads cached counts populated via parallel HTTP OpenCypher queries against `127.0.0.1:8443`. |
| `GET /api/portfolio` | Covered S&P 100 tickers, indexed filing years, document counts, and retired (`is_current = false`) disclosure alerts. | Powers Explorer `Issuer Portfolios`. |
| `GET /api/examples?limit=12` | Returns multi-hop benchmark questions from `FinReflectKG-MultiHopQA` along with gold `[Filing, Page, Chunk]` source IDs. | Used by `/workbench`. |
| `POST /api/query` | Executes `compare`, `all`, `kaya`, or `vector` mode (`question`, optional `as_of` ISO date, `mode`). | Runs dual-seed PPR (`include_answerability=False`) and Vector RAG on the same LLM and chunks. |
| `POST /api/temporal-diff` | Compares historical `as_of` vs current (`FY2024`) HydraDB snapshots alongside `is_current = false` retired edges. | Powers Workbench `Temporal Audit` and `make load`. |
| `POST /api/ingest` | Ingests raw text (`ticker`, `fiscal_year`, `title`, `text`) into HydraDB via SelfGraph `contradiction="supersede"` and appends to `VectorIndex`. | Persists uploaded metadata under `data/uploads/`. |
| `POST /api/ingest-file` | Multipart upload (`file`, `ticker`, `fiscal_year`) for `.pdf` (`pypdf` text extraction), `.txt`, or `.md` filings into HydraDB + `VectorIndex`. | Powers Explorer `Live Ingest`. |
| `GET /api/benchmarks` | Serves `eval/results/benchmark.json`, `baselines.json`, and `load.json` when present. | Populates `/`, `/benchmarks`, `/docs`, and `/pitch`. |
| `GET /api/corpus` | Searches and paginates indexed/test 10-K chunks (`q`, `ticker`, `year`, `offset`, `limit`, `total_filtered`) plus `FIN_SCHEMA`. | Powers Explorer `Filing Browser`. |
| `POST /api/cypher` | Runs a guarded read-only OpenCypher query against HydraDB `0.5.0`. | Mutations and multi-statements return `400` from `kaya/guard.py`. |

## Read-only FastMCP tools (`uv run python -m kaya.mcp_server`)

- `health()`: checks HydraDB readiness and graph entity/relation/source counts.
- `schema()`: returns the 10 SelfGraph financial entity types, 10 relation types, and Cypher guard constraints.
- `list_portfolio()`: lists covered issuers, filing years, and recent retired (`is_current = false`) disclosures.
- `check_answerable(question, as_of=None)`: standalone opt-in entity/term coverage check (runs a full-graph scan in HydraDB `0.5.0`).
- `trace_question(question, as_of=None)`: runs `retrieve_evidence(..., include_answerability=True)` and returns answerability, shortest path steps, nodes, edges, and `[Filing, Page, Chunk]` sources.
- `cypher(query)`: executes validated read-only OpenCypher queries over stdio MCP.
