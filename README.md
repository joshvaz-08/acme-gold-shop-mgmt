# Acme Jeweller's – Jewellery Shop Management Kit

Inventory, POS billing (split payments, CGST/SGST/IGST, old-gold exchange), orders, karagir, barcode tags, diamonds, delivery, warranty, ledger, simulated SMS, GST summaries, RBAC and an immutable audit log.

Stack: nginx + React (vendored) + JWT API (**Node**, **Python** or **Go**) + PostgreSQL, all with host networking and memory caps (~1 GB).

## Codespaces verification
```bash
chmod +x codespace-smoke.sh tests/run-batches.sh diagnostics.sh
./codespace-smoke.sh 2>&1 | tee a.log
```
Logic, API integration, and browser UI tests run as separately flushed TAP batches. Each batch writes a timestamped log under `tests/logs/`; coverage is checked after all batches. Raw c8/V8 data is collected in `tests/coverage/tmp/` and reports are written separately to `tests/coverage/report/`, with the same explicit temp path passed to collection and reporting. The API integration tests target the running Node service and do not launch a conflicting second PostgreSQL/API process. On failure, share `a.log`, `diagnostics-report.txt`, and the relevant `tests/logs/*.log`.

## Run (Docker / Codespace 4 GB)
```
./run.sh                 # Node API
BACKEND=python ./run.sh  # Python API
BACKEND=go ./run.sh      # Go API
./diagnostics.sh         # writes diagnostics-report.txt
```
Open port 8080. Users `owner`, `manager`, `billing`, `stock`, password `Acme@123`.
No database? Deploy `vercel/` (browser-only demo, resets on reload).

## Layout
`shared/` canonical logic+schema (run `scripts/sync.sh` after edits) · `api/` Node · `api-python/` · `api-go/` · `web/` · `vercel/` · `tests/` · `docs/SRS-wireframes.md`

## API contract
`GET /api/health|brand|rates` · `POST /api/login` · `GET|POST /api/m/:module` · `PUT /api/m/:module/:id` · `POST /api/bill` · `POST /api/exchange/quote` · `GET /api/receipt/:invoice`

## Tests
`cd tests && npm i && npm test` (gate 85%) · `tests/run-backends.sh (node, python, go)`


## Screens (v2, Je_Mgmt style)
Purple sidebar, ADVANCED • DEMO top bar, ACTIVE chip, stat cards, progress-bar registers, hero picture with five theme buttons (purple, magenta, orange, light blue, slate grey). New pages: old gold exchange calculator, loose-item billing, mail-merged receipt, Templates, Rates, Audit. Tailwind is compiled locally (`web/tailwind.css`, rebuild with `tools/build-css.sh`); no CDN needed.

## Quick start (Codespace, 4 GB)
```
./run.sh && ./diagnostics.sh          # Node API (default)
BACKEND=python ./run.sh               # or BACKEND=go
cd tests && npm ci && npm test        # tests + coverage gate 85%
```
Logins: owner / manager / billing / stock, password `Acme@123`. Standalone demo without DB: open `vercel/`.

Status: implemented in the current package. See RESUME.md for completed workflows and verification boundaries.
Packaging: `./create_zip.sh` creates `<folder>.zip` without `.env`, `node_modules` or reports.


## Recent UI workflow additions (2026-12-11)
- Billing users can browse in-stock synthetic jewellery through a read-only cart selector, add multiple pieces, checkout, and print the generated customer receipt pack.
- Saving a customer order produces a printable order receipt.
- Selecting any module grid row opens its master-detail panel below the grid. Editable modules provide update/delete controls; sales use void-only handling, audit and SMS are retained, and rate history is protected.
- UI notifications use 15-second toasts. Shared workflow guards protect frozen states, unique identifiers and valid status progression.
- See `RESUME.md` for the exact changes and the short Codespaces verification checklist.

## Connected register experience (2026-12-11)
- Register tables now include instant client-side search across displayed row fields, result counts, explicit loading/empty/no-match states, and keyboard row selection (Enter/Space).
- API transport failures show actionable messages; expired JWT sessions return the user to sign-in with a clear notification.
- Print actions isolate the selected invoice/order/receipt content instead of printing the surrounding application chrome.
- Toasts announce status accessibly to assistive technology and retain the 15-second display duration.

## GitHub Codespaces verification
From the repository root:
```bash
chmod +x codespace-smoke.sh tests/run-batches.sh diagnostics.sh
./codespace-smoke.sh 2>&1 | tee a.log
```
The smoke script performs syntax/build checks, starts the selected backend, checks HTTP readiness, then runs logic, API integration, and browser UI tests as separate TAP batches. Each batch flushes output and writes a timestamped log under `tests/logs/`; coverage is checked after all batches. Raw c8/V8 data is collected in `tests/coverage/tmp/` and reports are written separately to `tests/coverage/report/`, with the same explicit temp path passed to collection and reporting. The API integration suite targets the running Node service rather than launching a second database/API on occupied ports. Browser tests explicitly close every jsdom window after each test to release timers and event-loop handles; each batch also has a 180-second hard timeout so a hang is reported with its last flushed log instead of appearing stuck indefinitely. For runtime parity, repeat with `BACKEND=python ./run.sh` and `BACKEND=go ./run.sh`.

On failure, run `./diagnostics.sh` and retain `a.log`, `diagnostics-report.txt`, and the relevant `tests/logs/*.log` files. Test logs, coverage, secrets, dependencies, Go binaries, and Python bytecode are excluded from release ZIPs.

## Local verification boundary
Run the full UI/API suites and Go build in Codespaces. Batch logs and coverage reports are retained under `tests/logs/` and `tests/coverage/`; transient logs and coverage are excluded from release ZIPs.
