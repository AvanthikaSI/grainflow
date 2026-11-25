# Grainflow

Grainflow is an order-to-audit operating system for a small food manufacturer. Phases 1–13 from `IMPLEMENTATION_PLAN.md` are implemented: Phases 1–12 plus offline order capture and sync, batch-number and expiry tracking with FEFO dispatch, reorder-level low-stock alerts, production planning from pending orders, GPS visit logging, Tally-compatible export, mock e-Invoice/e-Way Bill generation, and a Tamil production-floor UI. All data comes from MongoDB; no business records or demo values are hardcoded.

## Run locally

1. Start MongoDB locally or create a MongoDB Atlas cluster.
2. Copy `.env.example` to `.env.local` and set `MONGODB_URI`, `NEXTAUTH_SECRET` and `NEXTAUTH_URL`.
3. Install and run:

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. You will be redirected to `/login`.

The application itself ships with no users, credentials or business records. For normal use, create an operator-supplied bootstrap file outside source control, point `BOOTSTRAP_USERS_JSON` at it, and run:

```bash
npm run bootstrap:users
```

Each object in the JSON array must contain `name`, `email`, `password` and `role`, and may contain `username` and `territory`. Valid roles are `salesman`, `admin`, `production`, `accountant` and `owner`. The script hashes passwords with bcrypt, upserts users by email/username, and prints only identifiers and roles — never passwords. The file can include one user per role to create the Phase 2 test logins; the credentials are whatever you supplied, so nothing demo-like is hardcoded.

After signing in, create the factory profile in **Settings**, then add products, customers, suppliers, inventory items, BOMs and transactions through the workspace. All dropdowns and tables load from MongoDB APIs.

### Benchmark seed and walkthrough

For the evaluator demo, Phase 11 provides a re-runnable seed and a scripted Section 5 walkthrough. The benchmark records live in `scripts/data/benchmark.json`, not in application code. `npm run seed` validates that file, clears the application collections, creates the test users and factory profile, creates the masters and opening stock as `opening_balance` ledger entries, then rebuilds the stock read model. It refuses to run in production without `--force`.

```bash
npm run seed
npm run benchmark
```

`npm run benchmark` requires a fresh seed and refuses to run over existing transactions. It executes the purchase, production, both sales orders, dispatch, payment, direct overheads and monthly reports through the same domain services used by the UI, then prints 65 expected-versus-actual checks. See `docs/benchmark.md` for the full results table, fixture assumptions and step mapping.

Default seeded test logins use password `Grainflow@123`; set `SEED_PASSWORD` before seeding to override it. `SEED_DATA_FILE` can point at another fixture JSON.

| Role | Email |
| --- | --- |
| Admin | `admin@grainflow.test` |
| Production | `production@grainflow.test` |
| Accountant | `accountant@grainflow.test` |
| Owner | `owner@grainflow.test` |
| Salesman A | `sales.a@grainflow.test` |
| Salesman B | `sales.b@grainflow.test` |

## Stack and architecture

- **Next.js App Router + TypeScript** for server routes and UI.
- **MongoDB + Mongoose** as the single source of truth.
- **Zod** for every API input.
- **NextAuth.js Credentials provider** with JWT sessions and bcrypt password verification.
- **Role-based access control** enforced in middleware, server layouts, pages and API route handlers.
- **Mongoose middleware** for automatic audit logs.
- **MongoDB transactions** for purchase, production, approval, dispatch, payment and cancellation workflows.
- **Integer paisa** for money and integer base units for quantity.
- **ExcelJS + pdf-lib** for shared Excel, CSV and PDF report exports.
- **Lucide React** for icons and hand-written CSS for the responsive product UI.

## Authentication and roles

| Role | Home | Access summary |
| --- | --- | --- |
| Salesman | `/salesman` | Assigned customers when configured (otherwise active customers), products, own orders, stock availability |
| Admin | `/admin` | Full master data, order approval/rejection, users, settings, finance, costing and audit |
| Production | `/production` | Purchases, production runs, BOM, inventory items, stock, costing, reversals and reconciliation |
| Accountant | `/accountant` | Invoices, payments, overheads, orders, read-only accounting reports, stock/costing reports and audit trail |
| Owner | `/owner` | Read-only five-widget owner dashboard plus read-only access to all operational screens and accountant reports |

