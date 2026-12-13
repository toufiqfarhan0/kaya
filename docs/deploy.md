# Deploying Kaya on Render Free Tier

Kaya deploys to Render's free web service tier (512 MB RAM, 0.1 CPU, no credit card, no persistent disk) using a single combined container defined in [infra/render/Dockerfile](../infra/render/Dockerfile) and [render.yaml](../render.yaml).

## Architecture on Render

1. **Single container on loopback**: HydraDB 0.5.0 (`graph-node`) binds exclusively to `127.0.0.1:7687/8443/9090`, while FastAPI (`uvicorn`) binds to `0.0.0.0:$PORT` serving both `/api/*` and the compiled React SPA (`frontend/dist`).
2. **Baked graph snapshot (`316 / 316` cohort chunks)**: Because Render Free Tier has no persistent disk and 0.1 CPU, the Docker build pulls the pre-ingested `kaya_v2` HydraDB `/data/store` snapshot from the public release tarball (`STORE_TARBALL_URL`), caches `BAAI/bge-small-en-v1.5` ONNX weights and `o200k_base` tiktoken encodings at build time, and shares a single `TextEmbedding` instance across HydraDB retrieval and Vector RAG so total resident RAM stays under 512 MB.
3. **Instant warmup probe responder**: [infra/render/entrypoint.sh](../infra/render/entrypoint.sh) immediately binds `$PORT` and returns HTTP `200` on `/api/health` (and `503 Retry-After: 20` on UI/API routes) while HydraDB opens `/data/store` on 0.1 CPU, then hands `$PORT` cleanly to `uvicorn`.
4. **Keep-alive**: [.github/workflows/keepalive.yml](../.github/workflows/keepalive.yml) pings `$LIVE_URL/api/health` every 5 minutes so Render doesn't spin the free instance down between judge tests.

## Quick Deploy Options

### Option A: One-Click Blueprint in Render Dashboard (No Paid Plan Needed)
1. Push the repository to GitHub (already at `https://github.com/toufiqfarhan0/kaya`).
2. In Render Dashboard -> **New +** -> **Blueprint** -> connect `toufiqfarhan0/kaya` (`render.yaml` is detected automatically).
3. Add `GEMINI_API_KEY` (and optionally `GEMINI_API_KEY_1` for automatic quota rotation) under environment variables and click **Deploy Blueprint**.

### Option B: CLI / API Deploy via GHCR Image
GitHub Actions ([.github/workflows/render-image.yml](../.github/workflows/render-image.yml)) builds and pushes `ghcr.io/toufiqfarhan0/kaya-render:latest` on every push to `main`.

```bash
export RENDER_API_KEY=...
export GEMINI_API_KEY=...
bash infra/render/deploy.sh setup
bash infra/render/deploy.sh status
```
