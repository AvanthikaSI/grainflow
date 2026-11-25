# Design Note — Grainflow Phases 1–13

## Scope

Phase 1 defines the persistent model and correctness layer for an order-to-audit system. Phase 2 adds credentials authentication, role-based access and role-specific route groups. Phase 3 adds admin-facing master-data CRUD for products, customers, suppliers, inventory items, BOMs and optional price lists. Phase 4 adds the shared purchase-to-ledger stock engine, period stock summaries, traceable source links and insufficient-stock coverage checks. Phase 5 adds the BOM-driven production run screen, planned-versus-actual variance, flexible wastage capture, reversible posting and exact run-to-ledger traceability. Phase 6 adds mobile order capture, admin verification with live stock coverage, GST invoicing, generated PDF invoices, dispatch, collections, outstanding balances and credit-note cancellation. Phase 7 adds weighted-average material valuation, per-run direct overhead capture, cost per packet and margin reporting by product and run. Phase 8 adds the accountant/auditor read-only report area: sales, GST, purchases, stock, production and receivables-ageing reports, all sharing one date-range filter and one CSV/Excel/PDF export pipeline. Phase 9 adds the owner command centre with five live widgets and hardens the owner role as a genuinely read-only oversight role. Phase 10 adds the filtered audit viewer, a ledger source resolver, and integration checks for traceability, cancellation immutability and concurrent approvals. Phase 11 adds an idempotent seed for the Section 5 benchmark and a walkthrough that validates the expected balances, invoice, variance, outstanding and costing figures through the real services. Phase 12 adds unit coverage for conversion, GST, variance, WAC and financial-year logic plus transaction-capable integration tests for production posting, insufficient-stock approval, the full sales cycle and atomic counter increments, runnable through one `npm test` command. Phase 13 adds offline order capture and sync, batch-number and expiry metadata with FEFO dispatch, reorder-level low-stock alerts, production planning from pending demand, GPS visit logging, Tally-compatible sales/purchase export, mock e-Invoice/e-Way Bill generation with QR payload, and a Tamil production-floor UI. The UI is intentionally data-driven: it renders records returned by APIs and does not contain business or demo data. Factory profile values, users, masters, stock movements and financial documents are all stored in MongoDB.

## ER diagram

```mermaid
erDiagram
    User ||--o{ Order : places
    User ||--o{ AuditLog : performs
    Customer ||--o{ Order : receives
    Customer ||--o{ Invoice : billed
    Customer ||--o{ Payment : pays
    Customer ||--o{ PriceListEntry : has
    Supplier ||--o{ Purchase : supplies
    InventoryItem ||--o{ BOM : consumed_by
    InventoryItem ||--o{ Purchase : received_in
    InventoryItem ||--o{ StockLedgerEntry : tracked_by
    InventoryItem ||--o{ StockBatch : batched_as
    Customer ||--o{ Visit : visited_at
    User ||--o{ Visit : logs
    InventoryItem ||--o{ StockBalance : summarized_by
    Product ||--o{ BOM : uses
    Product ||--o{ ProductionRun : produced_in
    Product ||--o{ Order : ordered_as
    Product ||--o{ Invoice : invoiced_as
    Product ||--o{ Dispatch : dispatched_as
    BOM ||--o{ ProductionRun : snapshotted_as
    Purchase ||--o{ StockLedgerEntry : causes
    ProductionRun ||--o{ StockLedgerEntry : causes
    ProductionRun ||--o{ Overhead : allocated_to
    ProductionRun ||--o{ ReversalEntry : reversed_by
    Order ||--o{ Invoice : generates
    Invoice ||--o{ Dispatch : dispatched_by
    Invoice ||--o{ Payment : settled_by
    Invoice ||--o{ CreditNote : cancelled_by
    CreditNote ||--o{ ReversalEntry : causes
```

