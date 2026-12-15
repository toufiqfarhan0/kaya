# Deploying Kaya (Railway Full-Accuracy & Render Free Tier)

## Primary deployment: Railway (full local accuracy)

Kaya deploys to Railway (`1 GB+` RAM, `2 vCPU`) with zero `512 MiB` downgrades (`KAYA_LOW_MEMORY=0`) using [railway.toml](../railway.toml), [infra/railway/Dockerfile](../infra/railway/Dockerfile), and [infra/railway/entrypoint.sh](../infra/railway/entrypoint.sh).

### Why this matches local execution
- Full retrieval and synthesis (`KAYA_LOW_MEMORY=0`): Runs dual-seed `embeddings` + `synonyms` Personalized PageRank, lexical and cross-company peer arms, historical `as_of` snapshots, `SourceVersion` sub-chunk refresh (`refresh_sources()`), `tiktoken` (`o200k_base`) token parity, and parallel arm execution, identical to local Docker + `uvicorn`.
- Higher HydraDB buffer caps: Unlike Render's `512 MiB` limits (`8 MiB` cursor / `16 MiB` data cache / `32 MiB` SlateDB cache), [infra/railway/Dockerfile](../infra/railway/Dockerfile) configures `GRAPH_MAX_CURSOR_BUFFER_BYTES=33554432` (`32 MiB`), `GRAPH_DATA_CACHE_BYTES=67108864` (`64 MiB`), `GRAPH_SLATE_DB_CACHE_BYTES=67108864` (`64 MiB`), `GRAPH_MAX_GRAPHBLAS_BYTES=16777216` (`16 MiB`), `GRAPH_MAX_GDS_PROJECTED_GRAPH_BYTES=33554432` (`32 MiB`), `GRAPH_MAX_CONCURRENT_HYDRATIONS=2`, and `GRAPH_MAX_QUERY_RUNTIME_MS=120000`.
- Pre-warmed image: Bakes the `kaya_v2` store snapshot (`316 / 316` cohort chunks + `35` prior chunks = `351` indexed sources), `FastEmbed` BGE weights, `tiktoken` `o200k_base`, `826`-chunk `embeddings_826.npy`, and compiled React SPA (`frontend/dist`).

### Deploy to Railway in 3 steps
1. Open [Railway](https://railway.app), choose **New Project** -> **Deploy from GitHub Repo**, and select `toufiqfarhan0/kaya`. Railway detects [railway.toml](../railway.toml) (`builder = "DOCKERFILE"`, `dockerfilePath = "infra/railway/Dockerfile"`, `healthcheckPath = "/api/health"`, `sleepApplication = false`) automatically.
2. Under **Variables**, add `GEMINI_API_KEY` (required) and `GEMINI_API_KEY_1` (optional backup key for automatic quota rotation).
3. Open **Settings** -> **Networking** -> **Generate Domain** to get your live `https://<service>.up.railway.app` URL.

---

## Backup deployment: Render Free Tier (`512 MiB`, `0.1 vCPU`)

If no Railway credit is available, Kaya also builds for Render's Free Tier (`512 MiB` zero-swap RAM, `0.1 vCPU`, no persistent disk) via [infra/render/Dockerfile](../infra/render/Dockerfile) and [render.yaml](../render.yaml):
- Enables `KAYA_LOW_MEMORY=1` (`_LowMemORTEmbedder`, `synonyms`-only single walk, sequential query execution, smaller HydraDB caches) so the single container fits under `512 MiB` RAM.
- Uses [.github/workflows/keepalive.yml](../.github/workflows/keepalive.yml) to ping `$LIVE_URL/api/health` every 5 minutes against cold-sleep.
- In Render Dashboard, open **New +** -> **Blueprint**, connect `toufiqfarhan0/kaya`, set `GEMINI_API_KEY` (plus optional `GEMINI_API_KEY_1`), and deploy.
