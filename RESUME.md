# ACME Gold Shop Management — Resume

Updated: 2026-12-11

## Latest surgical changes
- Added a jewellery cart for billing users: browse in-stock synthetic inventory, add/remove multiple pieces, checkout, generate one printable receipt per item, and print the receipt pack. Inventory is exposed to the billing role as read-only for this workflow.
- Added printable customer order receipts after an order is saved.
- Every module data grid now supports row selection and a master-detail panel beneath the grid. Details show all fields; editable records expose edit/save and delete actions. Sales can be voided (never deleted); audit and sent-SMS records remain read-only; rates retain history and cannot be deleted.
- Added 15-second toast notifications for success and validation/API errors; removed browser alert usage from the main and standalone UI.
- Added shared workflow configuration for forward-only status transitions, frozen states, immutable unique identifiers, and linked stock/barcode/diamond deletion guards. Node, Python, Go and standalone mock routes have corresponding guard handling.
- Generator template and generated ACME application are kept in sync for these changes.

## Existing capabilities retained
- React UI, five themes, RBAC, synthetic data, POS tax invoices, old-gold exchange, GST summaries, templates, rates, barcode labels, audit, and standalone Vercel demo.
- Node, Python and Go API implementations; PostgreSQL; Docker Compose; host-network Codespaces workflow and memory caps.

## Verification performed in this delivery
- `node --check` for web/app.js, vercel/app.js, api/server.js and vercel/mock.js.
- `python3 -m py_compile api-python/server.py`.
- `gofmt` applied to api-go/main.go. Full Go build/API suite was not run because the Go module checksum/dependency was not present in the sandbox; Codespaces should run `cd api-go && go mod tidy && go build ./...`.
- No full application test suite or Docker/Codespaces run was performed, per the requested surgical scope.

## Codespaces follow-up
1. `./run.sh && ./diagnostics.sh`
2. Test Node backend, then `BACKEND=python ./run.sh`, then `BACKEND=go ./run.sh`.
3. Smoke-test cart checkout with multiple in-stock tags, order receipt printing, row detail selection, edit/delete guards, sales void/stock restoration, and 15-second toasts.
4. Run `cd tests && npm ci && npm test` when convenient; the complete suite was intentionally not run in this delivery.

## Connected UX polish (2026-12-11)
- Added register-wide quick search and live result counts; row selection is keyboard accessible.
- Added distinct loading, empty-register and no-search-match states.
- API wrapper now handles network/unreadable-response failures and expired sessions; expired users are returned to sign-in.
- Print CSS isolates receipts/invoices from application navigation and unrelated screen content.
- Toasts expose polite/status or alert semantics for assistive technologies while retaining the requested 15-second duration.

## Verification boundary
- Verification in this build environment: JavaScript syntax checks passed; Python compilation passed; all 7 shared-logic tests passed; ZIP integrity passed. The full API/UI suite was not run because `npm ci` exceeded the available install window and left dependencies incomplete. Go build was blocked because DNS/network access to `proxy.golang.org` is unavailable. A private GitHub Codespace cannot be launched or controlled from this chat; use the included `codespace-smoke.sh` and commands in README.md for Docker/API verification.
