#!/usr/bin/env bash
# Runs the same API tests against every backend: node, python, go
cd "$(dirname "$0")"
(cd ../api-go && if [ -f go.sum ] || GOFLAGS=-mod=mod go mod tidy >/dev/null 2>&1; then CGO_ENABLED=0 go build -o /tmp/acme-go . ; else GO111MODULE=off GOPATH=${GOPATH:-/usr/share/gocode} go build -o /tmp/acme-go ./main.go; fi)
for b in node python go; do echo "== $b"; BACKEND=$b node --test --test-concurrency=1 --test-timeout=120000 api.test.js 2>&1 | grep -E "^# (pass|fail)|not ok"; done
