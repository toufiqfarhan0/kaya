# Go-to-market and workflow impact

## Specific problem solved and workflow improvement

Financial diligence across Form 10-K filings requires tracking facts that span **multiple companies**, **multiple footnotes**, and **multiple years**:
- **Before Kaya:** An analyst searches filings via keyword or vector search, opens three separate 10-K PDFs (`FY2022`, `FY2023`, `FY2024`), checks whether a 2022 bridge facility or guarantee survived in Item 7 liquidity notes, and pastes page citations manually into an investment committee memo (`20–45 minutes` per cross-filing check, plus risk of citing an expired clause).
- **With Kaya:** One multi-hop query traverses dated `contradiction="supersede"` edges in HydraDB `0.5.0` at a target `as_of` date, returns the interactive shortest-path subgraph, and binds every claim to its exact `[Filing, Page, Chunk]` source (`~8.7 s` p50 retrieval, `\$0.00043` LLM cost per query).

## Target buyers and willingness to pay

Buyers in this market currently pay `$1,000 to $3,000 per analyst seat monthly` for platforms such as AlphaSense, Hebbia, Bloomberg Terminal, and Capital IQ:

1. **Credit & covenant risk analysts (buy-side credit funds, commercial banking):** Need `as_of` verification of credit agreements, maturing debt tranches, and parent guarantees across multi-year filings (`42.7%` Kaya cross-year Recall@6 vs `14.6%` Plain Vector RAG and `20.4%` Filtered Hybrid across `N=208` multi-hop cohort questions).
2. **M&A & corporate development diligence associates:** Compare subsidiary ownership, joint ventures, and peer accounting allocations (e.g., Intel vs NVIDIA segment stock-based compensation treatment) across 2-hop and 3-hop filings (`28.3%` Kaya 3-hop Recall@6 vs `13.2%` Vector, `2.1x`).
3. **Institutional AI agent & equity research teams (MCP):** Embed `kaya/mcp_server.py` into internal copilots where `kaya/guard.py` enforces read-only Cypher validation and every returned statement carries verifiable `[Filing, Page, Chunk]` provenance.
