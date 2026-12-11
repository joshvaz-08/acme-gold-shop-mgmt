# Codespaces startup troubleshooting

## Start and wait for readiness

```bash
chmod +x run.sh diagnostics.sh codespace-smoke.sh
./run.sh
./diagnostics.sh
```

`run.sh` now waits up to 150 seconds for the selected backend and the web/database services to become healthy. PostgreSQL health checks use an explicit database, host, port, timeout, start period and retry count. The database listens on `127.0.0.1:5433` under the project's host-network configuration.

## Run the smoke checks

```bash
./codespace-smoke.sh
```

The smoke script checks JavaScript/Python syntax, attempts the Go build when Go is installed, starts the Node profile, checks the web/API health endpoints, runs diagnostics and executes the test suite. If any command fails, it automatically prints Compose status plus the latest database and application logs.

## If startup still fails

Capture the full terminal output, including the first error before the final failure summary. Also share `diagnostics-report.txt` if it was created. Useful manual commands:

```bash
docker compose --profile node --profile python --profile go ps -a
docker compose logs --no-color --tail=150 db
docker compose --profile node --profile python --profile go logs --no-color --tail=150
```

Do not delete the PostgreSQL volume unless you intentionally want to reset the demo database. This package uses synthetic demo data; keep any real credentials out of shared logs.
