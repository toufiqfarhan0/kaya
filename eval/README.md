# Kaya Evaluation Harness

Reproducible retrieval and end-to-end QA benchmark comparing **Plain Vector RAG**, **Metadata-Filtered Hybrid RAG**, and **Kaya (SelfGraph + HydraDB 0.5.0)** on SEC Form 10-K filings.

## Dataset & Pre-Committed Cohort

- **Benchmark**: `FinReflectKG-MultiHopQA` (`finreflectkg/finreflectkg-multihopqa` curated `555`-question evaluation-only release aligned with `domyn/FinMultiHopQA` official `test` split, cached at `data/raw/finreflectkg_multihopqa.json` via `kaya/data.py`; no train split and zero Q&A fine-tuning).
- **Full test split**: `555` multi-hop questions across `826` unique Form 10-K chunks (`157` filings, `FY2022–FY2024`), each labeled with deterministic gold `[Filing, Page, Chunk]` source IDs.
- **Default evaluation slice (`--scope cohort`)**: Pre-committed `15`-company / `5`-sector S&P 100 cohort (`COHORT_TICKERS` in `kaya/data.py`) totaling **`316` chunks** and **`208` complete multi-hop test questions** (every gold hop belongs to the 15 tickers):
  - **Financials**: `JPM`, `GS`, `BLK`, `MET`, `COF`
  - **Semiconductors**: `INTC`, `NVDA`, `TXN`
  - **Energy & Utilities**: `DUK`, `NEE`, `XOM`
  - **Industrials & Defense**: `CAT`, `GE`, `RTX`
  - **Media & Telecom**: `CMCSA`

## Fairness & Parity Controls

All three arms run in [`run_eval.py`](run_eval.py) over the identical `eval_chunks` and `eval_questions` slice with `top_k = 6`:

1. **Identical embeddings**: `BAAI/bge-small-en-v1.5` via FastEmbed (`LocalBGEEmbedder` in `kaya/db.py`, `VectorIndex` in `kaya/vector_rag.py`).
2. **4,000-token context parity**: `VectorIndex.format_context(..., budget_tokens=4000)` caps both Vector RAG and Filtered Hybrid RAG contexts at `4,000` `o200k_base` tokens; Kaya graph context is capped at the same `4,000` `o200k_base` token budget.
3. **Same LLM & grader**: `KayaLLM` (`gemini-3.5-flash-lite` default, configured via `KAYA_LLM_MODEL`) generates candidate answers and grades verdicts (`correct` = `1.0`, `partial` = `0.5`, `wrong` = `0.0`) on a deterministic stratified slice (`stratified_indices` with seed `42` across `document_relationship` and `hop_count`).
4. **Zero test-label leakage**: `kaya/ingest.py` ingests chunks strictly in chronological order (`FY2022 -> FY2023 -> FY2024`) with `contradiction="supersede"` and `resolver="exact"`, without reading test questions or gold answers.

## Systems Evaluated

- **`vector_rag`**: Cosine similarity over normalized `BAAI/bge-small-en-v1.5` chunk embeddings (`VectorIndex.search_vector`).
- **`filtered_hybrid_rag`**: Reciprocal Rank Fusion (`k=60`) combining dense top-40 and BM25 top-40 plus metadata boosts (`+0.012` ticker match, `+0.008` fiscal-year match) (`VectorIndex.search_filtered_hybrid`).
- **`kaya_graph`**: Dual-seed Personalized PageRank (`seeds="embeddings"` + `seeds="synonyms"`, `rerank="lexical"`, `skip_hubs=True`, `depth=3`, `include_answerability=False`), `SourceVersion` sub-chunk mapping (`sv_to_sid`), cross-company peer arm + RRF rerank within HydraDB candidates, plus synonym-seeded `as_of` queries when historical years appear in the question (`KayaGraphEngine.retrieve_evidence`).

## Metrics & Outputs

- **Retrieval (deterministic, zero LLM cost)**: `hop_complete_recall` (all gold `[Filing, Page, Chunk]` IDs in top-`k`), `mean_hop_recall`, breakdowns `by_relationship` (`intra_document`, `inter_document_same_company`, `inter_document_cross_company`) and `by_hop_count` (`2`, `3`), and `p50_retrieval_ms` / `p95_retrieval_ms`.
- **End-to-End QA (stratified `--llm-n` sample)**: `accuracy`, `mean_score` (counting `partial` as `0.5`), 2,000-sample bootstrap 95% CI (`seed=42`), `mean_cost_usd`, `p50_total_ms`, and `p95_total_ms`.
- **Generated files**:
  - `eval/results/benchmark.json` — full retrieval, E2E summary, showcase pairs, and per-question `llm_records`.
  - `eval/results/baselines.json` — retrieval-only baseline run (`run_baselines.py`).
  - `docs/results.md` — Markdown tables rendered from `eval/results/benchmark.json` by `report.py`.

## Commands

Start HydraDB `0.5.0` and ensure dependencies and `.env` (`GEMINI_API_KEY`) are configured:

```bash
docker compose up -d --wait hydradb
uv sync
```

Run the full cohort evaluation and regenerate `docs/results.md`:

```bash
make eval
```

Equivalent direct commands:

```bash
uv run python -m eval.run_eval
uv run python -m eval.report
```

Useful flags for [`run_eval.py`](run_eval.py) and [`run_baselines.py`](run_baselines.py):

```bash
# Evaluate a larger stratified E2E LLM sample (default: 45)
uv run python -m eval.run_eval --llm-n 45

# Deterministic retrieval only across the 208 cohort questions (zero LLM calls)
uv run python -m eval.run_eval --scope cohort --llm-n 0

# Deterministic retrieval across all 555 test questions / 826 chunks
uv run python -m eval.run_eval --scope all --llm-n 0

# Run Vector RAG and Filtered Hybrid RAG baselines across all 555 questions
uv run python -m eval.run_baselines

# Measure HTTP & HydraDB throughput + p50/p95/p99 latency against a running server
make load
```
