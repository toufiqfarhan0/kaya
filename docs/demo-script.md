# Three-minute demo video script

Record `http://127.0.0.1:8000` at 1080p after `eval.run_eval` and `eval.report` update `docs/results.md`. Every beat covers the problem, live product execution, and the separate roles of **SelfGraph** and **HydraDB**.

## Shot-by-shot voiceover and click plan

### 0:00 to 0:40 — The problem (where Vector RAG breaks)
- **On screen:** Start on `/` Overview, scroll to `#scans` (`make eval` ledger) and open `/benchmarks`.
- **Voiceover:** *"Plain vector search finds passages that look similar by cosine similarity. In S&P 100 Form 10-K filings, boilerplate phrases collapse companies together and 2024 amendments blend with retired 2022 disclosures. Across our pre-committed 14-company / 5-sector cohort (`316` chunks, `208` complete multi-hop test questions, identical `4,000`-token `o200k_base` budget and `gemini-3.5-flash-lite`), Plain Vector RAG scores 16.8% hop-complete Recall@6 (`14.6%` cross-year), while Kaya hits 35.1% Recall@6 and 37.9% cross-year (`37.8%` vs `30.0%` E2E mean graded score, `26.7%` vs `24.4%` strict accuracy on `N=45`)."*

### 0:40 to 1:35 — What SelfGraph and HydraDB do together (Live Workbench proof)
- **On screen:** Navigate to `/workbench`, pick `INTC / NVDA` (`3-hop`) or `GS / JPM` (`3-hop`), and click **Compare Kaya vs Vector RAG**.
- **Voiceover:** *"Kaya separates extraction from storage. First, **SelfGraph** (`kaya/ingest.py`) turns raw 10-K markdown passages chronologically (`FY2022 -> FY2024`) into a 10-entity, 10-relation financial graph using `resolver='exact'` and `LocalBGEEmbedder`. Second, **HydraDB 0.5.0** stores those versioned nodes (`4,368` entities, `3,742` relations, `351` sources) and `contradiction='supersede'` edges over Bolt and HTTP. When we run a query on `/api/query`, Kaya runs dual-seed Personalized PageRank (`embeddings + synonyms`) inside HydraDB without the 70-second `AllVertexScan` in `check_answerable()`, traces shortest `PathStep` chains, and renders the live subgraph alongside clickable `[Filing, Page, Chunk]` excerpts."*
- **Action:** Click a node in the flowing SVG subgraph (`Stock compensation` or `New York`) to show its connected relationship tags update live underneath.

### 1:35 to 2:20 — Guarded HydraDB Cypher, temporal `as_of`, and MCP
- **On screen:** Open `/` `#cut` (`as_of` slider) briefly or `/workbench` `As of FY2022` chip, then switch to `/explorer`. Run `MATCH (n:Entity {ns: 'kaya_v2'}) RETURN n.id AS id, n.name AS name, n.type AS type LIMIT 15`, then click **Test mutation guard** -> **Execute read query**.
- **Voiceover:** *"Notice how **HydraDB** lets us filter historical fiscal states at any `as_of` snapshot, and lets analysts inspect the graph directly via OpenCypher or our `kaya.mcp_server` stdio endpoint (which also exposes `check_answerable()` and `trace_question()`). Attempting a write (`DELETE n`) is blocked before hitting HydraDB by `kaya/guard.py`."*

### 2:20 to 3:00 — Reproducible benchmarks, Pitch, and who pays
- **On screen:** Open `/pitch` (`Slide 6` & `Slide 8`), then `/benchmarks` (`End-to-End Accuracy, Cost & Latency` table).
- **Voiceover:** *"Every number in Kaya reruns via one command (`eval.run_eval` + `eval.report`). Who uses this workflow? Credit risk teams verifying covenant roll-offs across multi-year 10-Ks, M&A diligence associates tracing peer footnotes and indirect stakes, and agent platforms wiring cited 10-K data into internal copilots. Those workflows are currently gated behind \$1,000–\$3,000/month terminal seats."*
