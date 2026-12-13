# Kaya Benchmark Results

Generated `2026-12-13T14:35:48.932936+00:00` on **FinReflectKG-MultiHopQA (domyn/FinMultiHopQA test)**.
- LLM: `gemini-3.5-flash-lite` | Embeddings: `BAAI/bge-small-en-v1.5` | Top-K: `6`
- Corpus chunks ingested into HydraDB: **126 / 826**

## Retrieval: Hop-Complete Recall@6 (Deterministic)

| System | N | Hop-Complete Recall@6 | Mean Hop Recall | 2-Hop | 3-Hop | Cross-Company | Cross-Year (Same Co) | p50 Latency |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Plain Vector RAG (`bge-small`) | 71 | 40.8% | 72.5% | 75.0% | 38.8% | 22.7% | 33.3% | 21.1 ms |
| Metadata-Filtered Hybrid RAG | 71 | 46.5% | 77.2% | 75.0% | 44.8% | 27.3% | 37.5% | 16.3 ms |
| **Kaya (SelfGraph + HydraDB)** | 71 | 62.0% | 83.6% | 100.0% | 59.7% | 45.5% | 83.3% | 13457.2 ms |

## End-to-End Answer Accuracy, Cost & Latency (Same LLM)

| System | N | Accuracy | 95% CI | Mean Score (w/ Partial) | Cost / Question | p50 Latency | p95 Latency |
|---|---:|---:|---|---:|---:|---:|---:|
| Plain Vector RAG | 15 | 40.0% | [13.3%, 66.7%] | 50.0% | \$0.00044 | 2149 ms | 3053 ms |
| Metadata-Filtered Hybrid RAG | 15 | 46.7% | [20.0%, 73.3%] | 60.0% | \$0.00046 | 2463 ms | 3173 ms |
| **Kaya (SelfGraph + HydraDB)** | 15 | 60.0% | [33.3%, 86.7%] | 73.3% | \$0.00052 | 14430 ms | 19047 ms |
