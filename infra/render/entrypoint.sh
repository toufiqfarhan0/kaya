#!/bin/bash
# Runs HydraDB 0.5.0 (loopback) and FastAPI (public $PORT) in a single Render container.
set -euo pipefail

mkdir -p /data/store /data/cache /run/hydradb
chown -R 10001:10001 /data /run/hydradb
drop=(setpriv --reuid=10001 --regid=10001 --clear-groups)

export HYDRADB_TOKEN="${HYDRADB_TOKEN:-local-development-token-32-bytes}"
if [ "${#HYDRADB_TOKEN}" -lt 32 ]; then
  export HYDRADB_TOKEN="${HYDRADB_TOKEN}-pad-0123456789abcdef0123456789abcdef"
  export HYDRADB_TOKEN="${HYDRADB_TOKEN:0:40}"
fi
export HYDRADB_BOLT_URI="${HYDRADB_BOLT_URI:-bolt://127.0.0.1:7687}"
export HYDRADB_HTTP_URL="${HYDRADB_HTTP_URL:-http://127.0.0.1:8443}"
export HYDRADB_ADMIN_URL="${HYDRADB_ADMIN_URL:-http://127.0.0.1:9090}"

# Bind $PORT immediately on Render's 0.1 CPU so port checks succeed while HydraDB opens /data/store.
"${drop[@]}" /app/.venv/bin/python -c '
import http.server, json, os
body = json.dumps({"status": "warming", "hydradb_ready": False}).encode()
class H(http.server.BaseHTTPRequestHandler):
    def _r(self):
        ok = self.path in ("/api/health", "/health")
        self.send_response(200 if ok else 503)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        if not ok:
            self.send_header("Retry-After", "20")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)
    do_GET = do_POST = do_HEAD = _r
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "10000"))), H).serve_forever()
' &
warm=$!

"${drop[@]}" /usr/local/bin/hydradb-entrypoint &
db=$!

ready=0
for _ in $(seq 1 300); do
  if ! kill -0 "$db" 2>/dev/null; then
    echo "HydraDB exited prematurely during startup" >&2
    kill "$warm" 2>/dev/null || true
    exit 1
  fi
  if timeout 15 "${drop[@]}" /usr/local/bin/hydradb-healthcheck >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 2
done

if [ "$ready" != 1 ]; then
  echo "HydraDB did not become healthy in time" >&2
  kill "$warm" "$db" 2>/dev/null || true
  exit 1
fi

kill "$warm" 2>/dev/null || true
wait "$warm" 2>/dev/null || true

cd /app
echo "HydraDB ready; starting Kaya FastAPI on :${PORT:-10000}"
"${drop[@]}" /app/.venv/bin/uvicorn kaya.api:app --host 0.0.0.0 --port "${PORT:-10000}" --proxy-headers --workers 1 &
app=$!

trap 'kill "$db" "$app" 2>/dev/null || true' TERM INT
wait -n "$db" "$app" || true
kill "$db" "$app" 2>/dev/null || true
wait || true
exit 1
