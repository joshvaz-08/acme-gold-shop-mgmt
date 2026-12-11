#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"; n=$(basename "$PWD"); rm -f "$n.zip"
zip -qr "$n.zip" . -x "$n.zip" '.env' '*/.env' '.git/*' 'node_modules/*' '*/node_modules/*' 'coverage/*' '*/coverage/*' 'tests/logs/*' 'diagnostics-report.txt' '*/diagnostics-report.txt' 'api-go/acme-api' 'api-python/__pycache__/*'
echo "Created $n.zip"
