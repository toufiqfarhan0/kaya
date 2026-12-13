# Architecture

Kaya turns unstructured SEC Form 10-K filings into a typed, temporal knowledge graph stored in HydraDB 0.5.0 via SelfGraph.

## Data flow

1. Corpus ingestion (`kaya/ingest.py`): reads the `FinReflectKG-MultiHopQA` dataset (`157` S&P 100 Form 10-K filings from FY2022 to FY2024, `826` chunks). Chunks are inserted chronologically via `SelfGraph.insert.text` with `contradiction="supersede"`, `resolver="exact"`, and local `BAAI/bge-small-en-v1.5` node embeddings (`kaya/db.py`).
2. Financial schema (`kaya/db.py`): defines `10` entity types (`ORG`, `COMP`, `ORG_REG`, `PERSON`, `SEGMENT`, `FIN_INST`, `FIN_METRIC`, `RISK_FACTOR`, `PRODUCT`, `GPE`) and `10` relation types (`HAS_STAKE_IN`, `OPERATES`, `DISCLOSES`, `REGULATES`, `MEMBER_OF`, `ISSUES`, `PARTNERS_WITH`, `INVESTS_IN`, `IMPACTS`, `LOCATED_IN`).
3. Dual-seed graph retrieval (`kaya/graph_rag.py`): checks answerability with `check_answerable()`, runs Personalized PageRank (`strategy="ppr"`) with semantic BGE seeds paired with synonym/lexical seeds (`seeds="synonyms"`, `rerank="lexical"`), queries `as_of` snapshots for historical years mentioned in the prompt, and resolves shortest path steps via `find_path()`.
4. Fair synthesis (`kaya/llm.py`): passes up to six retrieved filing excerpts plus the traversed HydraDB edges to the same LLM used by the Vector RAG and Metadata-Filtered Hybrid RAG baselines (`VectorIndex` in `kaya/vector_rag.py`).
5. Read-only Cypher and MCP (`kaya/guard.py`, `kaya/mcp_server.py`, `kaya/api.py`): blocks all Cypher writes (`CREATE`, `MERGE`, `DELETE`, `SET`, `DROP`, `REMOVE`, multi-statement queries) before execution. FastMCP exposes `health`, `schema`, `trace_question`, `check_answerable`, and guarded `cypher` tools over stdio.
