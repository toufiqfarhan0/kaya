# Vector RAG guesses on multi-year SEC 10-Ks. A knowledge graph can prove its answer.

Flat vector search finds a passage that looks right. It breaks when a question connects two footnotes, crosses two companies, or asks which credit facility replaced an expired bridge loan two years later.

We built Kaya for the HydraDB Hackathon using HydraDB 0.5.0 as the graph database and SelfGraph to extract typed financial entities and relations directly from SEC Form 10-K filings (`FinReflectKG-MultiHopQA`, `157` S&P 100 filings, `826` chunks).

## Why cosine similarity fails on 10-Ks

- Filings reuse identical boilerplate phrases such as "the Company" across banks, insurers, and chipmakers.
- Fuzzy string resolution merges distinct issuers into mega-hubs unless you pair `resolver="exact"` with dense BGE entity embeddings (`BAAI/bge-small-en-v1.5`).
- Credit amendments in 2024 retire commitments from 2022; flat chunk retrieval blends expired facilities with active terms.

## What changed with SelfGraph and HydraDB

1. Chronological ingestion (`FY2022 -> FY2023 -> FY2024`) writes `contradiction="supersede"` edges into HydraDB so `as_of` reads recover past commitments cleanly.
2. Dual-seed Personalized PageRank combines semantic BGE entity seeds with synonym matching so exact tickers (`INTC`, `NVDA`, `GS`, `JPM`) and indirect bridge entities both stay reachable.
3. Every response shows its traversed subgraph, shortest path steps, and `[Filing, Page, Chunk]` provenance, backed by a read-only OpenCypher guard and FastMCP endpoint (`kaya/mcp_server.py`).

All retrieval, end-to-end accuracy, cost, and latency numbers are reproducible via `make eval` and tracked in `docs/results.md`.
