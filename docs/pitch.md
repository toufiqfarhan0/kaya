# Pitch: Kaya

## One-line problem

Flat vector RAG returns single 10-K passages by embedding similarity. That drops cross-company entity bridges and blends expired 2022 debt terms with current 2024 filings.

## One-line product

Kaya indexes Form 10-K filings chronologically with SelfGraph into HydraDB `0.5.0`. It verifies historical `as_of` state and multi-hop paths before generation, then renders cited `[Filing, Page, Chunk]` proof alongside a fair Vector RAG baseline.

## HydraDB vs SelfGraph split

- SelfGraph: Schema extraction (`10` entity types, `10` relation types), `LocalBGEEmbedder` (`BAAI/bge-small-en-v1.5`), dual-seed `retrieve(strategy="ppr")`, `find_path()`, and opt-in/MCP `check_answerable()`.
- HydraDB `0.5.0`: Persistent Bolt/HTTP graph storage (`kaya_v2`: `4,368` entities, `3,742` typed relations [`316` retired `is_current=false` + `3,426` active], `351` indexed sources), temporal `contradiction="supersede"` versioning, `as_of` snapshot filtering, Personalized PageRank execution, and read-only OpenCypher querying via `/api/cypher` and `kaya/mcp_server.py`.

## Evidence and numbers

All retrieval recall, accuracy, token cost, and latency numbers come directly from [docs/results.md](results.md) and [eval/results/benchmark.json](../eval/results/benchmark.json) (`FinReflectKG-MultiHopQA`, `domyn/FinMultiHopQA` official `test` split, `14`-company cohort with `316` chunks and `208` retrieval questions / `N=45` E2E QA, identical `BAAI/bge-small-en-v1.5` embedder, `4,000`-token `o200k_base` parity, and `gemini-3.5-flash-lite` across all arms).