Role permissions are centralized in `src/lib/rbac.ts`. Middleware protects page routes, server layouts call `requirePageAccess`, and every API handler calls `requireApiAccess` with a permission key. API writes derive the actor id from the authenticated session; `x-user-id` and `createdBy` request values are no longer trusted.

Salesmen only see orders where `salesmanId` matches their session user and customers assigned to them. Other roles receive permission-scoped resource access. Sessions expire after 8 hours and sign-out is available in every shell.

## Product workspace

| Area | Route | Purpose |
| --- | --- | --- |
| Login | `/login` | Credentials sign-in with role-based redirect |
| Forbidden | `/forbidden` | Shown when a signed-in user lacks role access |
| Role homes | `/salesman`, `/admin`, `/production`, `/accountant`, `/owner` | Role-scoped live dashboards |
| Dashboard | `/` | Full live order, stock, production, invoice and receivable metrics |
| Master data | `/admin/masters`, `/admin/masters/[resource]` | Admin-facing CRUD for products, customers, suppliers, inventory items, BOMs and price lists |
| Records | `/records/[resource]` | Validated CRUD workspace; production runs use the dedicated BOM/production screen |
| Production | `/records/production-runs` | BOM-driven run posting, planned-vs-actual variance, wastage, reversal and ledger trace |
| Costing | `/costing` | WAC material, packaging, direct overheads, cost per packet and margin by product and run |
| Owner dashboard | `/owner` | Five live widgets: today's orders, stock levels, variance alerts, latest cost per packet and outstanding dues |
| Reports | `/accountant/reports/[report]` | Read-only sales, GST, purchase, stock, production and payments/ageing reports with CSV/Excel/PDF export |
| Audit trail | `/records/audit-logs` | Filterable immutable change log with before/after diffs and focused invoice/production-run changes |
| Stock | `/stock` | Period opening/in/out/closing tabs, traceable ledger and permission-gated reconciliation |
| Settings | `/settings` | Factory profile and GST home state; read-only for non-admins |

### Master data management

Admins configure products, customers, suppliers, inventory items, BOMs and optional price lists from `/admin/masters`. The same validated record workspace is also available from `/records/[resource]` where a role has read permission. Tables support search, reference-dropdown population, create/edit forms and soft-disable; every write goes through the generic audited API.

Customer and supplier GSTINs are optional, normalized to uppercase, checked against the Indian GSTIN format and checksum, and validated again in Mongoose. State is a constrained dropdown of current Indian states and union territories, and it drives invoice CGST/SGST versus IGST selection. BOM lines select active inventory items from the database and submit `qtyPerBatch`; the production screen loads those BOM components automatically. Purchase lines select inventory items, while the sales workspace loads active customers and products from MongoDB.

### BOM and production loop

`/records/production-runs` is the Phase 5 production supervisor screen. Selecting an active product loads its latest active, effective BOM and shows the standard batch quantities as read-only planned values. The supervisor enters actual issued quantities, defaulted to the BOM standards but overridable per line and unit; the UI previews base-unit consumption and line variance before posting. Actual good output and free-form wastage rows are captured on the same screen. Wastage labels are operator-defined and stored as a flexible map, so no categories or business records are hardcoded.

Posting a run is one Mongo transaction: an `out` ledger entry is created for every issued component at the issued quantity, an `in` finished-goods entry is created at actual output, and the `ProductionRun` stores the BOM snapshot, planned and actual quantities, wastage, yield variance, per-line variance and flags. The tolerance is read from the BOM (default 3%). A flagged run appears in the "Needs attention" list and in the run history with highlighted rows.

The run detail shows planned versus actual side by side, flag reasons, wastage, costs and every ledger entry created. Each ledger row links to an exact filtered stock entry. Posted runs cannot be edited in place; reversal creates offsetting ledger entries, preserves the original as `cancelled`, and a corrected run is posted separately. Cancelled-run correction can be started from the detail panel.

### Costing engine

Every posted purchase recomputes the inventory item's weighted-average cost (WAC) from its previous ledger quantity/value and the incoming quantity/rate. A production run snapshots each issued component's WAC at posting and stores `materialCostPaisa` on the run, so later purchase price changes do not rewrite historical costs. Raw material and packaging are separated in the run cost view using the stored component category.

The production run form captures direct overheads as labour, power, gas or other rows in rupees. The API stores them as integer-paisa `Overhead` documents tied to the run and computes `costPerPacket = (rawMaterial + packaging + directOverheads) / actualOutputQty`. Editing an overhead through the generic overhead screen recalculates that run's overhead total and cost per packet inside a transaction.