Core collections: `User`, `Customer`, `Supplier`, `InventoryItem`, `Product`, `BOM`, `StockLedgerEntry`, `StockBatch`, `Purchase`, `ProductionRun`, `Order`, `Invoice`, `Dispatch`, `Payment`, `Overhead`, `AuditLog`, `Counter`, `Visit`.

Supporting collections: `StockLock`, `StockBalance`, `CreditNote`, `ReversalEntry`, `PriceListEntry`, `Setting`.

## Stock and traceability

`StockLedgerEntry` is the only source of truth for stock. Each row stores `itemId`, `itemKind`, `direction`, `qtyBase`, `ratePaisaPerBaseUnit`, `sourceType`, `sourceId`, `createdAt` and `createdBy`. Closing balance is calculated from entries:

`closing = opening + SUM(incoming qtyBase) - SUM(outgoing qtyBase)`

`StockBalance` is a rebuildable read model used for fast queries. `npm run reconcile:stock` and `POST /api/stock/reconcile` rebuild it entirely from the ledger and report mismatches. No screen or service hand-edits a balance.

Stock-sensitive workflows acquire a `StockLock`, verify coverage, and then write ledger entries inside a Mongo transaction. This prevents two concurrent approvals or dispatches from double-booking the same packets. Outbound movements that would create a negative balance are rejected.

Examples of `sourceType` values are `purchase`, `production_issue`, `production_output`, `dispatch`, `dispatch_return`, `adjustment`, `reversal` and `opening_balance`. Every movement can therefore be traced back to the document that caused it. The stock ledger UI turns purchase, production and dispatch references into links to the exact source record; other source types remain visibly identified but are not linkable. A production run detail links each generated ledger row back to `/stock` filtered by `sourceId`, `itemId` and exact `entryId`.

The summary view accepts a period and computes `opening` from all entries before the from-date, then adds in-period incoming and subtracts outgoing to get `closing`. It separates raw materials, packaging and finished goods into tabs. Reorder-level comparison is evaluated against closing quantity and drives low-stock flags on the stock screen and dashboards.

`getCurrentBalance`/`getClosingBalance` provide the current or as-of balance through an aggregation. `getLedger` provides paginated, item/source/date-filtered entries and accepts exact `sourceId`/`entryId` filters for traceability. `checkStockCoverage(productId, qty)` returns available quantity, coverage and shortage for order creation; order approval re-checks coverage and `reserveStock` serializes the actual reservation.

`postStockMovement` is the single write choke point. Outbound movements must run in a transaction and are rejected if they would overdraw stock. A separate explicit `allowNegative` service flag exists for system corrections only. Ordinary purchase, production, order, dispatch and invoice-cancellation flows do not set it; production-run reversal uses it only for the finished-goods reversal entry so the original run can always be preserved and offset even after output has been sold.

## Units and quantities

All quantities are stored in the item's smallest base unit: grams, millilitres, pieces or packets. `src/lib/units.ts` is the single conversion boundary. It handles kg→g, L→ml and carton→piece or carton→packet conversions from item configuration, including non-integer inputs such as `10.5 L = 10500 ml`. Unit tests assert the benchmark conversions exactly, including `9 cartons × 20 packets = 180 packets`.

Products remain separate from BOMs. A new pack size can be created as a new `Product` with its own `BOM` version that references the same inventory items. Historical runs persist the BOM id used and snapshot quantities, so later BOM edits do not rewrite history.

## Production and WIP

There is no separate WIP collection. `/records/production-runs` is a dedicated production supervisor screen rather than the generic record form. Selecting an active product loads its latest active BOM effective today, shows the standard component quantities as read-only planned values, defaults actual issued quantities to those standards, and lets the supervisor override quantity or choose any compatible unit. The UI previews base-unit consumption and line variance before posting.

Posting a production run is one transaction that:

1. Re-loads and validates the active product, BOM and component items inside the transaction, rejecting duplicate lines, inactive items, finished-goods components and invalid conversions.
2. Computes line consumption variance and yield variance from base quantities.
3. Posts outbound entries for actual raw and packaging issues at the issued quantities, never the planned quantities.
4. Posts an inbound finished-goods entry for actual output.
5. Stores the BOM snapshot, planned and actual quantities, free-form wastage, variance flags, material cost from issue-time WAC, direct overheads and cost per packet.

