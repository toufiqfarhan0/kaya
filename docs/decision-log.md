# Engineering decision log

1. Benchmark choice: selected `FinReflectKG-MultiHopQA` (`domyn/FinMultiHopQA` official split, `555` multi-hop questions across `157` S&P 100 Form 10-K filings). Every answer is grounded in exact `[Filing, Page, Chunk]` source IDs so retrieval can be measured deterministically without LLM judges.
2. Dropped `resolver="fuzzy"` in `kaya_v2`: generic 10-K phrases such as "the Company" or "Corporation" caused fuzzy matching to collapse unrelated S&P 100 firms into one mega-hub (`org:aig`) in our initial namespace. Switched to a clean `kaya_v2` namespace with `resolver="exact"`, strict alias exclusions, and `LocalBGEEmbedder` (`BAAI/bge-small-en-v1.5`).
3. Added dual-seed PPR traversal: semantic BGE seeding captured paraphrases but occasionally missed exact tickers (`GS`, `JPM`, `CMCSA`, `MET`). Pairing `seeds="embeddings"` with `seeds="synonyms"` and raising retrieve `budget_tokens` from `3000` to `5500` eliminated slot starvation while keeping LLM synthesis capped at six sources.
4. Fixed `PathStep` extraction: SelfGraph `PathStep` stores endpoints on `step.relation.from_entity` and `step.relation.to_entity`, not directly on `step`.
5. Replaced thinking-budget truncation: configured `thinking_budget=0` for toggle-capable Gemini models and a `2048`-token cap for Gemma models so long comparative answers finish cleanly without cut-off markdown.
