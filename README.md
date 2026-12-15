# Kaya

Reading multiple 200-page SEC Form 10-K filings by hand takes analysts hours. Flat vector search ("Vector RAG") grabs isolated paragraphs that *sound* alike. That causes two failures: it confuses peer companies that both call themselves `"the Company"`, and it quotes a retired 2022 loan agreement as if it were active today.

Kaya fixes that workflow for credit risk analysts, M&A diligence associates, and fintech AI engineers. Ask a multi-filing question (with an optional historical `as_of` date) and Kaya walks a dated HydraDB `0.5.0` entity graph built by SelfGraph. It returns a cited answer, an interactive proof path, retired vs active disclosures, and a head-to-head comparison against Vector RAG on the exact same text and Gemini LLM.

Live local app: `http://127.0.0.1:8000/` · Workbench: `/workbench` · Benchmarks: `/benchmarks` · Explorer: `/explorer` · Docs: `/docs` · Pitch: `/pitch`.

![Kaya Overview hero with point cloud and telemetry](docs/img/hero.png)

## Table of contents

- [What it is](#what-it-is)
- [Who it is for](#who-it-is-for)
- [Prove It hackathon fit](#prove-it-hackathon-fit)
- [Important links](#important-links)
- [Screenshots](#screenshots)
- [Built with](#built-with)
- [Prerequisites](#prerequisites)
- [Quick start](#quick-start)
- [Reproducible eval & benchmark proof](#reproducible-eval--benchmark-proof)
  - [Judge the numbers in 90 seconds](#judge-the-numbers-in-90-seconds)
  - [The failures Kaya caught and fixed](#the-failures-kaya-caught-and-fixed)
  - [How this meets the bar](#how-this-meets-the-bar)
  - [Honesty: limitations](#honesty-limitations)
- [How it works](#how-it-works)
  - [Corpus ingestion & chronological supersede](#corpus-ingestion--chronological-supersede)
  - [Dual-seed PPR & path lifecycle](#dual-seed-ppr--path-lifecycle)
  - [Fair Vector & Hybrid RAG comparison](#fair-vector--hybrid-rag-comparison)
  - [Read-only Cypher guard & FastMCP](#read-only-cypher-guard--fastmcp)
- [Web UI](#web-ui)
- [HTTP API](#http-api)
- [Configuration](#configuration)
- [Example benchmark win](#example-benchmark-win)
- [Docker setup](#docker-setup)
- [Repository layout](#repository-layout)

## What it is

Kaya is a **temporal SEC Form 10-K knowledge graph and evaluation suite** built directly on **HydraDB `0.5.0`** (`github.com/hydra-db/hydradb`) and **SelfGraph** (`github.com/hydra-db/selfgraph`). Given a multi-hop financial question and an optional historical `as_of` date, Kaya returns:

- A concise synthesized answer grounded strictly in cited `[Filing, Page, Chunk]` excerpts.
- An interactive traversed subgraph (nodes, flowing directional edges, and shortest-path steps).
- Temporal conflict / supersession state separating retired FY2022 obligations from FY2024 disclosures.
- Side-by-side latency, token cost (`USD`), and evidence comparison against Plain Vector RAG on the identical text and LLM.

## Who it is for

- Credit and covenant risk analysts (buy-side and commercial banking) cross-check Item 7 liquidity notes and debt footnotes across multi-year 10-K filings to verify whether bridge loans or guarantees expired or amended.
- M&A and corporate development diligence teams trace indirect ownership stakes, joint ventures, and peer accounting allocations across separate issuers where flat vector search hits boilerplate collisions.
- Equity research teams building MCP copilots plug read-only guarded OpenCypher and path-tracing tools (`kaya/mcp_server.py`) into internal analyst agents without risking graph writes or uncited claims.
- Evaluators verifying graph vs vector gains inspect deterministic Hop-Complete Recall@6, E2E graded accuracy, cost per question, and p50/p95 latencies from raw public filings via one reproducible command (`make eval`).

## Prove It hackathon fit

| Hackathon rule | How Kaya meets it | Where |
| --- | --- | --- |
| **One rule (HydraDB + SelfGraph)** | Runs HydraDB `0.5.0` over Bolt/HTTP with SelfGraph `insert.text(..., contradiction="supersede", resolver="exact")` extracting `4,368` entities and `3,742` typed relations (`316` retired `is_current=false` + `3,426` active) across `351` indexed 10-K sources (`316 / 316` cohort chunks), plus live PDF/text upload ingestion (`/api/ingest*`). | [`kaya/db.py`](kaya/db.py), [`kaya/ingest.py`](kaya/ingest.py) |
| **Industry + source proof** | Finance (S&P 100 Form 10-K filings). Every Workbench response prints rendered tables, inline `[1]` source pills, shortest path steps, interactive SVG subgraph, one-click IC Audit Memo export, and `[Filing, Page, Chunk]` cards. | [`kaya/graph_rag.py`](kaya/graph_rag.py), [`WorkbenchPage.tsx`](frontend/src/pages/WorkbenchPage.tsx) |
| **Public benchmark & fair LLM comparison** | `FinReflectKG-MultiHopQA` (`finreflectkg/finreflectkg-multihopqa` curated `555`-question evaluation-only release aligned with `domyn/FinMultiHopQA` `test`, zero train split/Q&A tuning). Evaluated exhaustively on our pre-committed `14`-company / `5`-sector cohort (`316` chunks, `208` complete multi-hop questions). Same `BAAI/bge-small-en-v1.5` embedder, `top_k=6`, `4,000`-token parity, and `gemini-3.5-flash-lite` across all arms. | [`eval/README.md`](eval/README.md), [`docs/results.md`](docs/results.md) |
| **Go-to-market** | Credit, M&A, and MCP buyer workflows targeting diligence workflows currently served by \$1,000–\$3,000/seat research terminals. | [`docs/gtm.md`](docs/gtm.md), `/` workflows |

## Important links

| Artifact | Path / URL |
| --- | --- |
| **Benchmark results report** | [`docs/results.md`](docs/results.md) · [`eval/results/benchmark.json`](eval/results/benchmark.json) |
| **HydraDB & SelfGraph OSS field notes** | [`docs/hydradb-notes.md`](docs/hydradb-notes.md) |
| **Architecture & decision log** | [`docs/architecture.md`](docs/architecture.md) · [`docs/decision-log.md`](docs/decision-log.md) |
| **Go-to-market & demo script** | [`docs/gtm.md`](docs/gtm.md) · [`docs/demo-script.md`](docs/demo-script.md) |
| **HTTP & MCP API reference** | [`docs/api.md`](docs/api.md) · [`docs/submission.md`](docs/submission.md) |
| **Dark-mode Pitch deck** | `http://127.0.0.1:8000/pitch` ([`PitchPage.tsx`](frontend/src/pages/PitchPage.tsx)) |

## Screenshots

| View | Preview |
| --- | --- |
| **Workbench (`compare` mode & citations)** | ![Kaya Workbench view](docs/img/workbench.png) |
| **Prove It Benchmark Results (`/benchmarks`)** | ![Kaya Benchmark Results](docs/img/benchmarks.png) |
| **Corpus & Guarded Cypher Explorer (`/explorer`)** | ![Kaya Explorer view](docs/img/explorer.png) |
| **9-Slide Pitch Deck (`/pitch`)** | ![Kaya Pitch Deck](docs/img/pitch.png) |

## Built with

| Component | Role in Kaya |
| --- | --- |
| **HydraDB `0.5.0`** | Versioned graph engine (`kaya-hydradb-1`) listening on Bolt `:7687`, HTTP `:8443`, health `:9090`. |
| **SelfGraph** | Turns SEC 10-K text into typed nodes/edges (`insert.text`, `check_answerable`, `retrieve(strategy="ppr")`, `find_path`). |
| **`BAAI/bge-small-en-v1.5`** | Shared dense embedder via FastEmbed used identically by Vector RAG, Hybrid RAG, and SelfGraph (`LocalBGEEmbedder`). |
| **Gemini `3.5 Flash-Lite`** | Shared synthesis LLM (`kaya/llm.py`) with model fallback and backup key rotation (`GEMINI_API_KEY_1`). |
| **FastAPI + Uvicorn** | Async API backend serving `/api/*`, cached `/api/health`, and built SPA routes cleanly (Swagger moved to `/api/docs`). |
| **React 19 + Vite + Framer Motion** | Hallmark Vantage dark interface (`Geologica` + `Geist Mono`), animated flowing SVG graph edges, and interactive 3D point clouds. |
| **FastMCP (`kaya.mcp_server`)** | Stdio MCP server exposing `health`, `schema`, `list_portfolio`, `check_answerable`, `trace_question`, and read-only guarded `cypher`. |

## Prerequisites

- Docker Desktop (running `kaya-hydradb:0.5.0` via [docker-compose.yml](docker-compose.yml))
- Python 3.11+ and `uv` (`0.6.6+`)
- Node.js 20+ (only if rebuilding `frontend/dist`)
- [SelfGraph](https://github.com/hydra-db/selfgraph) (`uv sync` installs it automatically from `pyproject.toml`)
- Gemini API key(s) in `.env` (`GEMINI_API_KEY`, plus optional `GEMINI_API_KEY_1`)

## Quick start

```bash
# 0. Clone and configure environment
git clone https://github.com/toufiqfarhan0/kaya.git
cd kaya
cp .env.example .env   # set GEMINI_API_KEY

# 1. Start HydraDB 0.5.0
docker compose up -d --wait hydradb

# 2. Download public FinReflectKG-MultiHopQA filings (if data/raw is absent)
uv run python -m kaya.data download

# 3. Ingest chronological FY2022 -> FY2024 10-K chunks into HydraDB (resumable)
uv run python -m kaya.ingest

# 4. Run benchmarks and generate docs/results.md (use --llm-n 0 for retrieval-only)
uv run python -m eval.run_eval
uv run python -m eval.report
```

Start the FastAPI + built Vantage UI server:

```bash
cd frontend && npm install && npm run build && cd ..
uv run uvicorn kaya.api:app --host 127.0.0.1 --port 8000
```

On systems with GNU `make`:

```bash
make up
make setup-data
make baselines
make ingest
make eval
```

## Reproducible eval & benchmark proof

### Judge the numbers in 90 seconds

Verified numbers from [`docs/results.md`](docs/results.md) and [`eval/results/benchmark.json`](eval/results/benchmark.json) across the pre-committed **14-company / 5-sector cohort** (`316` chunks, `208` complete multi-hop test questions, `N=45` stratified E2E QA, identical `4,000`-token `o200k_base` budget and `gemini-3.5-flash-lite`):

| Metric | Kaya (SelfGraph + HydraDB) | Plain Vector RAG | Filtered Hybrid RAG |
| --- | ---: | ---: | ---: |
| **Hop-Complete Recall@6 (`N=208`)** | **35.1%** (`67.4%` mean hop) | 16.8% (`47.4%`) | 26.4% (`59.4%`) |
| **2-Hop Recall@6 (`N=102`)** | **44.1%** | 20.6% | 34.3% |
| **3-Hop Multi-Filing Recall@6 (`N=106`)** | **26.4%** | 13.2% | 18.9% |
| **Cross-Company Recall@6 (`N=17`)** | **29.4%** | 17.6% | 17.6% |
| **Cross-Year Same-Company Recall@6 (`N=103`)** | **37.9%** | 14.6% | 20.4% |
| **End-to-End Accuracy (`N=45`)** | **26.7%** (`[15.6%, 40.0%]` CI) | 24.4% (`[13.3%, 37.8%]`) | 24.4% (`[13.3%, 37.8%]`) |
| **Mean Graded Score (w/ Partial, `N=45`)** | **37.8%** | 30.0% | 32.2% |
| **LLM Cost / Question** | \$0.00040 | \$0.00038 | \$0.00039 |
| **p50 Retrieval / Total Latency** | 8.77 s / 12.20 s | 25.1 ms / 1.75 s | 19.4 ms / 1.72 s |

### The failures Kaya caught and fixed

1. `SourceVersion` sub-chunk drops (`sv_to_sid`): SelfGraph splits long markdown 10-Ks into child `SourceVersion` nodes (`sv:<hash>:chunk:1..N`) without repeating the parent `[source_id]` header. Querying `MATCH (sv:SourceVersion {ns: $ns}) RETURN sv.sid, sv.source_id` resolved sub-chunks cleanly back to `[Filing, Page, Chunk]` citations.
2. Boilerplate hub collapse (`resolver="fuzzy"`): Under fuzzy matching, phrases such as `"the Company"` and `"Corporation"` merged unrelated banks and semiconductor issuers into single mega-hubs (`org:aig`). Switching to namespace `kaya_v2` with `resolver="exact"`, alias blocklists, and `BAAI/bge-small-en-v1.5` node vectors restored separate per-company subgraphs.
3. Short ticker starvation and unbounded path latency: Queries naming exact tickers (`INTC`, `NVDA`, `GS`, `JPM`) dropped recall under embedding-only seeding, while concurrent embedding PPR walks over historical years spiked tail latency. Pairing `seeds="embeddings"` with `seeds="synonyms"`, cross-company RRF reranking strictly within HydraDB candidates, fast synonym historical `as_of` walks, and `find_path(..., timeout=4.0)` in [`kaya/graph_rag.py`](kaya/graph_rag.py) lifted Cross-Company Recall@6 (`+11.8 pts`) and cut p50 E2E latency nearly in half (`22.3 s` to `12.2 s`).
4. `PathStep` attribute mismatch and prompt truncation: SelfGraph stores path endpoints on `step.relation.from_entity` and `step.relation.to_entity`, not directly on `step`. Ordering raw `VERIFIED 10-K SOURCES:` before compact `HYDRADB GRAPH PATHS:` kept numerical footnotes intact under LLM output limits.

### How this meets the bar

- Fair same-text, same-LLM test: [`eval/run_eval.py`](eval/run_eval.py) evaluates Plain Vector RAG, Metadata-Filtered Hybrid RAG (`bge-small + BM25 + ticker/year filters`), and Kaya over the exact same ingested chunk set (`eval_chunks`) with the same Gemini synthesis and grader calls.
- Deterministic retrieval scoring: Gold answers carry exact `[Filing, Page, Chunk]` source IDs so Hop-Complete Recall@6 requires zero LLM judges.
- Checks and tests: Run lint, unit tests, and live HydraDB integration suites via:

```bash
make doctor
uv run pytest tests -m integration -v
```

### Honesty: limitations

- Pre-committed 14-company / 5-sector cohort (`316 / 826` chunks, `208` complete test questions): `FinReflectKG-MultiHopQA` is a curated `555`-question evaluation-only release across `68` issuers and `157` filings (`zero` train split). `kaya/ingest.py` reads raw filing text only, with zero visibility into test questions. To fit free-tier extraction limits without cherry-picking, we pre-committed 14 S&P 100 issuers (`Financials: JPM, GS, BLK, MET, COF`; `Semiconductors: INTC, NVDA, TXN`; `Energy & Utilities: DUK, NEE`; `Industrials & Defense: CAT, GE, RTX`; `Media & Telecom: CMCSA`) chronologically (`316 / 316` cohort chunks + `35` earlier non-cohort chunks = `351` total sources in `kaya_v2`). We scored all `208` cohort test questions (and support `--scope all` for all `555`).
- Latency and confidence intervals: Graph traversal takes `8,769.4 ms` (`8.77 s`) p50 retrieval (`12,195 ms` p50 E2E, `24,675 ms` p95) versus `25.1 ms` flat FAISS (`1,752 ms` p50 E2E). That trades speed for +23.3 pts Cross-Year (`37.9%` vs `14.6%`), +11.8 pts Cross-Company (`29.4%` vs `17.6%`), and +7.8 pts E2E Mean Score (`37.8%` vs `30.0%`). Bootstrap 95% confidence intervals over `N=45` (`[15.6%, 40.0%]` vs `[13.3%, 37.8%]`) still overlap on strict accuracy (`26.7%` vs `24.4%`).

## How it works

```text
SEC 10-K JSON  ->  kaya/ingest.py (FY2022 -> FY2024, contradiction="supersede", resolver="exact")
                        |
                        v
                   HydraDB 0.5.0 (kaya_v2: 4,368 entities, 3,742 relations [316 retired + 3,426 active], 351 sources)
                        |
   Query + as_of  --->  Dual-seed PPR (embeddings + synonyms) -> find_path()
                        |                                             |
                        v                                             v
               EvidenceGraph SVG + PathSteps                 Cited 10-K Answer (Gemini)
```

### Corpus ingestion & chronological supersede

[`kaya/ingest.py`](kaya/ingest.py) sorts `FinReflectKG-MultiHopQA` chunks chronologically by fiscal year (`2022 -> 2023 -> 2024`) and inserts each passage into HydraDB via `SelfGraph.insert.text(..., chunking="markdown", contradiction="supersede", resolver="exact")` using the `10`-entity / `10`-relation financial schema (`FIN_SCHEMA`) defined in [`kaya/db.py`](kaya/db.py).

### Dual-seed PPR & path lifecycle

[`KayaGraphEngine.retrieve_evidence()`](kaya/graph_rag.py) runs dual-seed Personalized PageRank (`strategy="ppr"`) with semantic (`seeds="embeddings"`) and lexical (`seeds="synonyms"`) seeds on `/api/query`, queries `as_of` timestamps when historical fiscal years are detected, fills up to `6` source passages, and serializes `PathStep` chains. To avoid a `70.1 s` full-graph `AllVertexScan`, `check_answerable()` is omitted on default `/api/query` runs (`include_answerability=False`) and exposed via FastMCP (`check_answerable`, `trace_question`) or opt-in `include_answerability=True`.

### Fair Vector & Hybrid RAG comparison

[`VectorIndex`](kaya/vector_rag.py) indexes the same corpus chunks with `BAAI/bge-small-en-v1.5` (cosine FAISS/numpy vector search) plus metadata-filtered BM25 hybrid scoring (`search_vector` and `search_filtered_hybrid`).

### Read-only Cypher guard & FastMCP

[`kaya/guard.py`](kaya/guard.py) parses and rejects mutating Cypher statements (`CREATE`, `MERGE`, `DELETE`, `SET`, `DROP`, `REMOVE`, and semicolon multi-statements) before calling HydraDB. [`kaya/mcp_server.py`](kaya/mcp_server.py) exposes this safe read surface over stdio FastMCP.

## Web UI

| Route | Component | Capabilities |
| --- | --- | --- |
| `/` | [`LandingPage.tsx`](frontend/src/pages/LandingPage.tsx) | Sweeping 3D 10-K point cloud, interactive layer switches, `as_of` section cut, split-sweep slider, `make eval` ledger, 3 analyst workflow breakdowns, 5-step flow strip, quick launcher. |
| `/workbench` | [`WorkbenchPage.tsx`](frontend/src/pages/WorkbenchPage.tsx) | Diligence Brief + Compare vs Vector + **Temporal Audit (`as_of` diff)**, inline `[n]` citation pills jumping to Source `#n`, rendered Markdown financial tables, clickable nodes & edges ([`EvidenceGraph.tsx`](frontend/src/components/EvidenceGraph.tsx)), one-click **Export IC Memo**, Recent history. |
| `/benchmarks` | [`BenchmarksPage.tsx`](frontend/src/pages/BenchmarksPage.tsx) | Hop-Complete Recall@6 comparison bars, E2E accuracy/cost/latency table, verified multi-hop query pairs, dynamic error analysis, and HTTP/HydraDB load telemetry. |
| `/explorer` | [`ExplorerPage.tsx`](frontend/src/pages/ExplorerPage.tsx) | 4-tab view: **Issuer Portfolios** (with retired `is_current=false` alerts), paginated **Filing Browser**, live **PDF / Text Ingest**, and **Developer Cypher & MCP** console. |
| `/docs` | [`DocsPage.tsx`](frontend/src/pages/DocsPage.tsx) | Tabbed Architecture, Benchmark Results, Engineering Decisions, Go-To-Market, HydraDB Field Notes, and API/MCP reference. |
| `/pitch` | [`PitchPage.tsx`](frontend/src/pages/PitchPage.tsx) | 9-slide keyboard & click deck in dark Vantage style covering problem, architecture flow, benchmark gains, and live CTAs. |

## HTTP API

Implemented in [`kaya/api.py`](kaya/api.py):

| Method | Path | Role |
| --- | --- | --- |
| `GET` | `/api/health` | Cached HydraDB readiness + `kaya_v2` node/relation counts (`10–17 ms`). |
| `GET` | `/api/portfolio` | Covered S&P 100 tickers, filing years, and `is_current = false` retired disclosure alerts. |
| `GET` | `/api/examples` | Curated multi-hop questions from `FinReflectKG-MultiHopQA` with gold sources. |
| `POST` | `/api/query` | Executes `compare`, `kaya`, or `vector` arm (`question`, optional `as_of`, `mode`). |
| `POST` | `/api/temporal-diff` | Compares historical `as_of` vs current HydraDB snapshots and lists invalidated (`is_current = false`) edges. |
| `POST` | `/api/ingest` | Ingests raw filing text (`ticker`, `fiscal_year`, `title`, `text`) live into HydraDB (`contradiction="supersede"`) + `VectorIndex`. |
| `POST` | `/api/ingest-file` | Multipart `.pdf` (`pypdf`), `.txt`, or `.md` live filing upload (`file`, `ticker`, `fiscal_year`) into HydraDB + `VectorIndex`. |
| `GET` | `/api/benchmarks` | Serves `eval/results/benchmark.json`, `baselines.json`, and `load.json`. |
| `GET` | `/api/corpus` | Searches and paginates indexed/test 10-K chunks (`q`, `ticker`, `year`, `offset`, `limit`) plus `FIN_SCHEMA`. |
| `POST` | `/api/cypher` | Guarded read-only OpenCypher query (`kaya/guard.py` blocks writes with HTTP 400). |
| `GET` | `/api/docs` | FastAPI OpenAPI Swagger UI (relocated from `/docs` so React `DocsPage` works cleanly). |

## Configuration

See [`.env.example`](.env.example):

| Variable | Default / Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Primary Gemini API key for extraction, synthesis, and judging. |
| `GEMINI_API_KEY_1` | Optional secondary Gemini key used automatically on rate limits. |
| `HYDRADB_TOKEN` | HydraDB bearer/auth token (`local-development-token-32-bytes` locally). |
| `HYDRADB_BOLT_URI` / `HYDRADB_HTTP_URL` / `HYDRADB_ADMIN_URL` | HydraDB `0.5.0` endpoints (`:7687`, `:8443`, `:9090`). |
| `KAYA_NAMESPACE` | Active graph namespace (`kaya_v2`). |
| `KAYA_LLM_MODEL` / `KAYA_EMBED_MODEL` | `gemini-3.5-flash-lite` and `BAAI/bge-small-en-v1.5`. |

## Example benchmark win

From [`eval/results/benchmark.json`](eval/results/benchmark.json) (`Q#3`, `3-hop`, `inter_document_cross_company`):

> *"Based on the segment disclosures and term definitions in their 2024 10-K filings, how do Intel and NVIDIA differ in the treatment of stock-based compensation expenses within their 'All Other' categories, and what does this reveal about their corporate expense allocation practices?"*

- **Gold citations:** `INTC_10k_2024.pdf#page_102#chunk_2`, `INTC_10k_2024.pdf#page_71#chunk_1`, `NVDA_10k_2024.pdf#page_78#chunk_1`.
- **Vector RAG retrieved:** `NVDA_10k_2024#78`, `INTC_10k_2024#71`, `INTC_10k_2024#70`, mixed with `CAT_10k_2024#121`, `INTC_10k_2024#72`, and `INTC_10k_2024#58` (missing `page_102#chunk_2`).
- **Kaya Graph:** Traces Intel and NVIDIA segment entities cleanly to include all three gold hops (`INTC#page_102`, `INTC#page_71`, `NVDA#page_78`).

## Docker setup

[`docker-compose.yml`](docker-compose.yml) runs `hydradb` (`kaya-hydradb:0.5.0`) on localhost ports `7687` (Bolt), `8443` (HTTP query API), and `9090` (admin readiness) with persistent volume `hydradb_data`.

## Repository layout

```text
kaya/               Config, HydraDB/SelfGraph client, ingest, dual-seed PPR, Vector RAG, guard, MCP, FastAPI
eval/               Baselines, end-to-end eval script, report generator, committed benchmark.json
frontend/src/pages/ Overview, Workbench, Benchmarks, Explorer, Docs, and 9-slide Pitch deck
frontend/src/       Vantage tokens/CSS, animated 3D point clouds, flowing EvidenceGraph SVG
tests/              Unit, HTTP API, Cypher mutation guard, and live HydraDB integration tests
docs/               Results, architecture, decision log, field notes, GTM, API reference, screenshots
```