Variance is `(actual - planned) / planned` for both yield and each component. It is compared with the BOM `tolerancePct` (default 3), producing `flagged` and `flagReason` on each line plus a run-level `varianceFlags` list. Flagged posted runs appear in the "Needs attention" list on the production screen and can be queried with `GET /api/production-runs?flagged=true`; that query is the intended reusable source for the owner dashboard in Phase 9.

Wastage is a flexible `Record<string, number>` entered as operator-defined label/quantity rows. No wastage categories or product data are hardcoded. The run detail shows planned versus actual side by side, highlighted flagged rows, yield variance, wastage, a cost breakdown and every ledger entry created, with exact links into the stock ledger. The cost breakdown separates raw material, packaging and labour/power/gas/other overheads, shows the formula beside cost per packet, and displays margin in rupees and percent against the product master selling price.

This matches the benchmark's atomic issue-and-output model. A posted run cannot be edited in place. Reversing it creates offsetting ledger entries and `ReversalEntry` records, marks the original run cancelled, and leaves a new corrected run as a separate document. A draft run can be cancelled without ledger entries. `production-runs.update` is intentionally empty, and the generic update API has no production-run patch schema, so there is no in-place edit path.

## Sales, invoicing and collections

`/records/orders` replaces the generic form for the sales loop. Salesmen see active customers (assigned customers when any are configured) and active products loaded from MongoDB. The price is always the product master price for a salesman; submitted orders snapshot live finished-goods coverage. Admins open the order detail and see current coverage refreshed from `checkStockCoverage`, can adjust quantity and price per line, then approve or reject.

Approval runs in one transaction: it re-validates products and overrides, re-checks coverage, reserves stock, creates the invoice and moves the order to `invoiced`. The invoice is built from stored product HSN and GST rate plus the customer state versus factory home state. `Counter` assigns a financial-year invoice number. Rejection is a status transition with an optional reason; the order remains in the audit history.

`/records/invoices` is the collection and dispatch workspace. The detail view shows buyer GSTIN, place of supply, line-level HSN/taxable value/CGST/SGST/IGST, dispatched and remaining quantities, payments and outstanding. The PDF endpoint renders the stored invoice and seller/buyer details into a GST invoice layout, and the UI exposes a WhatsApp share link to that PDF. PDFs do not recalculate tax from display values; they render the persisted invoice lines and totals.

Dispatch is its own document and posts finished-goods `out` entries while releasing the matching reservation. Partial dispatches are supported and use a per-dispatch line key so a second partial dispatch is not blocked by a uniqueness collision. The order becomes `dispatched` only when every invoice line is fully shipped. Payments derive the customer from the invoice and are rejected above the active outstanding balance. Outstanding is always `invoice.totalPaisa − SUM(active payments)`.

Cancelling an invoice creates a credit note and reversal entry, posts `dispatch_return` stock entries for quantities already dispatched, cancels active payments/dispatches, and releases any stock quantity that was still reserved but not shipped. Neither the invoice nor its payment/dispatch history is deleted.

## Money, valuation and GST

Money is stored as integer paisa. All arithmetic happens in paisa and the UI divides by 100 only for display.

GST is computed per invoice line. If `customer.state` equals factory `homeState`, the tax is split into CGST and SGST; otherwise IGST is applied. `Counter` uses an atomic increment keyed by Indian financial year, producing invoice numbers such as `INV/2026-27/0001`.

Inventory valuation uses weighted average cost. Every posted purchase recomputes `weightedAverageCostPaisa` from the previous ledger quantity/value and the incoming quantity/rate. Production runs snapshot the issue-time WAC on every issued line and store the total material cost, so historical cost does not drift when later purchases change the average.

