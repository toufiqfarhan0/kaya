# Kaya

Vector RAG finds the passage that looks right. It cannot tell you how two Form 10-K filings connect, or which credit commitment expired two years later. In multi-hop financial diligence, analysts spend hours reconciling parent-subsidiary stakes, cross-company accounting footnotes, and superseded debt terms across separate filings.

That is why we built **Kaya**: ask a multi-hop 10-K question with an optional `as_of` date — get a cited answer backed by its **HydraDB `0.5.0` path**, **SelfGraph** entity graph, `[Filing, Page, Chunk]` excerpts, and a head-to-head comparison against Vector RAG on the exact same text and Gemini LLM.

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

- **Credit and covenant risk analysts (buy-side & commercial banking)** — cross-check Item 7 liquidity notes and debt footnotes across multi-year 10-K filings to verify whether bridge loans or guarantees expired or amended.
- **M&A and corporate development diligence teams** — trace indirect ownership stakes, joint ventures, and peer accounting policy allocations across separate issuers where flat vector search hits boilerplate collisions.
- **Equity research teams building MCP copilots** — plug read-only guarded OpenCypher and path-tracing tools (`kaya/mcp_server.py`) into internal analyst agents without risking graph writes or uncited hallucinations.
- **Evaluators verifying graph vs vector gains** — inspect deterministic Hop-Complete Recall@6, E2E graded accuracy, cost per question, and p50/p95 latencies from raw public filings via one reproducible command (`make eval`).

## Prove It hackathon fit

| Hackathon rule | How Kaya meets it | Where |
| --- | --- | --- |
| **One rule (HydraDB + SelfGraph)** | Runs HydraDB `0.5.0` over Bolt/HTTP with SelfGraph `insert.text(..., contradiction="supersede", resolver="exact")` extracting `4,368` entities and `3,422` relations across `351` indexed 10-K sources (`316 / 316` cohort chunks). | [`kaya/db.py`](kaya/db.py), [`kaya/ingest.py`](kaya/ingest.py) |
| **Industry + source proof** | Finance (S&P 100 Form 10-K filings). Every Workbench response prints shortest path steps, SVG subgraph, and `[Filing, Page, Chunk]` cards. | [`kaya/graph_rag.py`](kaya/graph_rag.py), [`WorkbenchPage.tsx`](frontend/src/pages/WorkbenchPage.tsx) |
| **Public benchmark & fair LLM comparison** | `FinReflectKG-MultiHopQA` (`domyn/FinMultiHopQA` test split, `15`-company / `5`-sector cohort: `316` chunks, `208` complete multi-hop test questions). Same `BAAI/bge-small-en-v1.5` embedder, `top_k=6`, `4,000`-token parity, and `gemini-3.5-flash-lite` across all arms. | [`eval/README.md`](eval/README.md), [`docs/results.md`](docs/results.md) |
| **Go-to-market** | Credit, M&A, and MCP buyer workflows targeting workflows currently served by \$1,000–\$3,000/seat research terminals. | [`docs/gtm.md`](docs/gtm.md), `/` workflows |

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
| **FastMCP (`kaya.mcp_server`)** | Stdio MCP server exposing `health`, `schema`, `check_answerable`, `trace_question`, and read-only guarded `cypher`. |

## Prerequisites

- Docker Desktop (running `kaya-hydradb:0.5.0` via [docker-compose.yml](docker-compose.yml))
- Python 3.11+ and `uv` (`0.6.6+`)
- Node.js 20+ (only if rebuilding `frontend/dist`)
- SelfGraph editable install (`C:\Users\toufi\Desktop\selfgraph` or upstream `github.com/hydra-db/selfgraph`)
- Gemini API key(s) in `.env` (`GEMINI_API_KEY`, plus optional `GEMINI_API_KEY_1`)

## Quick start

Copy `.env.example` to `.env` and set `GEMINI_API_KEY`.

