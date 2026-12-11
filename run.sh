#!/usr/bin/env bash
# ./run.sh            -> Node API ; BACKEND=python|go ./run.sh
set -e; cd "$(dirname "$0")"; B=${BACKEND:-node}
[ -f .env ] || { r(){ openssl rand -hex 12; }; { echo "DB_PASSWORD=$(r)"; echo "JWT_SECRET=$(r)$(r)"; echo "DEMO_PASSWORD=Acme@123"; cat brand.env; } > .env; }
docker compose --profile node --profile python --profile go down 2>/dev/null || true
if ! docker compose --profile "$B" up -d --build --wait --wait-timeout 150; then
  echo "ERROR: services did not become ready for BACKEND=$B." >&2
  echo "--- compose status ---" >&2
  docker compose --profile node --profile python --profile go ps -a >&2 || true
  echo "--- database logs ---" >&2
  docker compose logs --no-color --tail=100 db >&2 || true
  echo "--- selected API logs ---" >&2
  docker compose --profile "$B" logs --no-color --tail=100 >&2 || true
  exit 1
fi
echo "Backend: $B. Services are running. Open port 8080. Users: owner, manager, billing, stock / Acme@123. Then ./diagnostics.sh"