Direct overheads are entered on the production run form as labour, power, gas or other rows and stored as `Overhead` documents linked by `productionRunId`. The run stores `overheadPaisa` and `costPerPacketPaisa`. Creating or editing an overhead through the generic overhead API recalculates the linked run's overhead total and cost per packet inside a transaction, so the screen and reports remain consistent.

Cost per packet is `(raw material + packaging + direct overheads) ÷ actual good output`, using integer paisa. Margin per packet is `selling price − cost per packet`, and margin percent is `margin ÷ selling price`. The production run detail states the method and rule inline next to the number. `/costing` is the dedicated Phase 7 report screen: it lists product-level aggregates and every posted run with raw material, packaging, labour, power, gas, other overheads, total cost, cost per packet, selling price and margin. It supports date-range and product filters and renders the valuation, posting snapshot, allocation rule and formulas on screen rather than relying on the README alone.

Monthly indirect overheads would need an allocation key, such as packets produced in the month. That is intentionally deferred; the implemented rule is direct per-run allocation, which matches the benchmark's one-run scenario and keeps the audit trail unambiguous.

## Reports and exports

`/accountant/reports/[report]` is the Phase 8 read-only area for the finance and oversight roles. Every report is fetched from a single service contract with summary metrics, one or more table sections, totals and audit notes. The same payload renders on screen and feeds the shared `exportToCsv`, `exportToExcel` and `exportToPdf` functions. CSV is a single readable workbook-style text export; Excel creates a summary worksheet plus one worksheet per report section; PDF creates a paginated landscape table report with repeated headers. No report recomputes totals from formatted display strings.

The six datasets are:

1. **Sales register** — active invoices by invoice date, with invoice-level customer, GSTIN, place of supply, products/quantity, taxable value, GST and total; plus customer-wise and product-wise aggregations.
2. **GST summary** — outward supply aggregated by GST rate and intra-state/inter-state supply, with taxable value and CGST/SGST/IGST columns. This maps GSTR-1 rate-wise outward supplies and GSTR-3B table 3.1(a) taxable outward supplies; it is a reconciliation view, not a filing file.
3. **Purchase register** — posted purchases by purchase date with supplier, supplier reference, item/quantity lines and value; plus supplier-wise and item-wise summaries. Draft and cancelled purchases are excluded.
4. **Stock summary and ledger** — period opening/receipts/issues/closing split into raw material, packaging and finished goods, followed by the traceable stock ledger for the range. Quantities remain in each item's base unit, so cross-unit totals are not treated as financial valuation.
5. **Production report** — posted runs with planned versus actual output, yield variance, wastage, variance flags, and per-run plus aggregated component consumption. Component plans use the BOM snapshot stored on the run.
6. **Payments and ageing** — collections by paid date, active outstanding invoices net of all active payments, and customer ageing buckets 0–30/31–60/61–90/90+ calculated from invoice date to today. The report notes that payments outside the selected period still reduce outstanding balances.

Cancellation policy is consistent with the ledger: cancelled invoices, runs and payments are excluded from report totals but remain in the audit trail. The report area contains no create, edit, dispatch, payment or cancellation actions; API access is separately guarded by `reports.read` and `reports.export`.

## Owner dashboard and read-only access

`/owner` is a dedicated server-rendered command centre rather than a copy of the admin dashboard. `getOwnerDashboardSnapshot` composes five live views from MongoDB:

1. **Today's orders** — counts grouped by order status for orders requested since local midnight, plus the latest orders with customer, time, value and status.
2. **Stock levels** — finished-goods and raw-material/packaging balances. Raw materials and packaging use their item reorder levels; finished goods use the configurable `lowStockThresholdPct` setting against average recent run output. Low rows are highlighted and the widget links to the full stock ledger.
3. **Variance alerts** — posted production runs with a non-empty `varianceFlags`, newest first, showing product, run date, planned versus actual output and the flag reasons.
4. **Cost per packet** — the latest posted production run per product, using the stored run cost and current product selling price to show margin in rupees and percent.
5. **Outstanding dues** — total active receivables after active payments, with the largest customer balances and open-invoice counts, linking to the payments/ageing report.

