#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "$0")"
exec > >(tee diagnostics-report.txt) 2>&1
S(){ printf '\n=== %s ===\n' "$*"; }
project=$(basename "$PWD")
echo "$project diagnostics $(date -u +%FT%TZ) | docker: $(docker --version 2>/dev/null || echo missing) | codespace: ${CODESPACE_NAME:-no}"
S Services; docker compose --profile node --profile python --profile go ps -a || true
S "Container state / OOM"; for s in db api api-python api-go web; do c=$(docker compose ps -q "$s" 2>/dev/null || true); [ -z "$c" ] && continue; docker inspect --format "$s status={{.State.Status}} oom={{.State.OOMKilled}} exit={{.State.ExitCode}} restarts={{.RestartCount}}" "$c"; done
S Resources; docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}' || true; free -h || true
S HTTP checks; for u in 127.0.0.1:8080/ 127.0.0.1:8080/api/health 127.0.0.1:8080/api/brand 127.0.0.1:4000/api/health; do printf '%s -> ' "$u"; curl --noproxy '*' -s -o /dev/null -w '%{http_code}\n' --max-time 5 "http://$u" || echo fail; done
S API logs; docker compose --profile node --profile python --profile go logs --no-color --tail=60 api api-python api-go || true
S Test batch logs; if [ -d tests/logs ]; then find tests/logs -maxdepth 1 -type f -name '*.log' -printf '%TY-%Tm-%Td %TH:%TM %p (%s bytes)\n' | sort | tail -30; else echo 'No test batch logs yet'; fi
S Recent test failures; if [ -d tests/logs ]; then grep -RniE 'not ok|fail|error|timeout' tests/logs --include='*.log' | tail -100 || true; fi
S Coverage artifacts; if [ -d tests/coverage ]; then find tests/coverage -maxdepth 3 -type f -printf '%p (%s bytes)\n' | sort | tail -40; printf 'raw coverage JSON files: '; find tests/coverage/tmp -maxdepth 1 -type f -name '*.json' 2>/dev/null | wc -l; else echo 'No coverage directory yet'; fi
S Versions; node --version 2>/dev/null || true; npm --version 2>/dev/null || true; python3 --version 2>/dev/null || true; go version 2>/dev/null || true
