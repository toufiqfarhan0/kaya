# Kaya Load & Latency Check

Measured by `eval/load_test.py` (2026-12-14T08:38:12.869803+00:00) against `http://127.0.0.1:8000` (local-docker-hydradb, concurrency=4, 8 req/endpoint).

| Endpoint | Concurrency | Requests | Errors | Req/s | p50 | p95 | p99 |
|---|---:|---:|---:|---:|---:|---:|---:|
| `GET /api/health` | 4 | 8 | 0 | 217.62 | 11.3 ms | 27.4 ms | 28.2 ms |
| `POST /api/cypher (retired edges)` | 4 | 8 | 0 | 7.26 | 520.3 ms | 606.0 ms | 628.0 ms |
| `POST /api/temporal-diff (dual snapshot, no LLM)` | 1 | 2 | 0 | 0.02 | 59061.1 ms | 65164.7 ms | 65707.2 ms |

## Key takeaways

- Read-only Cypher scans over `kaya_v2` in HydraDB 0.5.0 complete cleanly with zero errors.
- Dual-snapshot temporal diffs (`as_of=2022-12-31` vs current + `is_current=false` audit) isolate the graph cost without LLM jitter.
- Re-run via `make load` or `uv run python -m eval.load_test --host <url>`.