```bash
# 1. Start HydraDB 0.5.0
docker compose up -d --wait hydradb

# 2. Download public FinReflectKG-MultiHopQA filings (if data/raw is absent)
uv run python -m kaya.data download

# 3. Ingest chronological FY2022 -> FY2024 10-K chunks into HydraDB (resumable)
uv run python -m kaya.ingest

# 4. Run benchmarks and generate docs/results.md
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

Verified numbers from [`docs/results.md`](docs/results.md) and [`eval/results/benchmark.json`](eval/results/benchmark.json) across the pre-committed **15-company / 5-sector cohort** (`316` chunks, `208` complete multi-hop test questions, identical `4,000`-token budget and `gemini-3.5-flash-lite`):

| Metric | Kaya (SelfGraph + HydraDB) | Plain Vector RAG | Filtered Hybrid RAG |
| --- | ---: | ---: | ---: |
| **Hop-Complete Recall@6 (`N=208`)** | **35.1%** (`66.2%` mean hop) | 16.8% (`47.4%`) | 26.4% (`59.4%`) |
| **Cross-Year Same-Company Recall@6 (`N=103`)** | **42.7%** | 14.6% | 20.4% |
| **3-Hop Multi-Filing Recall@6** | **28.3%** | 13.2% | 18.9% |
| **Cross-Company Recall@6 (`N=17`)** | 17.6% | 17.6% | 17.6% |
| **End-to-End Accuracy (`N=15`)** | **33.3%** (`[13.3%, 53.3%]` CI) | 26.7% (`[6.7%, 53.3%]`) | 20.0% (`[0.0%, 40.0%]`) |
| **LLM Cost / Question** | \$0.00043 | \$0.00039 | \$0.00040 |
| **p50 Retrieval / Total Latency** | 8.7 s / 22.3 s | 0.02 s / 2.03 s | 0.02 s / 2.05 s |

### The failures Kaya caught and fixed

1. **Boilerplate hub collapse (`resolver="fuzzy"`):** Under fuzzy matching, phrases such as `"the Company"` and `"Corporation"` merged unrelated banks and semiconductor issuers into single mega-hubs (`org:aig`). Switching to namespace `kaya_v2` with `resolver="exact"`, alias blocklists, and `BAAI/bge-small-en-v1.5` node vectors restored separate per-company subgraphs.
2. **Short ticker starvation in embedding-only PPR:** Queries referencing exact tickers (`INTC`, `NVDA`, `GS`, `JPM`) dropped recall when seeded only via dense vectors. Pairing `seeds="embeddings"` with `seeds="synonyms"` and `budget_tokens=5500` in [`kaya/graph_rag.py`](kaya/graph_rag.py) preserved both paraphrases and exact symbols.
3. **`PathStep` attribute mismatch & prompt truncation:** SelfGraph stores path endpoints on `step.relation.from_entity` and `step.relation.to_entity`, not directly on `step`. Ordering raw `VERIFIED 10-K SOURCES:` before compact 10-line `HYDRADB GRAPH PATHS:` kept numerical footnotes intact under LLM output limits.

### How this meets the bar

- **Fair same-text, same-LLM test:** [`eval/run_eval.py`](eval/run_eval.py) evaluates Plain Vector RAG, Metadata-Filtered Hybrid RAG (`bge-small + BM25 + ticker/year filters`), and Kaya over the exact same ingested chunk set (`eval_chunks`) with the same Gemini synthesis and grader calls.
- **Deterministic retrieval scoring:** Gold answers carry exact `[Filing, Page, Chunk]` source IDs so Hop-Complete Recall@6 requires zero LLM judges.
- **Tests:** Run unit and live HydraDB integration suites via:

```bash
uv run ruff check kaya eval tests
uv run python -m pytest tests -m "not integration" -v
uv run python -m pytest tests -m integration -v
```

### Honesty: limitations

- **Pre-committed 15-company / 5-sector cohort (`316 / 826` chunks, `208` complete test questions):** To prevent question peeking while fitting free-tier extraction limits, we committed 15 diverse S&P 100 issuers (`BLK, CAT, CMCSA, COF, DUK, GE, GS, INTC, JPM, MET, NEE, NVDA, RTX, TXN, XOM`) chronologically (`316 / 316` ingested cleanly + 35 earlier non-cohort chunks = `351` total sources in `kaya_v2`) and scored all `208` test questions touching that cohort.
- **Latency tradeoff & narrow slices:** Dual-seed PPR traversal takes `8.7 s` p50 retrieval (`22.3 s` p50 E2E) versus `22.3 ms` flat FAISS, trading speed for **+28.1 pts Cross-Year (`42.7%` vs `14.6%`)** and **2.1x 3-Hop** gains. The small cross-company subset (`N=17`) tied at `17.6%`, and the `N=15` E2E sample carries wide bootstrap confidence intervals (`[13.3%, 53.3%]`).

## How it works

```text
SEC 10-K JSON  ->  kaya/ingest.py (FY2022 -> FY2024, contradiction="supersede", resolver="exact")
                        |
                        v
                   HydraDB 0.5.0 (kaya_v2: 4,368 entities, 3,422 relations, 351 sources)
                        |
   Query + as_of  --->  Dual-seed PPR (embeddings + synonyms) -> find_path()
                        |                                             |
                        v                                             v
               EvidenceGraph SVG + PathSteps                 Cited 10-K Answer (Gemini)
