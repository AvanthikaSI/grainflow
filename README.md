# Grainflow

Grainflow is an order-to-audit operating system designed for a small food manufacturer. It covers the full lifecycle from raw material procurement, BOM-driven production runs, mobile sales capture, GST invoicing, and dispatch, to payments, costing, tax reports, and audit trails.

---

## 1. Test Logins

The application ships with five server-enforced roles. Pre-configured benchmark seed accounts use the default password `Grainflow@123` (override via `SEED_PASSWORD` in `.env.local` if desired).

| Role | Email | Password | Scope & Access Description |
| --- | --- | --- | --- |
| **Admin** | `admin@grainflow.test` | `Grainflow@123` | Full access: Master data CRUD, order approval/rejection, dispatches, settings, and audit logs. |
| **Production** | `production@grainflow.test` | `Grainflow@123` | Factory floor: BOMs, inventory items, purchases, production runs, variance checks, and bilingual Tamil UI. |
| **Salesman A** | `sales.a@grainflow.test` | `Grainflow@123` | Field sales (North): Mobile order entry, GPS visit logging, stock check, customer list, and offline queue. |
| **Salesman B** | `sales.b@grainflow.test` | `Grainflow@123` | Field sales (South): Mobile order entry, GPS visit logging, stock check, customer list, and offline queue. |
| **Accountant** | `accountant@grainflow.test` | `Grainflow@123` | Finance & Audit: Invoices, collections, overhead logging, 6 monthly reports, and Tally XML export. |
| **Owner** | `owner@grainflow.test` | `Grainflow@123` | Executive oversight: Read-only command centre (orders, stock alerts, variance, unit margins, receivables). |

> **One-Click Demo Sign-in:** On local development or when `DEMO_LOGIN_ENABLED=true`, the login screen at `/login` provides one-click role buttons that automatically fill credentials.

---

## 2. Setup Steps

You can run Grainflow via **Docker Compose** (recommended single command) or **Manual / Local setup**.

### Option A: Docker Compose (Single-Command Run)

