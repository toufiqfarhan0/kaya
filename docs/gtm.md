# Go-to-market and workflow impact

## Problem solved and workflow change

Financial diligence across Form 10-K filings requires tracking facts that span multiple companies, multiple footnotes, and multiple fiscal years.

- Before Kaya: An analyst runs keyword or vector search, opens three separate 10-K PDFs (`FY2022`, `FY2023`, `FY2024`), and manually checks Item 7 liquidity notes to see whether a 2022 bridge facility or guarantee survived. Copy-pasting page citations into an investment committee memo takes `20–45 minutes` per cross-filing check and risks citing an expired clause.
- With Kaya: One multi-hop query traverses dated `contradiction="supersede"` edges in HydraDB `0.5.0` at a target `as_of` date. It returns the interactive shortest-path subgraph and binds each claim to its `[Filing, Page, Chunk]` source (`8.77 s` p50 retrieval, `$0.00040` LLM cost per query).

## Target buyers and willingness to pay

Institutional buyers in this market pay `$1,000 to $3,000 per analyst seat monthly` for platforms such as AlphaSense, Hebbia, Bloomberg Terminal, and Capital IQ.

1. Credit and covenant risk analysts (buy-side credit funds, commercial banking): Verify credit agreements, maturing debt tranches, and parent guarantees across multi-year filings using `as_of` snapshots (`37.9%` Kaya cross-year Recall@6 vs `14.6%` Plain Vector RAG and `20.4%` Filtered Hybrid across `N=208` multi-hop cohort questions).
2. M&A and corporate development diligence associates: Compare subsidiary ownership, joint ventures, and peer accounting allocations (such as Intel vs NVIDIA segment stock-based compensation treatment) across 2-hop and 3-hop filings (`26.4%` Kaya 3-hop Recall@6 vs `13.2%` Vector, `2.0x`; `29.4%` vs `17.6%` cross-company).
3. Institutional AI agent and equity research teams (MCP): Embed `kaya/mcp_server.py` into internal copilots. `kaya/guard.py` enforces read-only Cypher validation, and every returned statement carries `[Filing, Page, Chunk]` provenance.
