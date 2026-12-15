# HydraDB 0.5.0 and SelfGraph field notes

Notes recorded while integrating SelfGraph (`kaya/db.py`, `kaya/ingest.py`, `kaya/graph_rag.py`) against HydraDB `0.5.0` on SEC Form 10-K filings.

## What failed in naive setup and how we fixed it

1. Fuzzy entity matching (`resolver="fuzzy"`) merges unrelated S&P 100 filings into mega-hubs.
   - SEC 10-Ks repeat generic strings ("the Company", "Corporation", "Common Stock") across every issuer.
   - Under `resolver="fuzzy"`, SelfGraph folded unrelated banks, semiconductor firms, and insurers into single hub nodes (for example `org:aig`).
   - Fix: Isolated a clean namespace (`kaya_v2`), enabled `resolver="exact"`, excluded generic corporate noun phrases from aliases, and attached local `BAAI/bge-small-en-v1.5` node vectors (`LocalBGEEmbedder` in `kaya/db.py`).

2. Embedding-only seeds miss short ticker symbols during PPR retrieval.
   - Queries naming short tickers (`GS`, `JPM`, `INTC`, `NVDA`) or exact regulatory abbreviations lost lexical precision when using semantic seeds alone.
   - Fix: Run dual-seed Personalized PageRank in `KayaGraphEngine.retrieve_evidence()` pairing `seeds="embeddings"` with `seeds="synonyms"` and `rerank="lexical"`.

3. `check_answerable()` triggers a `70.1 s` `AllVertexScan` per query on HydraDB `0.5.0`.
   - `selfgraph.retrieval.check_answerable` uses a fast `seed_candidates` path only when the backend store implements `seed_candidates` (`selfgraph/retrieval.py:2681`). Because `selfgraph.stores.hydradb` omits `seed_candidates`, every `check_answerable()` call falls back to `scan_entities` + `scan_relations` (`AllVertexScan`) across all `4,368` nodes and `3,742` relations (`70,142 ms` vs `6,416 ms` measured on question #1).
   - Fix: Reuse a persistent warmed `KayaGraphEngine` session inside FastAPI lifespan (`kaya/api.py`), default `include_answerability=False` on `/api/query` while computing coverage deterministically from traversed subgraph entities and sources (`<1 ms`), and reserve `check_answerable()` for FastMCP (`check_answerable`, `trace_question`) or opt-in `include_answerability=True`.

4. `PathStep` endpoint fields on SelfGraph responses.
   - `selfgraph.models.PathStep` exposes connected entities through `step.relation.from_entity` and `step.relation.to_entity`, not attributes directly on `step`.
   - Fix: Updated `_serialize_paths()` in `kaya/graph_rag.py` to read `step.relation.from_entity` and `step.relation.to_entity` defensively.

5. Passage ordering inside LLM synthesis context.
   - Placing long graph edge dumps before raw 10-K text excerpts caused token truncation to drop numerical footnote details on 3-hop answers.
   - Fix: Emit `VERIFIED 10-K SOURCES:` first (up to six chunks, strict `4,000`-token `o200k_base` parity across baselines) followed by a compact 10-line `HYDRADB GRAPH PATHS:` summary.

## Operational facts verified against `kaya-hydradb-1`

- HydraDB `0.5.0` listens on Bolt (`127.0.0.1:7687`), HTTP query API (`127.0.0.1:8443`), and health/admin (`127.0.0.1:9090`).
- Read-only Cypher endpoints (`/api/cypher` and MCP `cypher`) pass all user queries through `kaya/guard.py`, rejecting write keywords (`CREATE`, `MERGE`, `DELETE`, `SET`, `DROP`, `REMOVE`) and semicolon-chained statements before execution.
- Live persisted state in namespace `kaya_v2`: `4,368` entity nodes, `3,742` typed relations (`316` retired `is_current=false` + `3,426` active), and `351` indexed sources (`316 / 316` of the pre-committed `14`-company, `5`-sector cohort from `FY2022–FY2024`, plus `35` earlier non-cohort chunks).
