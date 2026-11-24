# Implementation Plan — Order-to-Audit System for a Small Food Manufacturer

**Stack:** Next.js (App Router, TypeScript) for frontend + backend (API routes / Route Handlers), MongoDB (Mongoose) as the database, shadcn/ui + Tailwind CSS as the UI library, NextAuth.js for auth, Zod for validation, `decimal.js-light` or integer-paisa arithmetic for money.

**Source document:** NIT Trichy Winter Internship Problem Statement — "Order-to-Audit System for a Small Food Manufacturer."

This plan is organized so that completing phases in order always leaves you with a working, demoable system — each phase ends in something you can run the benchmark scenario against, even if later phases aren't done yet. The **Must-have** scope (Section 6 of the problem statement) is front-loaded into Phases 0–8. "Should have" and "Stretch" items are isolated into later phases so you can stop and still have a strong submission.

---

## Table of Contents
1. Phase 0 — Project Setup & Architecture
2. Phase 1 — Database Design & Core Models
3. Phase 2 — Authentication & Role-Based Access
4. Phase 3 — Master Data Management
5. Phase 4 — Inventory & Stock Ledger Engine
6. Phase 5 — BOM & Production Loop
7. Phase 6 — Sales Loop (Order → Invoice → Dispatch → Payment)
8. Phase 7 — Costing Engine
9. Phase 8 — Reports for Accounts & Audit
10. Phase 9 — Owner Dashboard & Variance Alerts
11. Phase 10 — Audit Trail & Traceability Hardening
12. Phase 11 — Seed Data & Benchmark Scenario Validation
13. Phase 12 — Testing Strategy
14. Phase 13 — Stretch Goals (pick based on time left)
15. Phase 14 — Deployment
16. Phase 15 — Documentation & Demo Video
17. Appendix A — Suggested Repo Structure
18. Appendix B — Suggested npm Package List

---

## Phase 0 — Project Setup & Architecture

**Goal:** A running Next.js app connected to MongoDB, with the UI library wired in, environment config in place, and the architecture decisions documented so Phase 1 onward has no ambiguity.

### Tasks
1. **Initialize the Next.js project**
   - Run `npx create-next-app@latest` with TypeScript, App Router, Tailwind CSS enabled, `src/` directory enabled, ESLint enabled.
   - Decide and commit to Node version (e.g. 20.x) in `.nvmrc` / `package.json engines`.
2. **Install and configure the UI library**
   - Install `shadcn/ui` (CLI `npx shadcn@latest init`) — it generates accessible, unstyled-but-themeable components on top of Radix + Tailwind, which keeps bundle size reasonable for a mobile salesman view.
   - Pull in the components you'll need across the project up front: `button`, `input`, `select`, `table`, `dialog`, `form`, `badge`, `tabs`, `card`, `toast`/`sonner`, `date-picker`, `combobox`.
   - Set a base theme (colors, radius) in `globals.css` / `tailwind.config.ts` — one light theme is enough, don't spend hackathon time on dark mode.
3. **Set up MongoDB**
   - Create a free MongoDB Atlas cluster (or local `mongodb` via Docker Compose for local dev) — decide now whether your "Live link" deliverable in Section 8 will point to Atlas + Vercel, or a Docker Compose bundle; document the decision.
   - Add `.env.local` with `MONGODB_URI`, `NEXTAUTH_SECRET`, `NEXTAUTH_URL`.
   - Write a singleton Mongoose connection helper (`src/lib/db.ts`) that caches the connection across hot reloads in dev (the standard Next.js + Mongoose pattern using `global.mongooseConn`).
