#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "$0")/.."
mkdir -p tests/logs
# c8 derives its temporary coverage directory from --reports-dir unless an
# explicit --temp-directory is supplied. Keep raw V8 data separate from the
# human-readable reports and use the exact same paths for collection/reporting.
COVERAGE_TMP=tests/coverage/tmp
COVERAGE_REPORTS=tests/coverage/report
rm -rf tests/coverage .nyc_output
mkdir -p "$COVERAGE_TMP" "$COVERAGE_REPORTS"
stamp=$(date -u +%Y%m%dT%H%M%SZ); status=0
run_batch(){
  name=$1; shift
  log="tests/logs/${stamp}-${name}.log"
  printf "\n===== %s | %s =====\n" "$name" "$(date -u +%FT%TZ)"
  set +e
  timeout --foreground --signal=TERM --kill-after=10s 180s \
    ./tests/node_modules/.bin/c8 --clean=false --temp-directory="$COVERAGE_TMP" \
      --reporter=none --include=shared/logic.js --include=vercel/app.js \
      --include=vercel/mock.js node --test --test-concurrency=1 \
      --test-reporter=tap "$@" 2>&1 | tee "$log"
  rc=${PIPESTATUS[0]}
  set -e
  if ((rc==124 || rc==137)); then
    printf 'BATCH TIMEOUT: %s exceeded 180 seconds; inspect %s\n' "$name" "$log" | tee -a "$log"
  fi
  printf '===== %s exit=%s | %s =====\n' "$name" "$rc" "$(date -u +%FT%TZ)" | tee -a "$log"
  if ((rc)); then status=1; fi
}
run_batch logic tests/logic.test.js
run_batch api tests/api.test.js
run_batch web tests/web.test.js
printf '\n===== coverage summary =====\n'
coverage_log="tests/logs/${stamp}-coverage.log"
if ! find "$COVERAGE_TMP" -maxdepth 1 -type f -name '*.json' -print -quit | grep -q .; then
  printf 'COVERAGE ERROR: no c8 raw coverage files found in %s; test batches may not have emitted V8 coverage.\n' "$COVERAGE_TMP" | tee "$coverage_log"
  status=1
else
  set +e
  ./tests/node_modules/.bin/c8 report --temp-directory="$COVERAGE_TMP" \
    --reporter=text --reporter=lcov --reports-dir="$COVERAGE_REPORTS" \
    --include=shared/logic.js --include=vercel/app.js --include=vercel/mock.js \
    --check-coverage --lines=85 2>&1 | tee "$coverage_log"
  rc=${PIPESTATUS[0]}
  set -e
  if ((rc)); then status=1; fi
fi
printf 'Coverage raw data: %s\nCoverage reports: %s\n' "$COVERAGE_TMP" "$COVERAGE_REPORTS"
printf 'Batched logs: tests/logs/%s-*.log\n' "$stamp"
exit "$status"
