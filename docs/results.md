# Kaya Benchmark Results

Generated `2026-12-14T08:34:59.010653+00:00` on **FinReflectKG-MultiHopQA (domyn/FinMultiHopQA test)**.
- Evaluation scope: `cohort` (15 S&P 100 companies across 5 GICS sectors: BLK, CAT, CMCSA, COF, DUK, GE, GS, INTC, JPM, MET, NEE, NVDA, RTX, TXN, XOM)
- LLM: `gemini-3.5-flash-lite` | Embeddings: `BAAI/bge-small-en-v1.5` | Top-K: `6`
- Corpus chunks ingested into HydraDB: **351 / 826**

## Retrieval: Hop-Complete Recall@6 (Deterministic)

| System | N | Hop-Complete Recall@6 | Mean Hop Recall | 2-Hop | 3-Hop | Cross-Company | Cross-Year (Same Co) | p50 Latency |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Plain Vector RAG (`bge-small`) | 208 | 16.8% | 47.4% | 20.6% | 13.2% | 17.6% | 14.6% | 25.1 ms |
| Metadata-Filtered Hybrid RAG | 208 | 26.4% | 59.4% | 34.3% | 18.9% | 17.6% | 20.4% | 19.4 ms |
| **Kaya (SelfGraph + HydraDB)** | 208 | 35.1% | 67.4% | 44.1% | 26.4% | 29.4% | 37.9% | 8769.4 ms |

## End-to-End Answer Accuracy, Cost & Latency (Same LLM)

| System | N | Accuracy | 95% CI | Mean Score (w/ Partial) | Cost / Question | p50 Latency | p95 Latency |
|---|---:|---:|---|---:|---:|---:|---:|
| Plain Vector RAG | 45 | 24.4% | [13.3%, 37.8%] | 30.0% | \$0.00038 | 1752 ms | 2649 ms |
| Metadata-Filtered Hybrid RAG | 45 | 24.4% | [13.3%, 37.8%] | 32.2% | \$0.00039 | 1720 ms | 3113 ms |
| **Kaya (SelfGraph + HydraDB)** | 45 | 26.7% | [15.6%, 40.0%] | 37.8% | \$0.00040 | 12195 ms | 24675 ms |