The run detail shows the cost breakdown, the inline method/rule next to cost per packet, the product's current selling price, and margin both in rupees and as a percentage of selling price. `/costing` is the Phase 7 report screen with one row per product and one row per posted run, including material, packaging, labour, power, gas, other, total cost, cost per packet and margin. It is filterable by date range and product, and the method panel states the valuation, posting snapshot, allocation rule and formulas on screen. The same applied filters drive CSV, Excel and PDF exports through the shared report exporter.

### Reports, exports and audit

`/accountant/reports/[report]` is the Phase 8 read-only reporting area. It includes the sales register with customer-wise and product-wise views, GST summary by rate and intra-state/inter-state place of supply, purchase register with supplier and item summaries, stock summary and ledger split by raw material/packaging/finished goods, production report with planned-versus-actual component consumption, yield, wastage and variance flags, and payments/collections with customer outstanding ageing in 0–30, 31–60, 61–90 and 90+ day buckets.

Every report uses one shared date-range filter and one shared report contract. The same selected rows render on screen and feed `exportToCsv`, `exportToExcel` and `exportToPdf`; Excel exports use one worksheet per report section, and PDF exports use a paginated landscape table template. Exports are permission-gated by `reports.read`/`reports.export`, are generated from stored ledger and document values, and do not recalculate financial totals from display values. The costing report uses the same exporter through `/api/costing/export`.

Reports exclude cancelled invoices, production runs and payments from totals while preserving them in the audit trail. The sales register does not include draft documents. Stock quantities remain in each item's base unit; the report does not add quantities across different units. The GST summary includes the GSTR-1 rate-wise/GSTR-3B 3.1(a) mapping in its on-screen audit notes, and the design note documents the same mapping.

### Owner dashboard

`/owner` is the Phase 9 owner command centre. It renders five live widgets from MongoDB: today's orders with status counts and a recent order list; finished-goods and raw-material/packaging balances with low-stock highlighting; newest flagged production runs with their variance reasons; the latest posted cost per packet for each product with selling price and margin; and total receivables with the largest customer balances. Every widget links to the underlying screen or report.

Finished-goods low-stock comparison uses the configurable `lowStockThresholdPct` setting against average recent run output, while raw materials and packaging use their database reorder levels. No stock rows, thresholds, orders, runs, costs or receivables are hardcoded.

Owner is a distinct read-only oversight role, not a second admin. It can read every operational collection and all accountant reports, but `src/lib/rbac.ts` grants no create, update, reverse, payment, invoice-cancel or settings-write permission to owner. This is enforced by the API permission checks even if a URL is opened directly.

### Audit trail and traceability

`/records/audit-logs` is the Phase 10 audit viewer. It filters stored `AuditLog` rows by collection, document id, user, action and date range, and expands any row into a field-level before/after diff. Diffs are generated from the stored snapshots, not reconstructed from current records. Invoice and production-run edits are marked as focused because those are the two documents the brief calls out by name. The metadata dropdowns come from collections and users already present in the audit log, so no filter values are hardcoded.

The viewer is backed by `GET /api/audit-logs` and `GET /api/audit-logs/meta`. Access is permission-gated by `audit-logs.read`; admins and owners have oversight, and accountants retain read-only access to the trail. The audit log itself remains append-only and strips password hashes before storing snapshots.

`src/lib/traceability.ts` resolves every ledger `sourceType`/`sourceId` pair to its purchase, production run, invoice, reversal run, or opening/adjustment item master, and verifies the stock item exists as either an inventory item or a product. `tests/integration/phase10.test.ts` uses the real domain services to create a purchase, production run, dispatch, cancellation and reversal, then asserts every resulting ledger entry resolves. The same suite verifies that cancellations preserve the original documents and links, that reports exclude cancelled rows while audit history keeps them, and that two concurrent approvals cannot reserve more than the available stock.

Integration tests need a replica-set MongoDB because the domain services use transactions. `npm test` starts a disposable one-node replica set through `mongodb-memory-server` and runs both unit and integration suites with no external database. To use an existing server instead, set `TEST_MONGODB_URI` to a disposable database whose name contains `test` or `ci`; the suite refuses to run against any other database name. `npm run test:integration` runs only the integration files.

### Sales, invoicing and collections

