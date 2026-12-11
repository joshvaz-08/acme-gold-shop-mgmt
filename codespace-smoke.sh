#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "$0")"
failed(){ rc=$?; if ((rc)); then printf "\nSMOKE FAILED (%s); collecting diagnostics\n" "$rc" >&2; docker compose --profile node --profile python --profile go ps -a >&2 || true; docker compose logs --no-color --tail=100 db >&2 || true; docker compose --profile node --profile python --profile go logs --no-color --tail=100 api api-python api-go web >&2 || true; ./diagnostics.sh >&2 || true; fi; exit "$rc"; }
trap failed EXIT
printf 'Codespaces smoke | %s | %s\n' "${CODESPACE_NAME:-local}" "$(date -u +%FT%TZ)"
command -v docker >/dev/null; docker compose version
node --check web/app.js; node --check api/server.js; node --check shared/logic.js
python3 -m py_compile api-python/server.py
if command -v go >/dev/null; then (cd api-go && go build ./...); else echo 'Go unavailable: skipped'; fi
./run.sh
./diagnostics.sh
for url in http://127.0.0.1:8080/ http://127.0.0.1:8080/api/health http://127.0.0.1:8080/api/brand http://127.0.0.1:4000/api/health; do code=$(curl --noproxy '*' -sS -o /tmp/acme-smoke-body -w '%{http_code}' --max-time 10 "$url"); printf '%s -> %s\n' "$url" "$code"; [[ "$code" == 200 ]] || { cat /tmp/acme-smoke-body; exit 1; }; done
(cd tests && npm ci --no-audit --no-fund)
./tests/run-batches.sh
echo 'Smoke checks completed. For Python/Go runtime parity, rerun with BACKEND=python and BACKEND=go.'
trap - EXIT
