# Technical Walkthrough (Loom / YouTube Recording Guide — No AI Voiceover)

Record at **1080p with camera bubble + screen** (Loom or OBS + YouTube). Do **not** use AI voiceover; walk through the real app and cite the exact numbers visible on `docs/results.md` / `/benchmarks`.

## Pre-recording checklist
1. Start HydraDB and Kaya locally (`docker compose up -d --wait hydradb && uv run uvicorn kaya.api:app --host 127.0.0.1 --port 8000`) or open your live deployed Railway URL (`https://<service>.up.railway.app`, or Render backup `https://<your-service>.onrender.com`).
2. Warm up one Workbench query before hitting Record so `LocalBGEEmbedder` and `_seed_index` are already in RAM (`~5–9s` per graph walk afterward).
3. Keep 4 tabs open: Live Kaya App (`/` -> `/workbench`), `/benchmarks`, `/explorer`, and GitHub repo (`eval/` + `kaya/graph_rag.py`).

## 4-minute beat sheet

### 0:00 – 0:45 | Problem & Hackathon Rule Fit
- **Show:** `/` Overview -> Hero point-cloud -> scroll to `#scans` (`make eval` ledger).
- **Cover on mic:** Vector RAG grabs chunks that match phrases like `"credit facility"` or `"stock compensation"`, even when an assertion spans two separate companies or a 2024 10-K superseded a 2022 disclosure. Kaya builds on **HydraDB 0.5.0** + **SelfGraph** using `FinReflectKG-MultiHopQA` (`14` S&P 100 companies across `5` sectors, `316` chunks, `208` complete multi-hop test questions; `4,368` entities, `3,742` typed relations [`316` retired + `3,426` active], `351` indexed sources).

### 0:45 – 1:45 | Live Demo: Vector RAG vs Kaya on HydraDB
- **Show:** Click **Workbench** (`/workbench`), load an `inter_document_cross_company` or 3-hop `inter_document_same_company` example, keep **Compare** mode active, and click **Run**.
- **Cover on mic:** Show the left Vector RAG card missing a hop or mixing expired context vs Kaya walking the SelfGraph entities in HydraDB. Point out the interactive SVG subgraph (`#A3E635` active edges, `#F87171` superseded/retired edges), the step-by-step shortest paths (`PathStep`), and clickable `[Filing, Page, Chunk]` provenance cards. Click one node to show neighbor edges update.

### 1:45 – 2:45 | Engineering Challenges Faced & How We Resolved Them
- **Show:** Switch briefly to `docs/hydradb-notes.md` / `kaya/graph_rag.py` + `/explorer`.
- **Walk through 4 concrete bugs we hit and fixed on real 10-Ks:**
  1. **Boilerplate hub collapse (`resolver="fuzzy"`):** Generic 10-K nouns (`"the Company"`, `"Registrant"`) merged unrelated banks and chipmakers into mega-hubs (`org:aig`). Switching to `kaya_v2` with `resolver="exact"`, alias blocklists in `EXTRACTION_INSTRUCTIONS`, and `BAAI/bge-small-en-v1.5` node vectors restored clean per-company subgraphs.
  2. **The `70.1s` `check_answerable` full-scan trap:** Because `selfgraph.stores.hydradb` has no `seed_candidates` hook, calling `check_answerable()` triggered a full `AllVertexScan` over `4,368` nodes + `3,742` relations (`~70,142 ms` per query vs `6,416 ms` without it). Persisting a warm `KayaGraphEngine` session in FastAPI and defaulting `/api/query` to `include_answerability=False` (keeping `check_answerable()` in FastMCP `check_answerable`/`trace_question` and opt-in `include_answerability=True`) cut warm query latency >10x.
  3. **Short ticker starvation (`INTC`, `NVDA`, `GS`):** Dense embedding PPR alone missed short ticker mentions; pairing `seeds="embeddings"` with `seeds="synonyms"` restored ticker recall.
  4. **Context truncation on numerical footnotes:** Printing long graph dumps before prose cropped dollar figures; putting raw `VERIFIED 10-K SOURCES:` ahead of compact `HYDRADB GRAPH PATHS:` kept exact numbers intact under an equal `4,000`-token `o200k_base` budget across all baselines.
- **On `/explorer`:** Run the sample `MATCH (n:Entity {ns: 'kaya_v2'}) ...` read query, then click **Test mutation guard** to prove `kaya/guard.py` blocks `DELETE`/`CREATE` statically before hitting HydraDB.

### 2:45 – 3:30 | Fair Benchmark Suite (`eval/` & `make eval`)
- **Show:** `/benchmarks` and repo `eval/` folder (`eval/run_eval.py`, `eval/run_baselines.py`, `eval/report.py`).
- **Cover on mic:** Explain zero test-question leakage during chronological ingestion (`FY2022 -> FY2024`), equal `4,000`-token context parity, identical `BAAI/bge-small-en-v1.5` embedder and `gemini-3.5-flash-lite` LLM across Plain Vector RAG, Metadata-Filtered Hybrid RAG, and Kaya (`35.1%` vs `26.4%` vs `16.8%` Hop-Complete Recall@6; `37.9%` vs `20.4%` vs `14.6%` Cross-Year; `26.7%` vs `24.4%` E2E accuracy and `37.8%` vs `30.0%` mean score on `N=45`), plus exact cost/query (`$0.00040`) and p50/p95 latencies (`8,769.4 ms` retrieval / `12,195 ms` E2E vs `25.1 ms` / `1,752 ms` Vector).

### 3:30 – 4:00 | Buyers, Go-to-Market & Open Source
- **Show:** `/pitch` (GTM slide) or `docs/gtm.md`.
- **Cover on mic:** Built for credit/covenant analysts verifying `as_of` debt roll-offs, M&A diligence teams tracing indirect stakes/subsidiaries, and internal MCP research agents replacing manual multi-filing checks (`$1,000–$3,000/seat` workflows). Repo is MIT-licensed and deploys full-accuracy on Railway (`infra/railway/Dockerfile`) or free on Render (`render.yaml`).