`/records/orders` is the Phase 6 sales workspace. Salesmen get a mobile-friendly order form that loads active customers and products from MongoDB; prices come from the product master and cannot be overridden by the salesman. Submitting creates a `submitted` order and snapshots the live finished-goods coverage check.

Admins open a submitted order to see the current customer, lines, order value and live `checkStockCoverage` result. Quantities and prices can be adjusted during verification. Approval re-checks and reserves stock, generates a GST invoice from each product's HSN/GST rate and the customer state versus the factory home state, and moves the order to `invoiced` in one Mongo transaction. Rejection records an optional reason. Salesmen's order lists are scoped to their own orders and refresh on focus plus a 30-second poll.

`/records/invoices` is the invoice and collection workspace. An invoice detail shows the buyer GSTIN and place of supply, HSN-level taxable value and CGST/SGST or IGST breakup, dispatched versus remaining quantities, and active payments with the outstanding balance. The PDF action streams a generated GST invoice and the share action opens a WhatsApp share link for that PDF. Dispatch posts finished-goods `out` ledger entries and releases reserved stock, supporting partial dispatches. Payments are posted against the invoice and outstanding is always `totalPaisa − active payments`. Cancelling an invoice creates a credit note and reversal entries, returns dispatched stock, and releases any still-reserved stock rather than deleting the invoice.

### Inventory and stock ledger

`/stock` is the Phase 4 ledger workspace. Raw materials, packaging and finished goods are separate tabs; each row shows period opening, incoming, outgoing and closing quantities, reorder level and a low-stock flag. A date range applies to both the summary and the traceability ledger.

Every ledger row shows its direction, quantity, unit valuation, source type and a source reference. Purchases open their purchase record, production movements and reversals open the production run, and dispatch/return movements open the related invoice through `/records/[resource]?record=<id>`. Outbound movements are transaction-only and cannot overdraw stock; optional system-safe negative movement is explicit in the service signature rather than the default.

The production role can record purchases from `/records/purchases` using database-loaded suppliers and inventory items. Order rows surface the saved stock-check coverage result, and approval re-checks finished-goods coverage before reserving stock and generating an invoice.

## API

Every response uses `{ ok: true, data }` or `{ ok: false, error, details? }`. Unauthenticated requests return `401`; unauthorized role requests return `403`.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET/POST | `/api/auth/[...nextauth]` | NextAuth session, sign-in and sign-out |
| GET | `/api/health` | MongoDB connection check |
| GET/POST | `/api/users` | User list/create; passwords are bcrypt-hashed before storage |
| GET/PUT/DELETE | `/api/users/:id` | Read/update/soft-disable a user |
| GET/POST | `/api/[resource]` | Permission-scoped generic list/create for configured resources |
| GET/PUT/DELETE | `/api/[resource]/:id` | Permission-scoped read/update/soft-disable |
| GET | `/api/production-runs/plan?productId=:id` | Active BOM plan with component definitions and planned base quantities |
| GET | `/api/production-runs/:id/detail` | Run snapshot, planned-vs-actual lines, wastage, direct overheads, reversal and linked ledger rows |
| GET | `/api/costing` | Date/product-filtered run costs, product summaries and costing method |
| GET | `/api/costing/export` | Costing report download as `csv`, `xlsx` or `pdf` |
| GET | `/api/reports/:report` | Read-only sales, GST, purchase, stock, production or payments/ageing report |
| GET | `/api/reports/:report/export` | Report download as `csv`, `xlsx` or `pdf` using the shared exporter |
| GET | `/api/audit-logs` | Filterable, paginated audit trail by collection, document, user, action and date |
| GET | `/api/audit-logs/meta` | Stored audit collections and users for viewer filter options |
| GET | `/api/orders/:id/detail` | Order with populated customer/product data and live stock coverage |
| GET | `/api/invoices/:id/detail` | Invoice with buyer, dispatches, payments and outstanding |
| GET | `/api/invoices/:id/pdf` | Generated GST invoice PDF |
| POST | `/api/orders/:id/approve` | Stock-checked approval with optional quantity/price overrides and GST invoice generation |
| POST | `/api/orders/:id/reject` | Reject a submitted order with an optional reason |
| POST | `/api/dispatches` | Post a full or partial finished-goods dispatch against an invoice |
| POST | `/api/payments` | Record a collection against an active invoice |
| POST | `/api/production-runs/:id/reverse` | Soft-cancel a posted run and post reversing entries |
| POST | `/api/invoices/:id/cancel` | Soft-cancel an invoice with credit note and reversal entries |
| GET/PUT | `/api/settings` | Factory settings stored as key/value documents |
| GET | `/api/dashboard` | Dashboard metrics and counters |
| GET | `/api/stock/summary` | Period opening/in/out/closing balances derived from ledger entries |
| GET | `/api/stock/ledger` | Filterable ledger rows with calculated closing balance |
| POST | `/api/stock/reconcile` | Rebuild the `StockBalance` read model from the ledger |
| GET | `/api/stock/batches` | Batch-level availability and expiry for FEFO dispatch |
| GET | `/api/planning` | Production planning from approved but undispatched demand |
| GET | `/api/tally/export` | Tally-compatible sales and purchase voucher XML |
| POST | `/api/invoices/:id/e-invoice` | Mock e-Invoice IRN/e-Way Bill and QR payload |