4. **Decide the money/quantity representation and document it**
   - Store all money as **integer paisa** (₹1 = 100 paisa) in `Number` or `Int32`/`Int64` fields — never `Float`. All arithmetic (GST, totals, cost per packet) happens in integer paisa, and only the display layer divides by 100 and formats with ₹.
   - Store all quantities as integers in the **smallest unit of measure** you define per item (e.g. grams instead of kg, millilitres instead of litres) to avoid floating-point drift; convert to "kg"/"L" only for display. Document the base-unit convention in the design note (Section 8 deliverable #3).
5. **Set up project-wide conventions**
   - Zod schemas for every API input, colocated with the route or in `src/lib/validation/`.
   - A single API response envelope shape, e.g. `{ ok: true, data }` / `{ ok: false, error }`, used by every route handler — this makes error handling in the frontend uniform.
   - A `src/lib/apiError.ts` helper (custom `AppError` class with HTTP status) and a shared `withErrorHandling` wrapper for route handlers.
6. **Decide and scaffold the folder structure** (see Appendix A) — route groups for `(auth)`, `(salesman)`, `(admin)`, `(production)`, `(accountant)`, `(owner)` so role-based layouts are enforced structurally, not just by hiding UI.
7. **Set up linting/formatting** — ESLint + Prettier + a pre-commit hook (husky + lint-staged) is optional but makes "clean code" scoring (Section 9) easier to claim.
8. **Initialize git properly** — commit now, and from this point on commit per logical unit of work (the problem statement explicitly penalizes a single "final upload" commit). Use a branch-per-phase or at least a commit-per-task discipline.
9. **Create the Docker Compose file early** (even if you deploy to Atlas/Vercel for the "live link", Section 7 asks for a single-command local run) — services: `app` (Next.js), `mongo`, and a `mongo-seed` one-shot container that runs the seed script from Phase 11.

### Deliverables for Phase 0
- App boots locally (`npm run dev`) and on Docker Compose, connects to Mongo, shadcn components render.
- `.env.example` committed.
- First README skeleton committed (filled in fully in Phase 15).

---

## Phase 1 — Database Design & Core Models

**Goal:** Every collection and relationship the whole system needs, designed before any feature code is written, so stock/BOM/costing logic (the highest-weighted criteria) sit on a solid schema.

### Design principles (apply everywhere)
- **Ledger, not balance.** Per Section 7's technical expectations, no collection may store a mutable "current stock" number as the source of truth. Every stock change is an **immutable `StockLedgerEntry`** document; current balance is always `SUM(ledger entries)` for that item (optionally cached in a `StockBalance` read-model that is *rebuilt from the ledger*, never hand-edited, for query performance).
- **Every ledger entry has a `sourceType` + `sourceId`** (polymorphic reference) pointing at the Purchase, ProductionRun, Invoice/Dispatch, or ManualAdjustment that caused it — this is the "traceability" requirement in Section 7.
- **Soft-cancel, never delete** financial documents (invoices, production runs) — add a `status` enum including `cancelled`, and a `CreditNote` / `ReversalEntry` model instead of deletion.
- **Audit every mutation** via a generic `AuditLog` collection (who, when, what collection/id, before/after diff) — hook this into a Mongoose middleware (`post('save')`, `post('findOneAndUpdate')`) so you don't have to remember to call it manually everywhere.

### Tasks
1. **Define `User`**
   - Fields: `name`, `email`/`username`, `passwordHash`, `role` (`salesman | admin | production | accountant | owner`), `isActive`, `createdAt`.
   - For salesmen, optionally a `territory`/`assignedCustomers` field (not required but supports the "customer-wise sales" view).
2. **Define `Customer`**
   - Fields: `name`, `type` (`retailer | distributor`), `gstin` (nullable — not all retailers are registered), `state` (needed for CGST+SGST vs IGST logic), `address`, `phone`, `creditLimit` (optional), `priceListId` (optional, for customer-specific pricing), `isActive`.
3. **Define `Supplier`** (Should-have, but model it now since Purchases need it) — `name`, `gstin`, `state`, `contact`.
4. **Define `UnitOfMeasure` handling**
   - Either a small static enum/collection (`kg`, `g`, `L`, `ml`, `piece`, `packet`, `carton`) with a **conversion table** (base unit + multiplier), e.g. `kg -> 1000 g`, `L -> 1000 ml`, `carton -> 20 piece` (configurable per packaging item, since carton size can vary by product).
   - Write a single `convertToBaseUnit(qty, unit, itemUnitDefinition)` utility used everywhere — this is the one piece of logic every other module depends on, get it solid and unit-tested first.
5. **Define `RawMaterial`** — `name`, `baseUnit` (e.g. `g`, `ml`), `category` (`raw | packaging`), `reorderLevel` (optional), `isActive`.
   - Decide whether Packaging Materials (pouches, cartons, labels) are a separate collection or just `RawMaterial` with `category: packaging` — **recommendation: one `InventoryItem` collection with a `category` discriminator** (`raw_material | packaging | finished_good`), simplifies the ledger and queries since all three need the same balance/valuation machinery.
6. **Define `Product`** (finished good) — `name`, `packSize` (e.g. `200 g`), `baseUnit` (`packet`), `cartonSize` (packets per carton), `hsnCode`, `gstRate`, `sellingPricePaisa`, `isActive`. Model this so a second pack size (500 g) of the same product can share a BOM pattern — anticipate the interview's "add a 500 g pack size" live-change request (Section 9) by keeping `Product` and `BOM` cleanly separable (a BOM belongs to a `Product`, not hardcoded per name).
7. **Define `BOM` (Bill of Materials)**
   - Fields: `productId`, `batchExpectedOutputQty` (e.g. 200 packets), `lines: [{ itemId, qtyPerBatch, unit }]` covering both raw materials and packaging (flour, oil, spice mix, pouches, cartons all in one BOM per the benchmark table), `version`, `effectiveFrom` (so historical production runs always reference the BOM version active at the time — important if BOMs are edited later).
8. **Define `StockLedgerEntry`**
   - Fields: `itemId` (ref `InventoryItem` or `Product`), `itemKind` (`raw_material | packaging | finished_good`), `direction` (`in | out`), `qtyBase` (always in base unit), `ratePaisaPerBaseUnit` (for valuation), `sourceType` (`purchase | production_issue | production_output | dispatch | dispatch_return | adjustment`), `sourceId`, `createdAt`, `createdBy`.
   - Index on `(itemId, createdAt)` for fast ledger/balance queries.
9. **Define `Purchase`** — `supplierId`, `lines: [{ itemId, qty, unit, ratePaisa }]`, `invoiceRefNumber`, `purchaseDate`, `status`. On save, generates `StockLedgerEntry` (`in`) for each line and a valuation record for FIFO/weighted-average (Phase 7).
10. **Define `ProductionRun`**
    - Fields: `productId`, `bomIdUsed` (snapshot/ref), `plannedOutputQty` (from BOM), `issuedLines: [{ itemId, qtyBase }]` (actual raw material issued — may differ from BOM standard, e.g. 10.5 L oil instead of 10 L), `actualOutputQty`, `wastage: { pouchesDamaged, cartonsUsed, ... }` (flexible map), `varianceFlags` (computed), `status` (`draft | posted | cancelled`), `runDate`, `createdBy`.
    - On posting: creates `out` ledger entries for each issued raw/packaging line and an `in` ledger entry for finished goods (actual output qty) — this single save operation **must be atomic** (Mongo transaction, see Phase 1 task 14).
11. **Define `Order`** (salesman → admin) — `customerId`, `salesmanId`, `lines: [{ productId, qty, unitPricePaisa }]`, `status` (`submitted | approved | rejected | invoiced | dispatched`), `requestedAt`, `stockCheckResult` (snapshot of whether stock covered the order at approval time).
12. **Define `Invoice`** — `orderId`, `invoiceNumber` (financial-year-scoped sequence, via a `Counter` collection with atomic `findOneAndUpdate` increment — never a client-side max+1), `customerId`, `lines: [{ productId, qty, hsnCode, taxableValuePaisa, gstRate, cgstPaisa, sgstPaisa, igstPaisa }]`, `placeOfSupplyState`, `totalPaisa`, `status` (`active | cancelled`), `creditNoteId` (if cancelled), `invoiceDate`.
13. **Define `Dispatch`** — `invoiceId`, `lines: [{ productId, qty }]`, `dispatchedAt` — creates `out` finished-goods ledger entries. (Partial dispatch/returns are optional per Section 4.2 — model `Dispatch` as separate from `Invoice` from day one so partial dispatch is a natural extension, not a rewrite.)
14. **Define `Payment`** — `invoiceId`, `customerId`, `amountPaisa`, `method`, `paidAt` — used to compute outstanding (`invoice.totalPaisa − SUM(payments)`).
15. **Define `Overhead`** — `type` (`labour | power | gas | other`), `amountPaisa`, `period` or `productionRunId` (depending on whether you allocate per-run or per-month — decide and document the allocation rule, Section 4.5), `createdAt`.
16. **Define `AuditLog`** — `collectionName`, `documentId`, `action` (`create|update|cancel`), `before`, `after`, `userId`, `at`.
17. **Define `Counter`** — `_id` (e.g. `invoice-2026-27`), `seq` — used for financial-year-scoped invoice numbering via atomic increment.
18. **Wrap every multi-collection write (production run posting, order approval → invoice → dispatch, purchase posting) in a MongoDB session/transaction** (`mongoose.startSession()` + `withTransaction`) — this is what prevents stock drift under concurrent requests and is explicitly called out as a correctness concern in Section 7.
19. **Write and unit-test the "closing balance" query**: `opening + Σ(in) − Σ(out) = closing`, implemented as a single aggregation pipeline per item, and cross-checked against a cached `StockBalance` collection that's recomputed by a script — this script *is* your reconciliation tool and doubles as a safety net before the benchmark demo.

### Deliverables for Phase 1
- All Mongoose schemas + indexes committed under `src/models/`.
- A short ER diagram (can be the same one reused in the Design Note deliverable) showing all 16 collections and their relationships.
- Unit tests for unit conversion and ledger balance math passing.

---

## Phase 2 — Authentication & Role-Based Access

**Goal:** Five roles, each seeing only what they need, enforced both in the UI (route groups/layouts) and the API (middleware).

### Tasks
1. **Install and configure NextAuth.js** with the Credentials provider (email/username + password) — no need for OAuth/social login for this use case.
2. **Password storage** — hash with `bcrypt`/`argon2`, never plaintext; seed script (Phase 11) must hash seeded test-login passwords too.
3. **Attach `role` to the session/JWT** via NextAuth callbacks (`jwt` and `session` callbacks) so every request has `session.user.role` and `session.user.id` without a DB hit per request.
4. **Create a `requireRole(...)` server-side helper** used at the top of every API route handler and every server component page — throws/redirects with 403 if the role doesn't match. This is the enforcement layer; the UI route groups are just the convenience layer.
5. **Build route groups per role**: `app/(salesman)/...`, `app/(admin)/...`, `app/(production)/...`, `app/(accountant)/...`, `app/(owner)/...`, each with its own `layout.tsx` that calls `requireRole` and renders a role-specific nav shell (bottom tab bar for salesman mobile, sidebar for desktop roles).
6. **Login page** — single login screen, redirect to the right route group's home page based on `role` after login.
7. **Seed at least one test user per role** (used for the "test logins for each role" deliverable, Section 8 #5) — document credentials in the README.
8. **(Should-have polish) Session expiry / logout**, and a simple "forbidden" page for role mismatches instead of a raw 403.

### Deliverables for Phase 2
- Logging in as each of the 5 seeded users lands on a role-appropriate home screen and cannot reach another role's pages or API routes (verify by manually hitting another role's API URL while logged in as a different role).

---

## Phase 3 — Master Data Management

**Goal:** Admin-facing CRUD screens for every master entity, since everything downstream (orders, BOM, costing) depends on these existing and being editable (the interview's "add a 500 g pack size" ask lands here).

### Tasks
1. **Product master screen** (admin) — list/create/edit `Product` (name, pack size, HSN, GST rate, selling price, carton size). Table view with search, using shadcn `Table` + `Dialog` for the create/edit form, `react-hook-form` + Zod resolver for validation.
2. **Customer master screen** — list/create/edit `Customer` (name, type, GSTIN, state, address). Validate GSTIN format (regex) when provided; state drives CGST/SGST vs IGST later, so make it a required, constrained dropdown of Indian states.
3. **Supplier master screen** — same pattern as Customer, simpler fields.
4. **Inventory item master screen** — create/edit `InventoryItem` (raw material / packaging), base unit, reorder level.
5. **BOM builder screen** — pick a `Product`, set expected batch output qty, add lines (item + qty + unit) for every raw material and packaging item consumed — mirror the Section 5 benchmark BOM exactly as your seed data, but make the UI generic enough to add a new product's BOM live during the interview.
6. **Price list / customer-specific pricing (optional per spec)** — if time allows, a simple `PriceListEntry { customerId|null, productId, pricePaisa }`; otherwise just use `Product.sellingPricePaisa` as the single price and document that customer-specific pricing was descoped (optional per Section 4.1).
7. **All master CRUD operations go through the audit-log middleware** from Phase 1 automatically (don't special-case this).
8. **API routes**: `GET/POST /api/products`, `GET/PUT/DELETE /api/products/[id]`, and equivalents for `customers`, `suppliers`, `inventory-items`, `bom`. Every write route validated with Zod and wrapped in `requireRole('admin')` (BOM edits might also be allowed for `production` role — decide and document).

### Deliverables for Phase 3
- Admin can fully configure the Section 5 benchmark's master data (Murukku 200 g product, flour/oil/spice/pouch/carton items, their BOM, Retailer A, Distributor B) through the UI with zero hardcoding — this is a hard requirement from the prompt ("no hardcoded application for dummy data").

---

## Phase 4 — Inventory & Stock Ledger Engine

**Goal:** The shared engine that Purchases, Production, and Dispatch all call into — build and test this in isolation before wiring it into the sales/production screens, since bugs here silently corrupt every downstream report.

### Tasks
1. **`postStockMovement()` service function** — the single choke point for creating `StockLedgerEntry` documents; takes `{ itemId, itemKind, direction, qtyBase, ratePaisaPerBaseUnit, sourceType, sourceId, session }` and never allows negative-balance outbound movements unless explicitly flagged as "backdated/system allowed" (the UI instead blocks the *user action* — e.g. "insufficient stock" on an order — before ever calling this function with a would-go-negative outbound).
2. **`getCurrentBalance(itemId)` and `getLedger(itemId, dateRange)` service functions** — aggregation pipeline, paginated.
3. **Purchase / raw-material receipt entry screen** — Section 3 explicitly assigns "record raw-material receipts and issues" to the **production supervisor** role (not just admin), so this screen must be reachable from the `(production)` route group at minimum; admin may also be given access if you want a second entry point, but production must not be locked out. Form fields: supplier, item, qty, unit, rate; on submit calls `postStockMovement` (`in`) inside a transaction and stores the `Purchase` document the ledger entry points back to.
4. **Stock ledger view screen** — filterable by item, date range, source type; every row shows the linking source document (clickable to the Purchase/ProductionRun/Invoice that caused it) — this *is* the traceability requirement made visible.
5. **Stock summary / current balances screen** — raw materials, packaging, finished goods in separate tabs/sections, each row showing opening (for the period), in, out, closing.
6. **Insufficient-stock check utility** — `checkStockCoverage(productId, qty)` used by the order-approval screen (Phase 6) to warn the admin before approving an order that finished-goods stock won't cover (used directly in benchmark step 6, Distributor B's shortage of 32 packets).
7. **Decide and document your Work-in-Progress (WIP) stance** — Section 4.4 explicitly lists WIP as "if you choose to model it." Since the benchmark's production run issues materials and posts finished goods in a single transaction with no held-open "in progress" state, the simplest defensible choice is **no separate WIP stage** (a run is atomic: issue → output in one step). Write one paragraph in the design note stating this explicitly as a documented assumption, rather than leaving it ambiguous — evaluators are told an unexplained gap counts against you, but a documented omission does not.
8. **(Stretch, do only after must-haves) Reorder level / low-stock alert** — simple query comparing current balance to `reorderLevel`, surfaced on the Owner dashboard (Phase 9).
8. **(Stretch) Batch number & expiry tracking** — add `batchNumber`, `expiryDate` to `StockLedgerEntry` for finished goods, and a FIFO/first-expiry-first-out picker in the dispatch flow. Only attempt after Must/Should scope is solid.

### Deliverables for Phase 4
- Recording a purchase and viewing the stock ledger/summary works end to end, with every number traceable to its source document, before any production or sales code depends on it.

---

## Phase 5 — BOM & Production Loop

**Goal:** This is the highest-weighted single feature (Section 9: "Production and inventory design," 20%, plus most of "Benchmark correctness," 30%). Get the planned-vs-actual math exactly right against the Section 5 numbers.

### Tasks
1. **Production run creation screen (production supervisor role)**
   - Step 1: pick `Product` → auto-load its active `BOM` (standard qty per batch for every line) and show it read-only as "planned."
   - Step 2: enter **actual issued quantities** per raw-material/packaging line (the UI should default to the BOM standard quantities but let the supervisor override, matching benchmark step 2 where 10.5 L oil is issued instead of the standard 10 L).
   - Step 3: enter **actual output** (good packets produced) and **wastage** fields (e.g. pouches damaged, cartons used) as a flexible small form matching whatever wastage categories you define — at minimum support the benchmark's "6 pouches damaged, 9 cartons used."
2. **On save ("post run")**, inside a single Mongo transaction:
   - Create `out` ledger entries for every issued raw/packaging line (at the **issued** quantity, not the planned quantity).
   - Create an `in` ledger entry for finished goods at the **actual output** quantity.
   - Persist the `ProductionRun` document with both planned and actual snapshots.
3. **Variance computation service** — pure function, unit-tested independently of the DB:
   - `yieldVariancePct = (actualOutput - plannedOutput) / plannedOutput` → benchmark expects `(188-200)/200 = -6%`.
   - Per-line consumption variance: `(actualQty - plannedQty) / plannedQty` for each BOM line → benchmark expects oil at `(10.5-10)/10 = +5%`.
   - Compare each variance against a configurable **tolerance** (default 3%, stored as a system setting or per-BOM field) and set a `flagged: boolean` + `flagReason` on each.
4. **Production run detail/list screen** — shows planned vs actual side by side per line, with flagged variances visually highlighted (badge/color), and links to the exact stock ledger entries it created (traceability).
5. **Cancellation/correction flow** — a posted run cannot be edited in place (Section 7's audit-trail rule); instead, a "reverse run" action creates offsetting ledger entries and marks the run `cancelled`, and a new corrected run is created separately. Document this choice in the design note.
6. **Unit conversion correctness test** — explicit unit test asserting that issuing "10.5 L" of oil against a BOM defined in litres, when oil's base unit is millilitres, produces exactly `10500` base units consumed, with no floating point error; same for kg↔g for flour and spice mix, and packet↔carton for cartons.
7. **(Should-have) Variance alert surfacing** — flagged runs appear in a small "Needs attention" list, reused by the Owner dashboard in Phase 9.

### Deliverables for Phase 5
- Running the exact benchmark production step produces: flour closing balance 120 kg, oil closing balance 19.5 L, pouches closing balance 306, finished goods after run = 238 packets, yield variance −6% flagged, oil variance +5% flagged — matching Section 5's expected results table exactly.

---

## Phase 6 — Sales Loop (Order → Invoice → Dispatch → Payment)

**Goal:** Mobile order entry for salesmen, admin verification/approval, GST-compliant invoicing, dispatch, and payment recording — the second-highest-weighted criterion (15%) plus a big share of "Benchmark correctness."

### Tasks
1. **Mobile order-entry screen (salesman role)**
   - Mobile-first layout (large touch targets, bottom nav) — shadcn components with a narrow container, tested at a 375–414px viewport.
   - Customer picker (searchable combobox, scoped to the logged-in salesman's assigned customers if you modeled that in Phase 1, otherwise all active customers).
   - Product + quantity line items, price auto-filled from the product master (or price list if built), editable only if you choose to allow salesman-side overrides (recommend: **not editable by salesman**, only by admin at verification, to match Section 4.2's "Admin ... can edit quantities or prices").
   - Submit → creates `Order` with `status: submitted`.
   - "My orders" list with status (`submitted/approved/rejected/invoiced/dispatched`) and a simple "my customer-wise sales" summary view (aggregation on invoiced orders grouped by customer).
2. **Admin order verification screen**
   - List of incoming `submitted` orders.
   - Opening one shows live stock coverage check (calls Phase 4's `checkStockCoverage`) — green/red indicator per line, matching benchmark step 6's expected "shortage of 32 packets flagged" for Distributor B.
   - Admin can edit qty/price per line, then **Approve** or **Reject** (with optional reason).
3. **GST invoice generation**
   - On approval, generate an `Invoice`: look up `Customer.state` vs the factory's home state (seed/config value "Tamil Nadu") to decide **CGST+SGST** (same state, benchmark: Retailer A) vs **IGST** (different state, benchmark: Distributor B/Karnataka).
   - Compute `taxableValuePaisa`, `cgstPaisa`/`sgstPaisa` or `igstPaisa` per line at the product's `gstRate`, sum to `totalPaisa` — all integer-paisa arithmetic, verified against benchmark: ₹7,500 taxable + ₹187.50 CGST + ₹187.50 SGST = ₹7,875 for Retailer A's 150 packets at ₹50.
   - Invoice number from the `Counter` collection, scoped by Indian financial year (Apr–Mar), formatted e.g. `INV/2026-27/0001`.
4. **Invoice PDF generation** — use a PDF library (`@react-pdf/renderer` or `pdf-lib`/`puppeteer` rendering an HTML invoice template) to produce a GST-compliant layout: seller GSTIN, buyer GSTIN (if any), HSN per line, tax breakup, invoice number/date. Serve via an API route (`/api/invoices/[id]/pdf`) returning the PDF bytes.
5. **"Share" mechanism** — simplest compliant option per spec ("WhatsApp share link or email is enough"): a `wa.me/?text=<link-to-the-PDF-or-download-route>` link, or a mailto link with the PDF attached/linked. Don't over-engineer this — a direct download link is also acceptable if documented as the chosen interpretation.
6. **Dispatch screen (admin)** — mark an approved/invoiced order as dispatched; creates `out` finished-goods ledger entries (benchmark: Finished goods after Retailer A dispatch = 88 packets, i.e. 238 − 150). Keep `Dispatch` as its own document even if you don't build partial dispatch, so it's a natural later extension.
7. **Payment recording screen (admin or accountant)** — record a `Payment` against an `Invoice`; recompute outstanding = `totalPaisa − Σpayments` (benchmark: Retailer A outstanding = ₹7,875 − ₹4,000 = ₹3,875).
8. **Order status propagation** — ensure the salesman's "my orders" view reflects `approved → invoiced → dispatched` transitions in near real time (simple polling or refetch-on-focus is fine; no need for websockets).
9. **Credit note / cancellation flow** — cancelling a posted invoice creates a `CreditNote` and reverses the finished-goods ledger entry, never deletes the invoice (Section 7 requirement).

### Deliverables for Phase 6
- The full benchmark sales flow (steps 4–7 of Section 5) runs end to end and matches every expected number in the results table, demoed from both the salesman's mobile screen and the admin's desktop screen (this split view is explicitly required in the demo video deliverable).

---

## Phase 7 — Costing Engine

**Goal:** Approximate cost per packet and margin, with a justified, documented valuation method and overhead allocation rule (Section 4.5, Section 9's "stated method" requirement).

### Tasks
1. **Choose and implement a raw-material valuation method** — recommend **weighted average cost (WAC)**, recomputed on every purchase: `newWAC = (oldQty*oldWAC + purchasedQty*purchasedRate) / (oldQty + purchasedQty)`, stored per `InventoryItem`. (FIFO is more "correct" for food shelf-life but much more state to track in a hackathon timeframe — document why WAC was chosen, or implement FIFO if time allows and you want the extra rigor credit.)
2. **Per-run raw-material cost** — `Σ(issuedQtyBase × item's WAC at time of issue)` for every BOM line in the run, computed at posting time (Phase 5) and stored on the `ProductionRun` document so historical cost doesn't drift if WAC changes later.
3. **Overhead allocation screen** — simple form to log `Overhead` entries (labour, power/gas, other) either per production run directly (benchmark: ₹1,200 labour + ₹600 gas/power for the one run) or per month allocated by a chosen driver (e.g. by output quantity or by number of runs) — **recommend per-run direct entry for the benchmark's simplicity**, with a documented note that monthly indirect overheads would need an allocation key (e.g. packets produced that month) if scaled up.
4. **Cost-per-packet calculation** — `(rawMaterialCost + packagingCost + overheads) / actualOutputQty`, benchmark: `(materialCost + 1200 + 600) / 188`, shown with the method and rule stated right next to the number in the UI (not just in the README) so it's self-explanatory in the demo.
5. **Margin display** — `sellingPricePaisa − costPerPacketPaisa`, shown as both absolute and %.
6. **Costing report screen** — per product, per run, with the breakdown (material / packaging / labour / overhead) visible, exportable alongside the other reports in Phase 8.

### Deliverables for Phase 7
- Cost per packet for the benchmark run is computed, displayed with its method/rule stated inline, and the number is internally consistent with the stock ledger's valuation (i.e., not a separate hand-typed figure).

---

## Phase 8 — Reports for Accounts & Audit

**Goal:** Every report in Section 4.6, filterable by date range, exportable to Excel/CSV and PDF — this is a direct, explicitly-weighted deliverable (10%) and underpins the "auditor pulls read-only reports" user story.

### Tasks
1. **Accountant/auditor read-only role & screens** — a dedicated `(accountant)` route group; every screen here is report/export only, no create/edit actions rendered even if the API were technically reachable (defense in depth, enforced by `requireRole` too).
2. **Sales register report** — list of all invoices in a date range with customer, products, qty, taxable value, tax, total; aggregation grouped by customer and by product for the "customer-wise / product-wise" sub-views required by spec.
3. **GST summary report** — aggregated outward-supply totals by tax rate and place-of-supply type (intra-state CGST+SGST vs inter-state IGST), laid out to map cleanly onto GSTR-1/GSTR-3B fields (taxable value, CGST, SGST, IGST totals) — doesn't need to be an actual filing format, just shaped so the mapping is obvious (document the mapping in the design note).
4. **Purchase register report** — all purchases in range, by supplier and by item.
5. **Stock summary + stock ledger report** — reuse Phase 4's views but add date-range filtering and export, split by raw/packaging/finished goods.
6. **Production report** — planned vs actual consumption, yield, wastage, variance flags, per run and aggregated over the date range.
7. **Payments/collections + outstanding-with-ageing report** — outstanding balance per customer bucketed into ageing ranges (e.g. 0–30/31–60/61–90/90+ days) based on invoice date vs today.
8. **Build one shared "export" utility** used by every report: `exportToCsv(rows)` (simple, no dependency) and `exportToExcel(rows, sheetName)` (via `exceljs` or `xlsx`), plus `exportToPdf` (reuse the invoice PDF renderer's table layout for a generic "report PDF" template) — build this once, parameterized, rather than per-report.
9. **Date-range filter component** — one shared shadcn date-range picker used across every report screen for consistency.

### Deliverables for Phase 8
- Every report in Section 4.6 is viewable on screen and downloadable as both Excel/CSV and PDF, filtered to the benchmark's single month, demoed as step 9 of the benchmark scenario.

---

## Phase 9 — Owner Dashboard & Variance Alerts

**Goal:** A single at-a-glance summary screen (Section 3's Owner row; Section 6's "Should have" owner dashboard).

### Tasks
1. **Today's orders widget** — count/list of orders submitted today, by status.
2. **Stock levels widget** — quick glance at finished-goods and raw-material balances, highlighting any item under its reorder level (if Phase 4's stretch reorder-level feature is built) or simply at a hardcoded-but-configurable low threshold otherwise.
3. **Variance alerts widget** — pulls flagged `ProductionRun`s from Phase 5, newest first.
4. **Cost per packet widget** — latest computed cost per packet per product, from Phase 7.
5. **Outstanding dues widget** — total receivables outstanding, from Phase 6/8.
6. **Role access** — Owner role can view everything read-only (reuses accountant's report screens plus this dashboard) — decide whether `owner` is a superset read-only role or a distinct one and document it.

### Deliverables for Phase 9
- One dashboard screen, usable on both desktop and mobile ("Any" device per Section 3), surfacing the five widgets above with live data.

---

## Phase 10 — Audit Trail & Traceability Hardening

**Goal:** Close the loop on Section 7's non-negotiable technical expectations before the benchmark is finalized — do this as its own hardening pass, not left implicit.

### Tasks
1. **Audit log viewer screen** (admin/owner) — filterable by collection, document id, user, date; shows before/after diffs for every edit to invoices and production runs specifically (the two documents the spec calls out by name).
2. **Verify every ledger entry is traceable** — write an integration test that, for each `StockLedgerEntry` created during the full benchmark run, asserts `sourceType`/`sourceId` resolves to a real, fetchable source document.
3. **Verify cancellation flows never hard-delete** — test that cancelling an invoice/production run leaves the original document intact with `status: cancelled` plus a linked reversal/credit-note document, and that reports correctly exclude cancelled documents from totals while still showing them in the audit trail.
4. **Concurrency check** — simulate two near-simultaneous order approvals against the same low-stock product (e.g. two admins approving orders for the last units) and confirm the Mongo transaction/session logic in Phase 1 prevents a negative stock balance or double-booking.

### Deliverables for Phase 10
- A short section in the design note explicitly mapping each Section 7 bullet ("real database," "correctness over polish," "traceability," "audit trail") to the screen/code that satisfies it — useful both for self-grading and for the live interview's design-choice questions.

---

## Phase 11 — Seed Data & Benchmark Scenario Validation

**Goal:** A single script that loads exactly Section 5's master data, and a validated run-through producing exactly the "Results we will check" table (or a documented, reasoned difference).

### Tasks
1. **Write `scripts/seed.ts`** (run via `ts-node` or `tsx`, callable from `npm run seed` and from the Docker Compose `mongo-seed` service) that:
   - Clears relevant collections (dev-safety: refuses to run if `NODE_ENV=production` without a `--force` flag).
   - Creates the factory's home state config (`Tamil Nadu`).
   - Creates one seeded user per role with documented test credentials.
   - Creates `InventoryItem`s: Flour, Cooking oil, Salt and spice mix, 200 g pouch, Carton — with opening stock exactly as Section 5 states (flour 100 kg, oil 30 L, spice mix 5 kg, pouches 500, cartons 30) posted as **opening-balance ledger entries** (`sourceType: opening_balance`), not a bare number.
   - Creates `Product` "Murukku 200 g" with GST 5%, selling price ₹50, and its opening finished-goods stock of 50 packets (also as a ledger entry).
   - Creates the `BOM` for Murukku 200 g exactly per the Section 5 table (40 kg flour, 10 L oil, 1.2 kg spice mix, 200 pouches, 10 cartons → 200 packets expected).
   - Creates `Customer`s "Retailer A" (Tamil Nadu) and "Distributor B" (Karnataka).
2. **Write a benchmark walkthrough script or documented manual steps** reproducing Section 5's 9 steps exactly (purchase 60 kg flour @ ₹45; production run issuing 40 kg flour/10.5 L oil/1.2 kg spice mix with actual output 188, 6 pouches damaged, 9 cartons used; Salesman A's 150-packet order for Retailer A through to dispatch; Salesman B's 120-packet order for Distributor B showing the shortage; a ₹4,000 payment from Retailer A; ₹1,200 labour + ₹600 gas/power overhead; generating the month's reports).
3. **Cross-check every number against Section 5's results table** (flour 120 kg, oil 19.5 L, pouches 306, finished goods 238 then 88 after dispatch, yield variance −6% flagged, oil variance +5% flagged, Retailer A invoice ₹7,875 with the ₹7,500/₹187.50/₹187.50 breakdown, Retailer A outstanding ₹3,875, Distributor B shortage of 32 packets with IGST noted, cost per packet computed and stated with method). Any mismatch gets root-caused and either fixed or written up as a documented, reasoned assumption difference (e.g., a different overhead allocation choice) per the spec's explicit allowance.
4. **Make the seed script idempotent enough to re-run** for the evaluators (Section 7 explicitly requires this: "a script... so we can rerun the benchmark ourselves").

### Deliverables for Phase 11
- `npm run seed` (and the Docker Compose one-shot) reliably reproduces the exact starting state, and a fresh walkthrough of the 9 benchmark steps matches the expected results table, or every difference is explained in the README.

---

## Phase 12 — Testing Strategy

**Goal:** Enough automated coverage on the parts that are easy to get subtly wrong (money, units, variance, GST) to satisfy Section 9's "tests for stock and tax maths" criterion, without burning the whole hackathon on test infrastructure.

### Tasks
1. **Unit tests (Vitest or Jest)** for:
   - Unit conversion utility (kg↔g, L↔ml, carton↔piece) — including the benchmark's 10.5 L edge case.
   - Integer-paisa GST math (CGST/SGST split, IGST, rounding behavior) against the benchmark's exact ₹7,875 figure.
   - Variance computation (yield % and per-line consumption %) against the benchmark's −6%/+5% figures.
   - Weighted-average cost recomputation across multiple purchases.
   - Financial-year invoice numbering/counter logic (increments atomically, resets or continues correctly across FY boundaries).
2. **Integration tests** (can use `mongodb-memory-server` to spin up an ephemeral Mongo for CI) for:
   - Posting a production run end-to-end correctly moves the ledger and flags variance.
   - Approving an order with insufficient stock is blocked/warned correctly.
   - A full order→invoice→dispatch→payment cycle leaves correct outstanding balance.
3. **(Optional, time-permitting) One Playwright/Cypress E2E test** covering the salesman mobile order flow end-to-end, since "usability — salesman can place an order in under a minute" (Section 9) is explicitly judged and a recorded E2E pass is good evidence.
4. **Wire tests into CI** (GitHub Actions) if time allows — not required, but strengthens "clean code / sensible structure" scoring and demonstrates process maturity for the commit-history criterion.

### Deliverables for Phase 12
- A `tests/` directory with passing unit + integration tests specifically for stock math, unit conversion, GST, and variance, runnable via `npm test`.

---

## Phase 13 — Stretch Goals (pick based on time left)

**Only attempt after every Must-have and Should-have item above works against the benchmark.** Section 9 only counts stretch goals once must-haves pass. Pick based on remaining time and what best supports your chosen demo narrative:

1. **Offline order capture with sync** — service worker + IndexedDB (or a lightweight library) queueing orders on the salesman's phone when offline, syncing on reconnect; mark synced orders clearly so the demo can show "submitted offline, now synced." **Note:** Section 4.1 calls this "strongly preferred," not merely optional, even though Section 6 files it under Stretch Goals — if only one stretch item can be built, this should usually be it, since it's the only stretch item the functional requirements themselves single out with that language.
2. **Batch/expiry tracking + FEFO dispatch** — extend `StockLedgerEntry` with batch metadata (noted as a hook point already in Phase 4).
3. **Reorder levels/low-stock alerts** — small addition on top of Phase 4/9's existing balance queries.
4. **Production planning from pending orders** ("to fulfil today's orders, make 2 batches") — a report that sums outstanding approved-but-undispatched order quantities per product and divides by the BOM's expected output per batch, rounding up.
5. **Salesman route/visit log with GPS check-in** — simple `Visit { salesmanId, customerId, lat, lng, at }` logged via the browser Geolocation API on customer selection.
6. **Tally-compatible export** — generate a Tally XML/Excel import format for invoices/purchases; explicitly optional per spec, good bonus if accounting-format research time is available.
7. **e-Invoice/e-Way Bill mock** — a fake endpoint that accepts an invoice payload and returns a mock IRN/QR code string, illustrating integration-readiness without needing real government API credentials.
8. **Tamil interface for floor staff** — i18n (e.g. `next-intl`) covering at minimum the production supervisor's screens.

---

## Phase 14 — Deployment

**Goal:** Satisfy Section 7's "Deployability" and Section 8's "Live link or run command" deliverables.

### Tasks
1. **Finalize the Docker Compose setup** — `app`, `mongo`, `mongo-seed` services; a single `docker compose up` should boot a fully working, seeded system reachable at `localhost:3000`.
2. **Deploy a hosted demo** — Vercel for the Next.js app (set `MONGODB_URI` to an Atlas cluster in project env vars) is the fastest path; note Vercel's serverless functions need a connection-caching pattern for Mongoose (already built in Phase 0) to avoid connection-storming.
3. **Run the seed script once against the hosted Atlas database** post-deploy so the live link has the benchmark data loaded for evaluators to click through immediately.
4. **Document both paths (live link AND local run command) clearly in the README**, since the spec accepts either.
5. **Smoke-test the hosted deployment against the full benchmark scenario** one final time before submission — deployment environment differences (timezones, env vars, cold starts) are a common last-mile source of bugs.

### Deliverables for Phase 14
- A working public URL, and a verified single-command local run, both producing identical benchmark results.

---

## Phase 15 — Documentation & Demo Video

**Goal:** The four written/recorded deliverables from Section 8, each mapped directly to an evaluation criterion.

### Tasks
1. **README.md** covering: setup steps (both Docker and manual/local); stack choice and why (2–3 sentences per Section 7); a feature checklist against Section 6's Must/Should/Stretch tiers (checked off honestly); assumptions made (money as integer paisa, WAC valuation, per-run overhead allocation, GSTIN optional for unregistered retailers, etc.); known gaps; and the full benchmark results table with your actual numbers next to Section 5's expected numbers, explaining any differences.
2. **Design note (max 2 pages, PDF or Markdown)** — ER diagram (reuse Phase 1's), a short explanation of how stock/BOM consumption is computed (the ledger-based approach from Phase 1/4/5), and the costing/valuation method chosen (Phase 7) with its justification.
3. **Demo video (max 8 minutes)** — script it tightly to the Section 5 steps in order: (1) purchase, (2) production run with issued-vs-planned and the variance flags appearing, (3) salesman mobile order for Retailer A, (4) admin approval + invoice PDF + dispatch, (5) salesman B's order showing the shortage warning, (6) payment recording, (7) overhead entry and cost-per-packet display, (8) a quick tour of the reports screen with an export. Explicitly show both the mobile salesman view and the admin desktop view, as required.
4. **Test logins list** for each of the 5 roles, included in the README.
5. **Final commit-history pass** — squash only genuinely redundant WIP commits if needed, but ensure the history overall tells a real story of incremental work (explicitly scored; a single "final upload" commit is penalized).

### Deliverables for Phase 15
- All 5 items from Section 8 ("Deliverables") complete: repo link, README, design note, demo video link, live link/run command with test logins.

---

## Phase 16 — Interview Readiness

**Goal:** Section 9 states shortlisted applicants get a 30-minute interview: a live walkthrough, questions on design choices, and a **small change made on the spot** (their own example: "add a second pack size of 500 g sharing the same BOM"). Section 7 also states "you must understand every part of what you submit." Treat this as a deliverable in its own right, not an afterthought.

### Tasks
1. **Do a full solo dry-run walkthrough** of the entire benchmark scenario from a cold `docker compose up`, narrating out loud why each design decision was made — this is effectively a rehearsal of the interview itself.
2. **Rehearse the exact "add a 500 g pack size" change live**, start to finish (new `Product` row via the master UI, new `BOM` referencing the same raw materials at scaled quantities, a test production run) — since the spec names this exact example, treat it as a guaranteed question, not a hypothetical one. Confirm your `Product`/`BOM` schema from Phase 1 actually makes this a 2-minute UI task and not a code change.
3. **Prepare answers for the design choices most likely to be probed**: why MongoDB over a relational DB for a system with GST/money correctness needs; why integer paisa instead of a decimal library; why weighted-average over FIFO (or vice versa) for costing; why Mongo transactions were used where they were; how the ledger model prevents stock drift under concurrent writes.
4. **Re-read your own README and design note the day before** and make sure every assumption documented there can be explained and defended verbally — an undocumented-but-reasoned assumption is a known gap in Section 9's eyes only if you also can't explain it live.

### Deliverables for Phase 16
- A rehearsed, confident walkthrough of the benchmark and of the 500 g pack-size change, and talking points for the design-choice questions above.

---

## Appendix A — Suggested Repo Structure

```
.
├── docker-compose.yml
├── .env.example
├── README.md
├── docs/
│   └── design-note.md            # or design-note.pdf
├── scripts/
│   └── seed.ts
├── tests/
│   ├── unit/
│   └── integration/
└── src/
    ├── app/
    │   ├── (auth)/login/
    │   ├── (salesman)/            # mobile-first layout
    │   ├── (admin)/
    │   ├── (production)/
    │   ├── (accountant)/
    │   ├── (owner)/
    │   └── api/
    │       ├── auth/[...nextauth]/
    │       ├── products/
    │       ├── customers/
    │       ├── suppliers/
    │       ├── inventory-items/
    │       ├── bom/
    │       ├── purchases/
    │       ├── production-runs/
    │       ├── orders/
    │       ├── invoices/
    │       ├── dispatches/
    │       ├── payments/
    │       ├── reports/
    │       └── audit-logs/
    ├── components/                # shared shadcn-based components
    ├── lib/
    │   ├── db.ts
    │   ├── auth.ts
    │   ├── apiError.ts
    │   ├── units.ts               # unit conversion
    │   ├── money.ts               # integer-paisa helpers
    │   ├── gst.ts
    │   ├── costing.ts
    │   ├── variance.ts
    │   └── validation/            # Zod schemas
    └── models/                    # Mongoose schemas (one per collection in Phase 1)
```

## Appendix B — Suggested npm Package List

- `next`, `react`, `typescript`
- `mongoose`
- `next-auth`
- `bcrypt` (or `argon2`)
- `zod`, `react-hook-form`, `@hookform/resolvers`
- `tailwindcss`, `shadcn/ui` (Radix-based components), `lucide-react` (icons), `sonner` (toasts)
- `@react-pdf/renderer` (or `pdf-lib` / `puppeteer`) for PDF invoices/reports
- `exceljs` (or `xlsx`) for Excel export
- `date-fns` for date-range/ageing calculations
- `vitest` (or `jest`) + `mongodb-memory-server` for testing
- `tsx` or `ts-node` for running the seed script

---

## Appendix C — Evaluation Weight → Phase Mapping

Use this to prioritize if time runs short — build top-down, since benchmark correctness and production/inventory design alone are half the score.

| Criterion (Section 9) | Weight | Primarily built in |
| --- | --- | --- |
| Benchmark correctness | 30% | Phases 5, 6, 7, 11 |
| Production and inventory design | 20% | Phases 1, 4, 5 |
| Sales-to-invoice flow | 15% | Phase 6 |
| Data model and code quality | 15% | Phases 0, 1, 12 |
| Usability | 10% | Phases 3, 6 (mobile order screen), 9 |
| Reports and documentation | 10% | Phases 8, 15 |
| Stretch goals | up to +10% | Phase 13 (only after all the above work) |

**Reading this table correctly:** if you only have time for 70% of this plan, do Phases 0–8 and 11 completely before touching Phase 9, 10, 12, 13, or 16 — the weight table shows that correctness and the two loops dominate the score, not polish or extras.

---

## Appendix D — Rules & Constraints Checklist (Section 10)

These aren't features to build, but constraints to keep satisfying throughout every phase above — check this list again right before submission:

- [ ] Only Section 5's dummy data and your own invented data appear anywhere in the seed script, screenshots, or demo video — no real company or customer names, GSTINs, or figures.
- [ ] Every undocumented or unclear point in the problem statement has a corresponding written assumption in the README (Section 10: "Where something is unclear, make a reasonable assumption and write it down. Documented assumptions are part of what we evaluate").
- [ ] This was built and submitted as **individual work** — no team contributions, and nothing copied from another applicant's submission (Section 10's plagiarism rule disqualifies both sides of a match).
- [ ] Commit history shows real incremental work across phases, not a single "final upload" commit (Section 8, deliverable #1).
- [ ] You can explain and modify every part of what you submit live, unassisted (Section 7's closing requirement, exercised in Phase 16).

---

## Appendix E — Requirements Traceability Matrix

A line-by-line check that every requirement in the PDF is covered somewhere in this plan.

| PDF Section | Requirement | Covered in |
| --- | --- | --- |
| §2 | Sales loop: order → verification → invoice → dispatch → stock down → receivables | Phase 6 |
| §2 | Production loop: purchase → issue per BOM → run → stock up → variance/cost | Phases 4, 5, 7 |
| §2 | Both loops meet at finished-goods stock; feed monthly reports | Phases 1 (ledger), 8 |
| §2 | Tally/accounting software not required for daily work; export is optional extra | Phase 13 item 6 (stretch), explicitly not a dependency anywhere else |
| §3 | Salesman: mobile order entry, own orders/status, customer-wise sales | Phase 6 tasks 1 |
| §3 | Factory admin: receive orders, verify, invoice, dispatch, payments | Phase 6 tasks 2–7 |
| §3 | Production supervisor: raw-material receipts & issues, production runs, actual output/wastage | Phase 4 task 3, Phase 5 tasks 1–2 |
| §3 | Accountant/auditor: read-only monthly reports, export | Phase 8 task 1 |
| §3 | Owner: summary — orders, stock, variance, cost/packet, outstanding | Phase 9 |
| §3 | Role-based access as a hard requirement | Phase 2 |
| §4.1 | Salesman login, pick customer, add products/qty, submit | Phase 6 task 1 |
| §4.1 | Price from price list; customer-specific pricing optional | Phase 3 task 6 |
| §4.1 | No phone/WhatsApp step — direct submission | Phase 6 task 1 |
| §4.1 | Offline capture + sync ("strongly preferred") | Phase 13 task 1 (flagged as priority stretch) |
| §4.1 | Order status visibility + customer-wise sales for salesman | Phase 6 task 1 |
| §4.2 | Admin edit qty/price, approve/reject | Phase 6 task 2 |
| §4.2 | Stock-coverage check before approval | Phase 4 task 6, Phase 6 task 2 |
| §4.2 | GST invoice: GSTIN, HSN, taxable value, CGST/SGST/IGST, FY numbering | Phase 6 task 3 |
| §4.2 | Invoice PDF + WhatsApp/email share | Phase 6 tasks 4–5 |
| §4.2 | Dispatch reduces finished-goods stock; partial dispatch/returns optional | Phase 6 task 6 |
| §4.2 | Payments recorded, outstanding balance per customer | Phase 6 task 7 |
| §4.3 | BOM per product: standard qty/item + expected yield | Phase 1 task 7, Phase 3 task 5 |
| §4.3 | Production run: product, issued qty, expected vs actual output, wastage | Phase 5 task 1 |
| §4.3 | Auto stock movement on save (raw down, finished up) | Phase 5 task 2 |
| §4.3 | Planned vs actual variance, tolerance flagging (e.g. 3%) | Phase 5 task 3 |
| §4.3 | Correct unit conversion (kg/g/L/ml/piece/packet/carton) | Phase 1 task 4, Phase 5 task 6 |
| §4.4 | Separate always-current balances: raw, packaging, WIP (optional), finished goods | Phase 1 task 5, Phase 4 tasks 2/5/7 |
| §4.4 | opening + receipts − issues ± adjustments = closing | Phase 1 task 19, Phase 4 task 5 |
| §4.4 | Stock ledger with source-document traceability | Phase 1 (design principles), Phase 4 task 4 |
| §4.4 | Batch numbers & expiry (strong plus) | Phase 4 task 8 (stretch) |
| §4.5 | Raw material/packaging cost per run from purchase rates (method stated) | Phase 7 tasks 1–2 |
| §4.5 | Overheads (labour/power/gas) allocated by a stated rule | Phase 7 task 3 |
| §4.5 | Cost per packet + margin vs selling price | Phase 7 tasks 4–5 |
| §4.6 | Sales register, customer-wise & product-wise | Phase 8 task 2 |
| §4.6 | GST summary mapped toward GSTR-1/GSTR-3B | Phase 8 task 3 |
| §4.6 | Purchase register | Phase 8 task 4 |
| §4.6 | Stock summary & ledger (raw/packaging/finished) | Phase 8 task 5 |
| §4.6 | Production report: planned vs actual, yield, wastage | Phase 8 task 6 |
| §4.6 | Payments/collections, outstanding with ageing | Phase 8 task 7 |
| §4.6 | All reports filterable by date range, exportable to Excel/CSV and PDF | Phase 8 task 8 |
| §4.6 | Tally-compatible export (optional) | Phase 13 item 6 |
| §5 | Exact benchmark master data, steps, and results table | Phase 11 (entire phase) |
| §6 | Must-have scope list (8 items) | Phases 0–2, 3, 4, 5, 6, 8 |
| §6 | Should-have scope list (6 items) | Phases 4 (purchases), 6 (payments/outstanding), 7 (costing), 8 (GST summary), 5 (variance alerts), 9 (owner dashboard) |
| §6 | Stretch goals (8 items) | Phase 13 |
| §7 | Stack choice justified in README | Phase 15 task 1 |
| §7 | Real database, ledger-reconciled balances, no overwritten numbers | Phase 1 (design principles), Phase 10 task 2 |
| §7 | Correctness over polish; integer/decimal money, not floats | Phase 0 task 4 |
| §7 | Traceability of every stock movement to its source | Phase 1 (design principles), Phase 10 tasks 1–2 |
| §7 | Audit trail on edits; cancel via credit note, never delete | Phase 1 (design principles), Phase 6 task 9, Phase 10 tasks 1, 3 |
| §7 | Seed script reproducing Section 5 data | Phase 11 tasks 1, 4 |
| §7 | Deployability: hosted link or single local command | Phase 0 task 9, Phase 14 |
| §7 | "You must understand every part of what you submit" | Phase 16 |
| §8 | Source code with real commit history | Phase 0 task 8, Phase 15 task 5 |
| §8 | README (setup, stack rationale, scope checklist, assumptions, gaps, benchmark numbers) | Phase 15 task 1 |
| §8 | Design note (≤2 pages): ER diagram, stock/BOM computation, costing method | Phase 15 task 2 |
| §8 | Demo video (≤8 min), both mobile salesman and admin views, in benchmark order | Phase 15 task 3 |
| §8 | Live link or run command, test logins per role | Phase 2 task 7, Phase 14, Phase 15 task 4 |
| §8 | Work alone (individual submission) | Appendix D |
| §9 | Evaluation weighting | Appendix C |
| §9 | 30-min interview: live walkthrough, design questions, on-the-spot change (500 g pack size example) | Phase 16 |
| §10 | Reasonable, documented assumptions where the spec is unclear | Phase 15 task 1, Appendix D |
| §10 | Only Section 5 dummy data + invented data; no real data | Phase 11, Appendix D |
| §10 | No plagiarism; no team submissions | Appendix D |
| §10 | Code rights retained by applicant; panel may run/review it | Noted here for completeness — no build task needed |
