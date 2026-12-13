#!/usr/bin/env bash
# Deploy or redeploy Kaya on Render Free Tier using the Render REST API.
# Requires RENDER_API_KEY in env (Render Dashboard -> Account Settings -> API Keys).
set -euo pipefail

: "${RENDER_API_KEY:?RENDER_API_KEY is not set}"
NAME="${RENDER_SERVICE_NAME:-kaya-graph}"
IMAGE="${RENDER_IMAGE:-ghcr.io/toufiqfarhan0/kaya-render:latest}"
API="https://api.render.com/v1"

call() {
  curl -fsS -H "Authorization: Bearer $RENDER_API_KEY" \
    -H "Accept: application/json" -H "Content-Type: application/json" "$@"
}

service_id() {
  call "$API/services?name=$NAME&limit=20" | python3 -c '
import json, sys
for row in json.load(sys.stdin):
    s = row.get("service", row)
    if s.get("name") == sys.argv[1]:
        print(s["id"])
        break' "$NAME"
}

setup() {
  id="$(service_id)"
  if [ -z "$id" ]; then
    owner="$(call "$API/owners?limit=20" | python3 -c 'import json,sys; d=json.load(sys.stdin)[0]; print(d.get("owner", d)["id"])')"
    body="$(OWNER="$owner" NAME="$NAME" IMAGE="$IMAGE" python3 -c '
import json, os, secrets
env = [{"key": "HYDRADB_TOKEN", "value": secrets.token_hex(24)}]
for k in ("GEMINI_API_KEY", "GEMINI_API_KEY_1", "GEMINI_API_KEY_2"):
    if os.environ.get(k):
        env.append({"key": k, "value": os.environ[k]})
print(json.dumps({
    "type": "web_service",
    "name": os.environ["NAME"],
    "ownerId": os.environ["OWNER"],
    "image": {"ownerId": os.environ["OWNER"], "imagePath": os.environ["IMAGE"]},
    "autoDeploy": "no",
    "serviceDetails": {
        "runtime": "image",
        "plan": "free",
        "region": "oregon",
        "healthCheckPath": "/api/health",
        "envVars": env,
    },
}))')"
    printf '%s' "$body" | call -X POST "$API/services" -d @- \
      | python3 -c 'import json,sys; d=json.load(sys.stdin); print("created", d.get("service", d)["id"])'
  else
    deploy
  fi
}

deploy() {
  id="$(service_id)"
  call -X POST "$API/services/$id/deploys" -d '{"clearCache":"do_not_clear"}' \
    | python3 -c 'import json,sys; d=json.load(sys.stdin); print("deploy", d.get("id"), d.get("status"))'
}

status() {
  id="$(service_id)"
  url="$(call "$API/services/$id" | python3 -c 'import json,sys; print(json.load(sys.stdin)["serviceDetails"]["url"])')"
  echo "Service URL: $url"
  curl -fsS --max-time 60 "$url/api/health" && echo
}

case "${1:-}" in
  setup) setup ;;
  deploy) deploy ;;
  status) status ;;
  *) echo "usage: $0 {setup|deploy|status}" >&2; exit 2 ;;
esac
