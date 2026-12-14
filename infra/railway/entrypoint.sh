#!/bin/bash
# Runs HydraDB 0.5.0 (loopback) and full-accuracy Kaya FastAPI ($PORT) together for Railway.
set -euo pipefail

mkdir -p /data/store /data/cache /run/hydradb
[ "$(stat -c '%u' /data/store)" = "10001" ] || chown -R 10001:10001 /data
chown -R 10001:10001 /run/hydradb /data/cache
drop=(setpriv --reuid=10001 --regid=10001 --clear-groups)

export HYDRADB_TOKEN="${HYDRADB_TOKEN:-local-development-token-32-bytes}"
if [ "${#HYDRADB_TOKEN}" -lt 32 ]; then
  export HYDRADB_TOKEN="${HYDRADB_TOKEN}-pad-0123456789abcdef0123456789abcdef"
  export HYDRADB_TOKEN="${HYDRADB_TOKEN:0:40}"
fi
export HYDRADB_BOLT_URI="${HYDRADB_BOLT_URI:-bolt://127.0.0.1:7687}"
export HYDRADB_HTTP_URL="${HYDRADB_HTTP_URL:-http://127.0.0.1:8443}"
export HYDRADB_ADMIN_URL="${HYDRADB_ADMIN_URL:-http://127.0.0.1:9090}"

"${drop[@]}" /usr/local/bin/hydradb-entrypoint &
db=$!

cd /app
echo "Starting Kaya FastAPI (full local accuracy, KAYA_LOW_MEMORY=${KAYA_LOW_MEMORY:-0}) on :${PORT:-8080}..."
"${drop[@]}" /app/.venv/bin/uvicorn kaya.api:app --host 0.0.0.0 --port "${PORT:-8080}" --proxy-headers --workers 1 &
app=$!

trap 'kill "$db" "$app" 2>/dev/null || true' TERM INT
wait -n "$db" "$app"
rc=$?
if ! kill -0 "$db" 2>/dev/null; then
  echo "HydraDB exited prematurely (code=$rc)" >&2
elif ! kill -0 "$app" 2>/dev/null; then
  echo "Kaya FastAPI exited prematurely (code=$rc)" >&2
fi
kill "$db" "$app" 2>/dev/null || true
wait || true
exit 1