Owner is a distinct read-only oversight role, not an admin variant. Owner has read access to operational data, costing and the accountant report area, but no create, update, reverse, payment, cancellation or settings-write permissions. The owner dashboard therefore renders links to source records and reports only. The permission matrix and API guards enforce read-only behavior even when a user navigates directly to a records or action URL.

## Audit trail and traceability hardening

`src/lib/audit.ts` attaches Mongoose middleware to application models. Creates, updates and soft cancellations write `AuditLog` documents containing collection name, document id, action, actor id, timestamp, and before/after snapshots. `passwordHash` is stripped from serialized audit data. The plugin records the model's own name (for example `Invoice` or `ProductionRun`), so the viewer filters on those stored collection names rather than a separate hardcoded list.

`/records/audit-logs` is the Phase 10 viewer. It filters by collection, document id, user, action and date range and expands a row into a field-level before/after diff. `src/lib/audit-diff.ts` recursively flattens snapshots, normalizes dates and ObjectIds, ignores system fields (`passwordHash`, `__v`, `updatedAt`), and caps very large diffs. Invoice and production-run changes carry a focused badge, and every edit to either document is inspectable. Filter options come from `GET /api/audit-logs/meta`, which reads distinct collections and users from the existing audit trail. Access uses the existing `audit-logs.read` permission.

`src/lib/traceability.ts` maps ledger source types to their source collections: purchases to `Purchase`; production issues and outputs to `ProductionRun`; dispatch and dispatch-return movements to `Invoice`; reversal movements to the production run they reverse; and opening/adjustment movements to the `InventoryItem` or `Product` master they affect. It also verifies that each ledger item resolves to either an `InventoryItem` or a `Product`. Opening and adjustment entries must set `sourceId` to that same item/product id, so their source is still a real fetchable document rather than an unlinked quantity.

Invoices and production runs are never hard-deleted. Invoice cancellation creates a `CreditNote` and a `ReversalEntry`, cancels active dispatches and payments with the same reversal link, returns dispatched stock and releases remaining reservations. Production-run reversal creates a `ReversalEntry` and posts offsetting ledger movements. Both original documents remain fetchable with `status: cancelled` and their reversal link. Reports explicitly query active invoices, active payments and posted runs, so cancelled records leave report totals while remaining visible in the audit trail.

The Phase 10 integration suite is `tests/integration/phase10.test.ts`. It creates data through the real domain services, then verifies every ledger entry resolves to a real source and item, checks the cancellation and report/audit behavior above, and races two approvals against the same 100-packet stock. The concurrency test asserts exactly one approval creates an invoice, the stock lock reserves only 60 packets, available stock stays non-negative, and the losing order remains submitted. The suite runs against the same ephemeral or `TEST_MONGODB_URI` replica set used by the Phase 12 tests.

## Seed and benchmark validation

`scripts/data/benchmark.json` is the only location containing the Section 5 benchmark masters, opening quantities, opening valuations, users and expected results. The application screens do not import it. `scripts/seed.ts` validates the fixture with Zod, clears the registered application collections, creates users and settings, creates suppliers/customers/inventory items/products/BOM, posts every opening quantity as an `opening_balance` stock-ledger entry, and rebuilds `StockBalance`. It is idempotent because every run starts from an empty application dataset and refuses production execution without `--force`. Test credentials and fixture overrides are documented in the README.

`scripts/benchmark.ts` refuses to run unless the database is freshly seeded. It posts the 60 kg flour purchase, the 188-packet production run with 194 net pouches and 9 cartons, Salesman A's 150-packet Retailer A order through approval and dispatch, Salesman B's 120-packet Distributor B order with its 32-packet shortage, the ₹4,000 payment, and the ₹1,200 labour plus ₹600 gas overheads. It then opens all six accounting reports and the costing report through the same service layer as the UI. The script prints expected-versus-actual checks and exits non-zero on any mismatch; `docs/benchmark.md` records the assumptions and the verified table. The current fixture produces 65 passing checks.

