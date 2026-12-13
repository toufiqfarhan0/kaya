# HydraDB 0.5.0 and SelfGraph field notes

Notes recorded while integrating SelfGraph (`kaya/db.py`, `kaya/ingest.py`, `kaya/graph_rag.py`) against HydraDB `0.5.0` on real SEC Form 10-K filings.

## What failed in naive setup and how we fixed it

1. Fuzzy entity matching (`resolver="fuzzy"`) merges unrelated S&P 100 filings into mega-hubs.
   - SEC 10-Ks repeat generic boilerplate strings ("the Company", "Corporation", "Common Stock") across every issuer.
   - Under `resolver="fuzzy"`, SelfGraph folded unrelated banks, semiconductor firms, and insurers into single hub nodes (for example `org:aig`).
   - Fix: isolated a clean namespace (`kaya_v2`), enabled `resolver="exact"`, excluded generic corporate noun phrases from aliases, and attached local `BAAI/bge-small-en-v1.5` node vectors (`LocalBGEEmbedder` in `kaya/db.py`).

2. Embedding-only seeds miss short ticker symbols during PPR retrieval.
   - Queries naming short tickers (`GS`, `JPM`, `INTC`, `NVDA`) or exact regulatory abbreviations sometimes lost lexical precision when using semantic seeds alone.
   - Fix: run dual-seed Personalized PageRank in `KayaGraphEngine.retrieve_evidence()` pairing `seeds="embeddings"` with `seeds="synonyms"`, `rerank="lexical"`, and `budget_tokens=5500`.

3. `PathStep` endpoint fields on SelfGraph responses.
   - `selfgraph.models.PathStep` exposes connected entities through `step.relation.from_entity` and `step.relation.to_entity`, not attributes directly on `step`.
   - Fix: updated `_serialize_paths()` in `kaya/graph_rag.py` to read `step.relation.from_entity` and `step.relation.to_entity` defensively.

4. Passage ordering inside LLM synthesis context.
   - Placing long graph edge dumps before raw 10-K text excerpts caused token truncation to drop numerical footnote details on 3-hop answers.
   - Fix: emit `VERIFIED 10-K SOURCES:` first (up to six chunks) followed by a compact 10-line `HYDRADB GRAPH PATHS:` summary.

## Operational facts verified against `kaya-hydradb-1`

- HydraDB `0.5.0` listens on Bolt (`127.0.0.1:7687`), HTTP query API (`127.0.0.1:8443`), and health/admin (`127.0.0.1:9090`).
- Read-only Cypher endpoints (`/api/cypher` and MCP `cypher`) pass all user queries through `kaya/guard.py`, rejecting write keywords (`CREATE`, `MERGE`, `DELETE`, `SET`, `DROP`, `REMOVE`) and semicolon-chained statements before execution.
- Live persisted state in namespace `kaya_v2`: `1,805` entity nodes, `1,294` typed relations, and `126` indexed source chunks from `FY2022–FY2024`.