Supported generic resources are `users`, `products`, `customers`, `suppliers`, `inventory-items`, `bom`, `purchases`, `production-runs`, `orders`, `invoices`, `dispatches`, `payments`, `overheads`, `audit-logs`, `stock-ledger`, `stock-balances`, `credit-notes`, `reversal-entries`, `price-list` and `visits`.

`GET /api/production-runs?flagged=true` returns posted runs with variance flags and is the reusable source for the production "Needs attention" list and the later owner dashboard. `/api/stock/ledger` also accepts `sourceId` and `entryId` filters for exact production-to-ledger traceability.

## Data integrity decisions

- Money is stored as integer paisa fields and only divided by 100 for display.
- Quantities are stored in each item's smallest base unit; conversion is centralized in `src/lib/units.ts`.
- Stock is ledger-first. `StockBalance` is only a rebuildable read model, never a hand-edited source of truth.
- Period summaries calculate opening from entries before the from-date, then add in-period incoming and subtract outgoing.
- Every ledger entry carries `sourceType` and `sourceId` pointing at the purchase, production run, dispatch, adjustment or reversal that caused it.
- Outbound stock movements are rejected when they would make the closing balance negative unless the service call explicitly opts into a system-allowed negative movement.
- `StockLock` serializes stock-sensitive operations; all multi-document writes run inside Mongo transactions.
- Reorder levels drive low-stock flags in the ledger summary and both role and owner dashboards.
- Financial documents are soft-cancelled, not deleted. Cancellations create `CreditNote` and `ReversalEntry` documents.
- Every create, update and cancellation is captured by `AuditLog` with before/after snapshots; password hashes are excluded.
- Authenticated user identity overwrites client-supplied actor fields before writes reach services or audit logs.
- Invoice numbers are financial-year-scoped and generated from an atomic `Counter` increment.
- GST uses integer paisa arithmetic and switches between CGST+SGST and IGST using customer state versus factory home state.
- Indian state fields accept only official current GST state names, and GSTIN values must pass the 15-character format and checksum check.
- Order approval reserves finished-goods stock; dispatch releases the matching reservation and posts the outbound ledger entry. Invoice cancellation returns dispatched stock and releases any remaining reservation.
- Payment customer identity is derived from the invoice, not trusted from the request body.
- Partial dispatches are independent documents; the order only moves to `dispatched` when every invoice line is fully shipped.
- GST invoices and credit notes are generated from stored invoice lines and settings, so PDFs and reports do not hand-enter tax values.
- There is no separate WIP collection: a production run atomically issues inputs and posts finished-goods output in one transaction.
- Production runs snapshot the active BOM and store both planned and actual line quantities, actual output, free-form wastage and variance flags. Posted runs are immutable; reversal is the only correction path.
- Production reversal posts offsetting entries and may explicitly allow a system correction to make finished-goods stock negative so the original run can always be preserved and reversed; no ordinary sales or dispatch flow uses that option.
- Variance is `(actual - planned) / planned` per line and for yield, compared against the BOM tolerance (default 3%). Unit conversion uses integer base units, including cartons of packets.
- Valuation uses weighted average cost (WAC); purchases recompute WAC and production runs snapshot the issue-time WAC.
- Direct overheads are allocated to production runs as labour, power, gas or other. Cost per packet is `(raw material + packaging + direct overheads) ÷ actual good output`; margin is `selling price − cost per packet`, shown in rupees and percent.
- Costing reads the stored run snapshot and overhead documents, not hand-typed figures. Historical run costs therefore stay internally consistent with the stock ledger even when later WAC changes.