```

### Corpus ingestion & chronological supersede

[`kaya/ingest.py`](kaya/ingest.py) sorts `FinReflectKG-MultiHopQA` chunks chronologically by fiscal year (`2022 -> 2023 -> 2024`) and inserts each passage into HydraDB via `SelfGraph.insert.text(..., chunking="markdown", contradiction="supersede", resolver="exact")` using the `10`-entity / `10`-relation financial schema (`FIN_SCHEMA`) defined in [`kaya/db.py`](kaya/db.py).

### Dual-seed PPR & path lifecycle

[`KayaGraphEngine.retrieve_evidence()`](kaya/graph_rag.py) runs Personalized PageRank (`strategy="ppr"`) with both semantic (`seeds="embeddings"`) and lexical (`seeds="synonyms"`) seeds, queries `as_of` timestamps when historical fiscal years are detected, fills up to `6` source passages, and serializes `PathStep` chains while avoiding per-query full-table `check_answerable()` scans.

### Fair Vector & Hybrid RAG comparison

[`VectorIndex`](kaya/vector_rag.py) indexes the same corpus chunks with `BAAI/bge-small-en-v1.5` (cosine FAISS/numpy vector search) plus metadata-filtered BM25 hybrid scoring (`search_vector` and `search_filtered_hybrid`).

### Read-only Cypher guard & FastMCP

[`kaya/guard.py`](kaya/guard.py) parses and rejects mutating Cypher statements (`CREATE`, `MERGE`, `DELETE`, `SET`, `DROP`, `REMOVE`, and semicolon multi-statements) before calling HydraDB. [`kaya/mcp_server.py`](kaya/mcp_server.py) exposes this safe read surface over stdio FastMCP.

## Web UI

| Route | Component | Capabilities |
| --- | --- | --- |
| `/` | [`LandingPage.tsx`](frontend/src/pages/LandingPage.tsx) | Sweeping 3D 10-K point cloud, interactive layer switches, `as_of` section cut, split-sweep slider, `make eval` ledger, 3 analyst workflow breakdowns, 5-step flow strip, quick launcher. |
| `/workbench` | [`WorkbenchPage.tsx`](frontend/src/pages/WorkbenchPage.tsx) | Side-by-side Kaya vs Vector RAG on identical chunks/LLM, `as_of` toggles, animated flowing-edge SVG subgraph ([`EvidenceGraph.tsx`](frontend/src/components/EvidenceGraph.tsx)), cited `[Filing, Page, Chunk]` cards. |
| `/benchmarks` | [`BenchmarksPage.tsx`](frontend/src/pages/BenchmarksPage.tsx) | Hop-Complete Recall@6 comparison bars, E2E accuracy/cost/latency table, verified multi-hop showcase wins. |
| `/explorer` | [`ExplorerPage.tsx`](frontend/src/pages/ExplorerPage.tsx) | 10-entity/10-relation ontology tags, FastMCP config snippet, guarded OpenCypher console, ticker/year 10-K chunk filter. |
| `/docs` | [`DocsPage.tsx`](frontend/src/pages/DocsPage.tsx) | Tabbed Architecture, Benchmark Results, Engineering Decisions, Go-To-Market, HydraDB Field Notes, and API/MCP reference. |
| `/pitch` | [`PitchPage.tsx`](frontend/src/pages/PitchPage.tsx) | 9-slide keyboard & click deck in dark Vantage style covering problem, architecture flow, benchmark gains, and live CTAs. |

## HTTP API

Implemented in [`kaya/api.py`](kaya/api.py):

| Method | Path | Role |
| --- | --- | --- |
| `GET` | `/api/health` | Cached HydraDB readiness + `kaya_v2` node/relation counts (`10–17 ms`). |
| `GET` | `/api/examples` | Curated multi-hop questions from `FinReflectKG-MultiHopQA` with gold sources. |
| `POST` | `/api/query` | Executes `compare`, `kaya`, or `vector` arm (`question`, optional `as_of`, `mode`). |
| `GET` | `/api/benchmarks` | Serves `eval/results/benchmark.json` and `eval/results/baselines.json`. |
| `GET` | `/api/corpus` | Filters ingested/test 10-K chunks by ticker and fiscal year plus `FIN_SCHEMA`. |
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