## Phase 13 stretch goals

Phase 13 builds on the must-have flows without changing their source of truth:

- **Offline order capture and sync.** Salesmen can queue orders in IndexedDB with a generated `clientRequestId`; `/records/orders` syncs them on reconnect and marks synced orders as `captureSource: offline_sync`. The server deduplicates by salesman and `clientRequestId`, returning the original order for the same salesman and rejecting reuse by another salesman.
- **Batch/expiry FEFO dispatch.** Purchases and production output can carry `batchId`, `batchNumber` and `expiryDate`. `src/lib/ledger.ts` derives batch availability from ledger sums per batch; dispatch allocates earliest-expiry batches first and records `batchAllocations`. Cancellation creates one `dispatch_return` entry per original allocation.
- **Reorder-level low-stock alerts.** `/stock` and `/planning` expose reorder levels and shortfall quantities from stored item and ledger data.
- **Production planning.** `getPlanningSnapshot` sums approved/invoiced but undispatched quantities per product, subtracts active partial dispatches, compares with finished-goods stock, divides shortfall by BOM expected output and rounds up to suggested batches.
- **GPS visit logging.** Salesmen capture browser geolocation with accuracy, timestamp and notes; visits are scoped to the salesman and linked to customers.
- **Tally-compatible export.** `buildTallyExport` emits Sales and Purchase vouchers with party, inventory, GST and totals for a date range.
- **Mock e-Invoice/e-Way Bill.** `generateEInvoice` creates a deterministic 64-character IRN, 12-digit e-Way Bill, ack number and QR payload, persists them on the invoice, and returns the same values on repeat calls.
- **Tamil production-floor UI.** `src/lib/production-i18n.ts` provides a local English/Tamil toggle stored in localStorage for the production workspace.

## Section 7 requirement mapping

| Section 7 expectation | Screen / code that satisfies it |
| --- | --- |
| Real database, not mocked data | `src/lib/db.ts` connects to MongoDB; every service reads and writes Mongoose models in `src/models/index.ts`; `npm run seed` loads the external benchmark fixture as real opening-balance ledger rows; `StockBalance` is a rebuildable read model over the immutable ledger. |
| Correctness over polish | Integer-paisa money and integer base-unit quantities, `withTransaction` for multi-document writes, `StockLock` reservation serialization, and the concurrent-approval test in `tests/integration/phase10.test.ts`. |
| Traceability of every stock movement | Every `StockLedgerEntry` stores `sourceType`/`sourceId`; `src/lib/traceability.ts` resolves the source and item; `/stock` renders source links; the Phase 10 integration test checks every entry created by a full purchase → production → dispatch → cancellation → reversal cycle. |
| Audit trail on edits; cancel via credit note, never delete | `src/lib/audit.ts` writes before/after `AuditLog` snapshots; `/records/audit-logs` exposes filtered diffs; invoice cancellation creates `CreditNote` plus `ReversalEntry`; run reversal creates `ReversalEntry` and offsetting entries; the Phase 10 test asserts originals, links, report exclusion and audit rows. |

## Authentication and role enforcement

Authentication uses NextAuth.js with the Credentials provider. Users sign in with email or username plus password. `verifyPassword` uses bcrypt and also accepts legacy scrypt hashes for databases created during Phase 1 development. Sessions are JWT-based, expire after 8 hours, and carry `id` and `role` through NextAuth callbacks.

Role permissions are centralized in `src/lib/rbac.ts` as a permission-to-role matrix. Enforcement is layered:

1. Middleware redirects unauthenticated page requests to `/login` and role-mismatched requests to `/forbidden`.
2. Server layouts and pages call `requirePageAccess(pathname)` before rendering role-group or record workspaces.
3. API route handlers call `requireApiAccess(permission)` and derive the audit actor from the authenticated session. Client-supplied `x-user-id` and `createdBy` fields are ignored.
4. UI controls are hidden unless `canAccess(role, permission)` allows the matching create, update, delete or special action.

