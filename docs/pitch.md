# Pitch: Kaya

## One-line problem

Flat vector RAG returns single 10-K passages that look similar by embedding distance, dropping cross-company entity bridges and blending expired 2022 debt terms with current 2024 filings.

## One-line product

Kaya indexes Form 10-K filings chronologically with **SelfGraph** into **HydraDB `0.5.0`**, verifies historical `as_of` state and multi-hop paths before generation, and renders cited `[Filing, Page, Chunk]` proof alongside a fair Vector RAG baseline.

## HydraDB vs SelfGraph split

- **SelfGraph:** Schema extraction (`10` entity types, `10` relation types), `LocalBGEEmbedder` (`BAAI/bge-small-en-v1.5`), `check_answerable()`, dual-seed `retrieve(strategy="ppr")`, and `find_path()`.
- **HydraDB `0.5.0`:** Persistent Bolt/HTTP graph storage (`kaya_v2`), temporal `contradiction="supersede"` versioning, `as_of` snapshot filtering, Personalized PageRank execution, and read-only OpenCypher querying via `/api/cypher` and `kaya/mcp_server.py`.

## Evidence & numbers

All retrieval recall, accuracy, token cost, and latency numbers come directly from [docs/results.md](file:///C:/Users/toufi/Desktop/kaya/docs/results.md) and [eval/results/benchmark.json](file:///C:/Users/toufi/Desktop/kaya/eval/results/benchmark.json) (`FinReflectKG-MultiHopQA`, `domyn/FinMultiHopQA` official test split, same `BAAI/bge-small-en-v1.5` embedder and `gemini-3.5-flash-lite` across all arms).