## Scripts

```bash
npm run dev              # Start the development server
npm run build            # Production build
npm run typecheck        # TypeScript validation
npm test                 # Unit + integration suites against an ephemeral MongoDB replica set
npm run test:integration # Integration files only: production posting, stock approval, sales cycle and counters
npm run seed             # Clear app collections and load the Phase 11 benchmark fixture
npm run benchmark        # Execute and validate the Section 5 benchmark walkthrough
npm run reconcile:stock  # Rebuild StockBalance from StockLedgerEntry
npm run bootstrap:users  # Upsert operator-provided users with bcrypt passwords
```

## Testing

Phase 12 adds automated coverage for the calculations and workflows that are easiest to get subtly wrong. Unit tests cover kg/g, L/ml and carton/piece conversion including `10.5 L`, integer-paisa CGST/SGST/IGST and the benchmark ₹7,875 invoice, yield and component variance, weighted-average cost across purchases, financial-year keys, GSTIN checks, RBAC, audit diffs, report exports and the benchmark fixture itself.

Integration tests run the real domain services against a transaction-capable MongoDB replica set. The suite verifies that a posted production run moves the ledger atomically, flags the expected `-6%` yield and `+5%` oil variance, and produces the expected balances; that approval is blocked when finished-goods stock is insufficient; that order → invoice → dispatch → payment leaves the correct outstanding balance and reservation state; and that invoice counter increments are atomic and independent across financial years. `tests/integration/phase10.test.ts` continues to verify traceability, immutable cancellation and concurrent approval safety.

`npm test` starts an ephemeral `mongodb-memory-server` replica set automatically, so no local MongoDB is required. Set `TEST_MONGODB_URI` only when you want to use a disposable external test/CI database. The GitHub Actions workflow runs lint, typecheck, the full test suite and a production build.

`tests/integration/phase13.test.ts` covers FEFO allocations and cancellation returns, offline order idempotency and salesman conflicts, partial-dispatch planning and reorder alerts, Tally sales-plus-purchase export, mock e-invoice QR persistence, and salesman-scoped GPS visits.

## Collections

`User`, `Customer`, `Supplier`, `InventoryItem`, `Product`, `BOM`, `StockLedgerEntry`, `StockBatch`, `Purchase`, `ProductionRun`, `Order`, `Invoice`, `Dispatch`, `Payment`, `Overhead`, `AuditLog`, `Counter`, `StockLock`, `StockBalance`, `CreditNote`, `ReversalEntry`, `PriceListEntry`, `Visit` and `Setting` are defined in `src/models/index.ts`.

See `docs/design-note.md` for the ER diagram and design rationale.

## Current scope boundary

Implemented: Phases 1–12 — data model, correctness tooling, API validation, audit trail, transactional services, purchase receipts, stock ledger engine, period summaries, traceability links, reconciliation, credentials authentication, role enforcement, role-specific route groups, role-aware dashboards, admin-facing master-data CRUD, BOM-driven production runs, planned-vs-actual variance, wastage capture, run reversal, exact ledger traceability, mobile order capture, live stock verification, GST invoicing, generated invoice PDFs, sharing, dispatch, payments, outstanding balances, credit-note cancellation, weighted-average costing, per-run direct overheads, cost-per-packet and margin reporting, read-only accounting reports, customer/product sales summaries, GST summary mapping, purchase registers, stock summary/ledger reporting, production variance reporting, receivables ageing, shared CSV/Excel/PDF exports, the read-only owner dashboard with all five Phase 9 widgets, the Phase 10 filtered audit viewer with traceability, cancellation and concurrency verification, the Phase 11 re-runnable seed plus 65-check benchmark walkthrough, and the Phase 12 unit/integration suite with ephemeral Mongo and CI.

Implemented through Phase 13: offline order capture and sync, batch-number and expiry/FEFO dispatch, reorder-level low-stock alerts, production planning from pending orders, GPS visit logging, Tally-compatible export, mock e-Invoice/e-Way Bill, and a Tamil production-floor UI. Remaining work is deployment hardening and any additional offline-cache polish.

Do not expose the app publicly until `NEXTAUTH_SECRET` is a strong secret, the bootstrap account set is reviewed, and HTTPS is configured.