Role-specific route groups exist for salesman, admin, production, accountant and owner. Each has its own navigation shell and live home screen. Salesmen are additionally row-scoped to their `salesmanId` and `assignedCustomers`. Owner is a distinct read-only oversight role: it can read operational data, costing and accountant reports, but its permission list contains no write action. The owner dashboard and API guards are described above.

No credentials are hardcoded. `npm run bootstrap:users` reads an operator-supplied JSON file from `BOOTSTRAP_USERS_JSON`, hashes each password with bcrypt, and upserts users by email or username. Test logins are defined by that external file, not by the repository.

## Master data management

Master entities are configured through `/admin/masters` and the shared `/records/[resource]` workspace. Both use the same resource configuration, generic audited CRUD API and permission matrix, so no write path bypasses Zod validation or `AuditLog`. Admin-only masters are products, customers, suppliers and price lists; production may also maintain inventory items and BOMs. Owner access is read-only on master screens.

All selectable references are loaded from MongoDB rather than hardcoded. BOM lines select inventory items and submit `qtyPerBatch`; purchase lines select inventory items; order and dispatch lines select products. The production screen loads BOM components from the selected product's active BOM rather than an independent component picker. Historical BOM versions remain independently editable because production runs snapshot the active BOM at posting time.

Customer and supplier GSTIN fields are optional but, when present, are normalized to uppercase and checked against the Indian GSTIN format and checksum in both Zod and Mongoose. State fields are constrained to current Indian states and union territories and feed the CGST/SGST versus IGST decision for invoices. Factory GSTIN and home state are validated with the same helpers in the settings endpoint.

## Testing strategy

Phase 12 keeps the pure calculations in small modules so they can be tested without MongoDB: `src/lib/units.ts`, `src/lib/gst.ts`, `src/lib/variance.ts`, `src/lib/costing.ts` and `src/lib/financial-year.ts`. Unit tests assert the benchmark's 10.5 L conversion, carton-to-piece conversion, ₹7,500 taxable + ₹187.50 CGST + ₹187.50 SGST = ₹7,875 invoice, -6% yield and +5% oil variance, weighted-average cost recomputation and financial-year rollover.

Integration tests exercise the real services inside Mongo transactions. `tests/integration/phase12.test.ts` covers atomic production posting with exact ledger quantities and variance flags, insufficient-stock approval rejection with no invoice or reservation, the order → invoice → dispatch → payment lifecycle with outstanding balance, and concurrent `nextSequence` increments across independent financial years. `tests/integration/phase10.test.ts` covers traceability resolution, immutable cancellation and concurrent approval safety.

Vitest starts a one-node `mongodb-memory-server` replica set in global setup unless `TEST_MONGODB_URI` is supplied. The test helper rejects any external database whose name does not contain `test` or `ci`, which prevents accidental writes to a development database. Integration files run serially so they can safely clear the disposable database between cases. The GitHub Actions workflow runs lint, typecheck, all tests and a production build.

## Current limitations

Phase 13 is implemented; remaining work is deployment hardening and any additional offline-cache polish. The integration suite starts an ephemeral replica set by default and can target a disposable external database through `TEST_MONGODB_URI`; a production or development database is explicitly rejected. The Phase 11 seed and walkthrough also require a configured MongoDB; the fixture uses documented opening valuation rates because the source benchmark fixes quantities but not opening valuations. Customer-specific pricing was implemented as the optional `PriceListEntry` master; it remains optional in the UI and can be left empty so products use their standard selling price. Batch-number and expiry/FEFO tracking is implemented through `StockBatch` and batch metadata on ledger entries; dispatch allocates earliest-expiry batches first and returns each allocation separately on cancellation. Live order approval, invoicing, PDF rendering, dispatch, payment and cancellation still require a configured MongoDB instance; the PDF renderer is separately smoke-tested without a database.