Prerequisites: [Docker Desktop](https://www.docker.com/products/docker-desktop/) installed and running.

1. Clone repository and start containers:
   ```bash
   docker compose up --build
   ```
2. The compose file boots:
   - `grainflow-mongo`: MongoDB 7.0 initialized with a single-node replica set (`rs0`) required for multi-document ACID transactions.
   - `grainflow-seed`: One-shot container that populates master data, opening stock, and test users from `scripts/data/benchmark.json`.
   - `grainflow-app`: Next.js production build accessible at `http://localhost:3000`.
3. Open `http://localhost:3000` in your browser and sign in using any test login above.
4. To stop the containers:
   ```bash
   docker compose down -v
   ```

---

### Option B: Manual / Local Setup

Prerequisites: Node.js 20+, npm 10+, and a running MongoDB instance (v6.0+ with replica sets enabled, or MongoDB Atlas).

1. Install dependencies:
   ```bash
   npm install
   ```

2. Configure environment variables:
   Copy `.env.example` to `.env.local` and configure your credentials:
   ```bash
   cp .env.example .env.local
   ```
   Ensure the following variables are present in `.env.local`:
   ```env
   MONGODB_URI=mongodb://localhost:27017/grainflow?replicaSet=rs0
   NEXTAUTH_URL=http://localhost:3000
   NEXTAUTH_SECRET=grainflow-local-development-secret-minimum-32-chars
   DEMO_LOGIN_ENABLED=true
   DEMO_LOGIN_PASSWORD=Grainflow@123
   ```

3. Seed the benchmark database:
   ```bash
   npm run seed
   ```
   *This clears application collections, configures the factory profile, creates users, loads the benchmark BOM and inventory items, and posts opening stock ledger entries.*

4. Run the benchmark verification walkthrough:
   ```bash
   npm run benchmark
   ```
   *Executes all 65 automated business checks (purchase, production, orders, invoices, payment, overheads, reports) through the real service layer.*

5. Start the development server:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000` and sign in.

---

## 3. Stack Choice & Justification (Section 7)

Every architectural decision was selected to satisfy Section 7's core priority: **correctness over cosmetic polish**.

* **Next.js 14 App Router + TypeScript:** A unified full-stack architecture that shares Zod schemas, TypeScript interfaces, and validation rules between UI forms, server route handlers, and database models. Server-rendered layouts and Edge Middleware enforce authentication and RBAC before page requests reach clients, eliminating separate frontend/backend synchronization overhead.
* **MongoDB + Mongoose (with Multi-Document ACID Transactions):** The document model natively accommodates semi-structured food manufacturing records (nested BOM component lines, operator-defined wastage maps, and full before/after audit snapshots) without requiring complex multi-table migrations. Multi-document transactions (`withTransaction`) on replica set sessions ensure strict atomicity across stock reserves, ledger updates, invoice generation, and counter increments.
* **NextAuth.js (Credentials Provider + JWT Sessions):** Stateless, role-scoped JWT session management that avoids database-backed session bottlenecks while embedding role claims (`salesman`, `admin`, `production`, `accountant`, `owner`). Combined with server-side access guards (`requireApiAccess`), client-side manipulation of headers (`x-user-id`, `createdBy`) is strictly blocked.
* **Zod Runtime Schema Validation:** Enforces strict boundary validation on all external API requests, incoming payloads, and seed files. Ensures GSTIN format and checksum validity, prevents negative or non-integer financial quantities, and strips unauthorized payload fields before database writes.
* **Integer Paisa & Smallest Base Units:** All financial values are strictly represented and calculated as integer paisa (₹1 = 100 paisa), and all physical inventory is recorded in smallest base units (grams, millilitres, packets). This completely avoids floating-point roundoff drift in tax and costing math, ensuring exact ledger reconciliation.
* **ExcelJS & pdf-lib:** Pure JavaScript/TypeScript document generation libraries that run natively in Node.js serverless and containerized environments. They stream official landscape GST tax invoice PDFs and multi-worksheet Excel/CSV accounting reports without dependencies on external binary rendering engines (like Chromium or wkhtmltopdf).

---

## 4. Feature Checklist against Section 6 Tiers

Every feature has been implemented against real database models with zero mock or hardcoded business records:

### Must-Have Scope (Section 6)
- [x] **Master Data Management:** Full admin CRUD for Products, Customers, Suppliers, Inventory Items, and Bills of Materials (BOM) with versioning.
- [x] **Inventory & Stock Ledger Engine:** Immutable `StockLedgerEntry` collection with polymorphic `sourceType`/`sourceId` traceability. Balances are derived, never directly updated.
- [x] **BOM & Production Run Entry:** Supervisor entry for actual issued materials vs planned standard, good output, flexible wastage capture, and automatic ledger issue/receipt posting.
- [x] **Unit Conversions:** Centralized conversion boundary (`src/lib/units.ts`) handling `kg ↔ g`, `L ↔ ml`, and `carton ↔ packet` without floating-point error.
- [x] **Mobile Sales Order Capture:** Mobile-optimized sales interface for salesmen with active customer selection, master-price locking, and stock check indicator.
- [x] **Admin Order Verification:** Back-office review screen with live stock coverage checks, quantity/price adjustments, and atomic Approve/Reject actions.
- [x] **GST Invoice Generation:** Automatic sequential FY numbering (`INV/2026-27/0001`), HSN breakdown, dynamic CGST/SGST vs IGST based on place of supply, and downloadable PDF invoice.
- [x] **Monthly Accounting Reports:** Six read-only accounting reports (Sales register, Purchase register, Stock summary/ledger, Production variance, Payments, and Ageing) filterable by date range with CSV/Excel/PDF export.

### Should-Have Scope (Section 6)
- [x] **Supplier Management & Purchase Receipts:** Direct supplier receipt logging with unit purchase cost, updating inventory weighted average cost (WAC).
- [x] **Payment Recording & Receivables Ageing:** Payment collection logging against invoices with outstanding balance tracking and 0–30, 31–60, 61–90, 90+ day ageing buckets.
- [x] **Costing Engine:** Unit production costing (`(Raw Material + Packaging + Overheads) ÷ Good Output`), live margin calculation against selling price, and dedicated `/costing` report.
- [x] **GST Summary Report:** Outward supplies categorized by GST tax slab (5%, 12%, 18%) and intra-state vs inter-state supply, aligned with GSTR-1 and GSTR-3B Table 3.1(a).
- [x] **Variance Alert Surfacing:** Tolerance comparison on production runs flagging yield or raw material usage exceeding threshold (e.g. ±3%) in a dedicated "Needs Attention" queue.
- [x] **Owner Dashboard:** At-a-glance oversight dashboard with 5 live widgets: Today's Orders, Inventory Balances & Alerts, Production Variance, Unit Margins, and Total Receivables.

### Stretch Goals (Section 6 & Phase 13)
- [x] **Offline Order Capture & Sync:** Salesmen can record customer orders in IndexedDB while disconnected; idempotent synchronization with client request UUIDs prevents double-submission.
- [x] **Batch & Expiry Tracking with FEFO Dispatch:** Lots record batch number and expiry dates; dispatches automatically allocate oldest expiring stock first (First-Expired, First-Out).
- [x] **Reorder Level & Low-Stock Alerts:** Automated alerts on inventory items when closing stock drops below defined threshold.
- [x] **Production Planning from Pending Orders:** Demand snapshot calculating shortfall from approved open orders and recommending batch run counts.
- [x] **GPS Visit Logging:** Captures browser geolocation (latitude, longitude, accuracy) on retailer visits.
- [x] **Tally-Compatible Export:** Exports sales and purchase vouchers in standard Tally XML format for external accounting import.
- [x] **Mock e-Invoice & e-Way Bill:** Simulates government portal integration with 64-character hash IRN, 12-digit e-Way bill number, and signed QR payload.
- [x] **Bilingual Tamil Production UI:** One-click language switcher (English / தமிழ்) for factory floor operators.
- [x] **AI Assistant & Guided Conversational Actions:** Floating intelligent chatbot on every workspace that uses tool calling and structured `FormCard` dialogs to take orders, inspect stock, explain variance, and assist operators across all 5 roles.

### AI Assistant & Conversational Capabilities
Every screen includes a floating AI chatbot button (bottom-right) context-aware to the current user's role and active page:
* **Conversational Order Creation:** Type *"Create an order for Retailer A with 150 packets of Murukku 200g"* or click **`Create with guidance`**. The assistant generates a validated, in-chat form card (`FormCard`), validates customer and master pricing, checks stock coverage, and creates the order document directly in MongoDB.
* **Role-Scoped Starter Prompts:**
  - *Salesman:* "List my recent orders", "Create a new order", "Show my assigned customers".
  - *Production:* "Plan a production run", "List production runs with variance flags", "Show low stock items".
  - *Admin:* "Which orders are waiting for approval?", "List items below reorder level".
  - *Accountant:* "Which invoices are still outstanding?", "Summarise this month's GST report".
  - *Owner:* "Show today's dashboard", "Summarise the costing report", "What needs my attention?".

---

## 5. Section 5 Benchmark Walkthrough Results

`npm run benchmark` executes the entire 8-step walkthrough from Section 5 of the problem statement using the real domain service layer and MongoDB transactions.

| Benchmark Metric / Check | Section 5 Expected | Grainflow Actual | Status / Difference Explanation |
| --- | ---: | ---: | :---: |
| **Flour Closing Stock** | 120 kg | 120 kg | Exact match (100 kg open + 60 kg purchase − 40 kg run) |
| **Cooking Oil Closing Stock** | 19.5 L | 19.5 L | Exact match (30 L open − 10.5 L run) |
| **Spice Mix Closing Stock** | 3.8 kg | 3.8 kg | Exact match (5 kg open − 1.2 kg run) |
| **Pouches Closing Stock** | 306 pcs | 306 pcs | Exact match (500 open − 194 net issued; see note below) |
| **Cartons Closing Stock** | 21 cartons (420 pkts) | 21 cartons (420 pkts) | Exact match (30 open − 9 cartons issued; 20 pkts/carton) |
| **Finished Goods (Post-Run)** | 238 packets | 238 packets | Exact match (50 open + 188 actual run output) |
| **Finished Goods (Post-Dispatch)** | 88 packets | 88 packets | Exact match (238 packets − 150 dispatched to Retailer A) |
| **Yield Variance %** | −6.00% | −6.00% | Exact match (188 actual vs 200 planned output; flagged) |
| **Oil Consumption Variance %** | +5.00% | +5.00% | Exact match (10.5 L actual vs 10.0 L planned; flagged) |
| **Pouch Consumption Variance %** | −3.00% (unflagged) | −3.00% (unflagged) | Exact match (194 issued vs 200 standard; within ±3% tolerance) |
| **Retailer A Taxable Value** | ₹7,500.00 | ₹7,500.00 | Exact match (150 packets × ₹50.00 selling price) |
| **Retailer A CGST (2.5%)** | ₹187.50 | ₹187.50 | Exact match (Intra-state supply in Tamil Nadu) |
| **Retailer A SGST (2.5%)** | ₹187.50 | ₹187.50 | Exact match (Intra-state supply in Tamil Nadu) |
| **Retailer A IGST** | ₹0.00 | ₹0.00 | Exact match (Intra-state supply) |
| **Retailer A Total Invoice** | ₹7,875.00 | ₹7,875.00 | Exact match (₹7,500 + ₹375 GST) |
| **Retailer A Payment** | ₹4,000.00 | ₹4,000.00 | Exact match (Recorded payment) |
| **Retailer A Outstanding** | ₹3,875.00 | ₹3,875.00 | Exact match (₹7,875 invoice − ₹4,000 payment) |
| **Distributor B Shortage** | 32 packets | 32 packets | Exact match (120 requested − 88 available; approval blocked) |
| **Distributor B IGST (if approved)** | ₹300.00 | ₹300.00 | Exact match (5% IGST on ₹6,000 inter-state order to Karnataka) |
| **Raw Material & Pouch Cost** | ₹4,055.00 | ₹4,055.00 | Exact match (Flour ₹1,725 + Oil ₹1,470 + Spice ₹240 + Pouch ₹485 + Carton ₹135) |
| **Direct Overheads Allocated** | ₹1,800.00 | ₹1,800.00 | Exact match (Labour ₹1,200 + Gas ₹600) |
| **Total Production Run Cost** | ₹5,855.00 | ₹5,855.00 | Exact match (₹4,055 materials + ₹1,800 direct overheads) |
| **Cost per Packet** | ₹31.14 | ₹31.14 | Exact match (`₹5,855.00 ÷ 188 packets`, rounded to nearest paisa) |
| **Margin per Packet** | ₹18.86 | ₹18.86 | Exact match (`₹50.00 selling price − ₹31.14 cost`) |
| **Purchase Register Total** | ₹2,700.00 | ₹2,700.00 | Exact match (60 kg flour @ ₹45/kg) |
| **Sales Register Total** | ₹7,875.00 | ₹7,875.00 | Exact match (1 posted invoice) |
| **Collections Report Total** | ₹4,000.00 | ₹4,000.00 | Exact match (1 posted payment) |
| **Outstanding Report Total** | ₹3,875.00 | ₹3,875.00 | Exact match (Retailer A pending balance) |
| **Traceability Integrity** | 0 unlinked entries | 0 unlinked entries | Exact match (100% of ledger entries resolve to valid documents) |

### Deliberate Interpretations & Mathematical Rigor

1. **Pouch Wastage Accounting:** The benchmark specification specifies 306 closing pouches from 500 opening. For an output of 188 packets, 6 pouches were recorded damaged. To reach 306 closing stock (`500 − 194 = 306`), exactly 194 good pouches were consumed on the machine, while the 6 damaged pouches were captured in the flexible `wastage` map.
2. **Sub-Paisa WAC Precision:** Flour opening WAC was ₹42.00/kg. Purchasing 60 kg at ₹45.00/kg produces a new weighted average cost of ₹43.125/kg (`43,125` sub-paisa per gram). Consuming 40 kg costs exactly `40,000 g × 43.125 = ₹1,725.00` cleanly, avoiding integer-paisa truncation errors.
3. **Packaging Units:** Shipping cartons are defined with a conversion factor of 20 packets per carton. Issuing 9 cartons consumes 180 base units from inventory, leaving 21 cartons (420 packet capacity) in closing balance.

---

## 6. Assumptions Made

Where Section 10 prompts the applicant to make reasonable, documented assumptions, the following choices were codified:

1. **Integer Paisa Financial Storage:** All monetary transactions, rates, and tax calculations are stored as integer paisa (₹1 = 100 paisa). Values are divided by 100 only at the UI display and export boundaries.
2. **Weighted Average Costing (WAC) with Sub-Paisa Resolution:** Incoming purchases recalculate WAC across existing stock and new receipts. Production runs snapshot component WAC at the exact instant of posting, preserving historical batch costing even when subsequent supplier rates change.
3. **Per-Run Direct Overhead Allocation:** Labour, power, gas, and machine overheads are allocated directly to individual production runs. Monthly indirect overhead absorption keys (e.g. factory rent amortized across monthly production volume) are deferred to keep the audit trail deterministic.
4. **GSTIN Optional for Unregistered Retailers:** In Indian retail food distribution, small Kirana stores often fall below the ₹40 Lakh mandatory GST threshold. Customer GSTIN is therefore optional; when provided, format and checksum algorithms (regex + Mod 36 Luhn variant) are strictly validated.
5. **Atomic Production Runs (No Intermediate WIP Stage):** To maintain transactional consistency on small factory floors without complex shop-floor WIP queues, production runs atomically issue raw materials and credit finished goods in a single session.
6. **Immutable Financial Records & Soft Cancellation:** Invoices and production runs cannot be hard-deleted. Cancelling an invoice issues an auditable `CreditNote`, creates a `ReversalEntry`, returns dispatched stock via `dispatch_return` ledger entries, and cancels unallocated receipts.
7. **Single Factory Home State:** The factory profile in Settings defines the registered business location (Tamil Nadu, code `33`). Place of supply comparison against the customer's registered state automatically determines whether intra-state (CGST + SGST) or inter-state (IGST) tax applies.

---

## 7. Known Gaps & Future Roadmap

Comparing Grainflow against large enterprise ERP suites reveals distinct workflow boundaries that remain intentionally scoped:

1. **Procurement Workflow (PO → GRN):** Grainflow records purchases directly into the stock ledger upon arrival. A formal multi-step sequence (Purchase Order → PO Approval → Goods Receipt Note with QC quarantine hold) is documented in `docs/reference-comparison.md` as the primary next enhancement.
2. **Physical Stock Audits & Quarantine Holds:** Variance is tracked on production consumption and output. Dedicated warehouse cycle counts with formal write-off reason codes have not yet been separated from general stock adjustments.
3. **Delivery Fleet Logistics:** Dispatches handle partial shipments and FEFO lot deduction, but driver route planning and vehicle manifests are not tracked.
4. **Distinct Auditor Role:** Audit trails and financial reports are accessible to the `accountant` and `owner` roles; a dedicated read-only `auditor` role with restricted menu navigation is not broken out separately.

---

## 8. Scripts Reference

```bash
npm run dev              # Launch local Next.js development server
npm run build            # Compile production Next.js build
npm run start            # Run production Next.js server
npm run typecheck        # Execute TypeScript type validation
npm test                 # Run unit and integration tests (ephemeral in-memory replica set)
npm run test:integration # Run integration test suite only
npm run seed             # Seed benchmark database (refuses production without --force)
npm run migrate:atlas -- --replace # Copy local MongoDB to Atlas, preserving every document _id
npm run benchmark        # Run full Section 5 benchmark validation suite (65 checks)
npm run reconcile:stock  # Rebuild and verify StockBalance read model against ledger
npm run bootstrap:users  # Upsert staff users from external JSON file
```

---

## 9. Atlas migration and Vercel demo

The Atlas database must use the `grainflow` database name. Do not place credentials in source control.

1. In Atlas, allow the Vercel deployment to connect and create a database user with read/write access to `grainflow`.
2. In PowerShell, set the source and target connection strings only for the current shell, then run the guarded migration:
   ```powershell
   $env:SOURCE_MONGODB_URI = "mongodb://127.0.0.1:27017/grainflow"
   $env:TARGET_MONGODB_URI = "mongodb+srv://<atlas-user>:<atlas-password>@<cluster-host>/grainflow?retryWrites=true&w=majority"
   npm run migrate:atlas -- --replace
   ```
   The command recreates each application collection, copies the raw documents, and restores indexes. It deliberately requires `--replace` because it overwrites target collections. Every document `_id` and every document reference is retained.
3. In Vercel, add these Production environment variables and redeploy:
   ```env
   MONGODB_URI=mongodb+srv://<atlas-user>:<atlas-password>@<cluster-host>/grainflow?retryWrites=true&w=majority
   NEXTAUTH_URL=https://<your-vercel-domain>
   NEXTAUTH_SECRET=<a-long-random-secret>
   DEMO_LOGIN_ENABLED=true
   ```
   `DEMO_LOGIN_PASSWORD` is optional when the migrated benchmark users use the standard seed password. Set it only when those users were seeded with a different password.

The demo selector intentionally remains opt-in in Production. Enable it only for an isolated demonstration database, never for real customer data.


## 10. Design Note & Documentation

* **Design Note:** A structured 2-page system overview containing the Mermaid ER diagram, ledger consumption mechanics, and costing justifications is available at [`docs/design-note.md`](./docs/design-note.md).
* **Benchmark Walkthrough Guide:** Detailed step mappings and fixture assertions are documented in [`docs/benchmark.md`](./docs/benchmark.md).
* **Enterprise ERP Comparison:** Architectural comparison against reference manufacturing systems is documented in [`docs/reference-comparison.md`](./docs/reference-comparison.md).
