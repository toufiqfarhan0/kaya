# Combined Render container: HydraDB 0.5.0 (loopback) + built React frontend + FastAPI app.
# Designed for Render Free Tier (512 MiB zero-swap RAM, 0.1 CPU, no persistent disk).
ARG HYDRADB_IMAGE=ghcr.io/hydra-db/hydradb:0.5.0

FROM node:22-alpine AS frontend
WORKDIR /frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM ${HYDRADB_IMAGE}

USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-venv python3-dev git curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PYTHON=/usr/bin/python3 \
    PYTHONUNBUFFERED=1 \
    PATH="/app/.venv/bin:$PATH" \
    FASTEMBED_CACHE_PATH=/data/fastembed \
    TIKTOKEN_CACHE_DIR=/data/tiktoken

WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project

# Optional baked HydraDB store snapshot from GitHub Release before app source copy so layer stays cached
ARG STORE_TARBALL_URL=https://github.com/toufiqfarhan0/kaya/releases/download/v0.2.0-store/kaya-v2-cohort-316.tar.gz
RUN mkdir -p /data/store /data/cache /run/hydradb /data/fastembed /data/tiktoken /app/data/cache \
    && if [ -n "$STORE_TARBALL_URL" ]; then \
         echo "Fetching HydraDB store snapshot from $STORE_TARBALL_URL"; \
         curl -fsSL "$STORE_TARBALL_URL" | tar -xz -C / || echo "Snapshot not yet published; starting with empty store"; \
       fi

# Pre-warm FastEmbed model weights + dataset + verify 826-chunk VectorIndex cache
COPY kaya/ ./kaya/
COPY data/cache/embeddings_826.npy ./data/cache/embeddings_826.npy
RUN python -m kaya.data download \
    && python -c "from kaya.data import load_benchmark; from kaya.db import get_local_embedder; from kaya.vector_rag import VectorIndex; c, *_ = load_benchmark(); vi = VectorIndex(c); assert vi.embeddings.shape == (826, 384); get_local_embedder(vi.embed_model_name)._get_model(); print('Warm caches ready')"

COPY . .
COPY --from=frontend /frontend/dist /app/frontend/dist
RUN uv sync --locked --no-dev

COPY infra/hydradb/entrypoint.sh /usr/local/bin/hydradb-entrypoint
COPY infra/hydradb/healthcheck.sh /usr/local/bin/hydradb-healthcheck
COPY infra/render/entrypoint.sh /usr/local/bin/render-entrypoint
RUN sed -i 's/\r$//' /usr/local/bin/hydradb-entrypoint /usr/local/bin/hydradb-healthcheck /usr/local/bin/render-entrypoint \
    && chmod 0755 /usr/local/bin/hydradb-entrypoint /usr/local/bin/hydradb-healthcheck /usr/local/bin/render-entrypoint \
    && chown -R 10001:10001 /data/fastembed /data/tiktoken /data/cache /run/hydradb /app/data

# Runtime resource & cache caps for Render Free Tier (512 MiB zero-swap RAM)
ENV OMP_NUM_THREADS=1 \
    ORT_NUM_THREADS=1 \
    MALLOC_ARENA_MAX=2 \
    CLOUD_PROVIDER=local \
    LOCAL_PATH=/data/store \
    GRAPH_DATA_CACHE_DIR=/data/cache \
    GRAPH_NAMESPACE=default \
    GRAPH_ID=default \
    GRAPH_CELL_ID=cell-0 \
    GRAPH_CELLS=cell-0 \
    GRAPH_NODE_ID=node-0 \
    GRAPH_BOLT_ADDR=127.0.0.1:7687 \
    GRAPH_HTTP_ADDR=127.0.0.1:8443 \
    GRAPH_ADMIN_ADDR=127.0.0.1:9090 \
    GRAPH_BOLT_NODE_ADDRESSES=node-0=127.0.0.1:7687 \
    GRAPH_ADVERTISED_BOLT_ADDR=127.0.0.1:7687 \
    GRAPH_ALLOW_PLAINTEXT=true \
    GRAPH_USAGE_REPORT_ENABLED=false \
    GRAPH_WAL_FLUSH_INTERVAL_MS=1 \
    GRAPH_DATA_CACHE_BYTES=16777216 \
    GRAPH_SLATE_DB_CACHE_BYTES=33554432 \
    GRAPH_MAX_GRAPHBLAS_BYTES=8388608 \
    GRAPH_MAX_GDS_PROJECTED_GRAPH_BYTES=16777216 \
    GRAPH_L0_SST_SIZE_BYTES=8388608 \
    GRAPH_MAX_UNFLUSHED_BYTES=16777216 \
    GRAPH_MAX_CURSOR_BUFFER_BYTES=8388608 \
    GRAPH_MAX_CONCURRENT_HYDRATIONS=1 \
    GRAPH_MAX_QUERY_RUNTIME_MS=240000 \
    RUST_MIN_STACK=8388608 \
    HYDRADB_BOLT_URI=bolt://127.0.0.1:7687 \
    HYDRADB_HTTP_URL=http://127.0.0.1:8443 \
    HYDRADB_ADMIN_URL=http://127.0.0.1:9090 \
    KAYA_NAMESPACE=kaya_v2 \
    KAYA_LOW_MEMORY=1 \
    PORT=10000

EXPOSE 10000
HEALTHCHECK NONE
USER root
ENTRYPOINT ["/usr/local/bin/render-entrypoint"]
