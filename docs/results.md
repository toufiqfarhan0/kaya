# Kaya Benchmark Results

Generated `2026-12-13T19:32:50.451180+00:00` on **FinReflectKG-MultiHopQA (domyn/FinMultiHopQA test)**.
- Evaluation scope: `cohort` (15 S&P 100 companies across 5 GICS sectors: BLK, CAT, CMCSA, COF, DUK, GE, GS, INTC, JPM, MET, NEE, NVDA, RTX, TXN, XOM)
- LLM: `gemini-3.5-flash-lite` | Embeddings: `BAAI/bge-small-en-v1.5` | Top-K: `6`
- Corpus chunks ingested into HydraDB: **351 / 826**

## Retrieval: Hop-Complete Recall@6 (Deterministic)

| System | N | Hop-Complete Recall@6 | Mean Hop Recall | 2-Hop | 3-Hop | Cross-Company | Cross-Year (Same Co) | p50 Latency |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Plain Vector RAG (`bge-small`) | 208 | 16.8% | 47.4% | 20.6% | 13.2% | 17.6% | 14.6% | 22.3 ms |
| Metadata-Filtered Hybrid RAG | 208 | 26.4% | 59.4% | 34.3% | 18.9% | 17.6% | 20.4% | 17.6 ms |
| **Kaya (SelfGraph + HydraDB)** | 208 | 35.1% | 66.2% | 42.2% | 28.3% | 17.6% | 42.7% | 8711.8 ms |

## End-to-End Answer Accuracy, Cost & Latency (Same LLM)

| System | N | Accuracy | 95% CI | Mean Score (w/ Partial) | Cost / Question | p50 Latency | p95 Latency |
|---|---:|---:|---|---:|---:|---:|---:|
| Plain Vector RAG | 15 | 26.7% | [6.7%, 53.3%] | 30.0% | \$0.00039 | 2026 ms | 8242 ms |
| Metadata-Filtered Hybrid RAG | 15 | 20.0% | [0.0%, 40.0%] | 30.0% | \$0.00040 | 2054 ms | 4378 ms |
| **Kaya (SelfGraph + HydraDB)** | 15 | 33.3% | [13.3%, 53.3%] | 33.3% | \$0.00043 | 22322 ms | 32668 ms |
