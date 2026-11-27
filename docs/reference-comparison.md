# ManuFlow Reference Comparison

## Summary

The reference at [manu-flow-ten.vercel.app/dashboard/admin/](https://manu-flow-ten.vercel.app/dashboard/admin/) was inspected in the VS Code browser agent on 26 November 2026. Its most directly reusable onboarding feature was a login-page demo workstation picker: visitors select a persona, see that persona's account details, then either autofill the form or sign in with one action.

Grainflow already has a mature role-scoped operations app: five application roles, protected pages and APIs, separate role dashboards, a configurable workspace shell, stock and production workflows, GST invoicing, reports, and audit history. The primary verified gap was not role-based access itself; it was making those roles easy to preview without manually entering credentials. That gap is implemented below with production safeguards.

## What was observed in the reference

### Sign-in

- The requested admin URL redirected to a dedicated sign-in page.
- The page showed standard username/password sign-in, a password visibility control, a workstation-remember checkbox, and protected-session copy.
- A “Multi-Persona Demo Workstations” section provided six selectable roles: Owner, Admin, Sales, Production, Finance, and Auditor.
- Changing the selected role updated the account identifier and a short description of that persona.
- The selected account's username and password were visible, with separate “One-Click Sign In” and “Autofill Selected Credentials” actions.
- Selecting Admin and using one-click sign-in opened the admin workspace. The demo credentials shown by the reference were not copied into Grainflow or this report.

### Admin workspace

The signed-in reference dashboard presented a personalized admin welcome, shortcut links to KPIs, sales, approvals, production, stock, and GST, plus an end-to-end lifecycle navigator. The lifecycle links covered sales order, approval, invoice, materials, production, quality/scrap, finished goods, dispatch, collections, and audit. Below that it included an administrator command center, staff directory, role-segregation/security signals, a recent audit stream, and operational subsystem links.

This comparison records visible behavior and page content, not an audit of the reference application's underlying authorization, data correctness, or security.

## Grainflow comparison

| Area | Grainflow before this change | Reference difference | Decision |
|---|---|---|---|
| Sign-in credentials | Email or username and password; password visibility toggle | Same basic flow, plus demo persona picker | Keep the existing credentials flow |
| Persona preview | Roles exist in the application, but the login page did not expose role choices | Six selectable demo personas | Add a picker backed by the local benchmark seed |
| Fast demo entry | Manual credential entry and submit | Separate autofill and one-click actions | Add both actions and reuse NextAuth credentials authentication |
| Role-specific post-login | Role homes and callback URL handling already exist | One-click routes to the selected account's authenticated dashboard | Preserve Grainflow's existing role redirect and callback URL behavior |
| Permission boundaries | Shared role/permission definitions, protected routes and API checks | Dashboard displays role-boundary/security panels | No new authorization model needed; retain the existing checks |
| Admin overview | Role-specific live metrics, recent orders, stock, production variance, audit activity, and workspace links | Reference adds a single lifecycle navigator and prominent staff/security directory views | Existing coverage is substantial; treat the consolidated lifecycle rail as a future UX improvement, not a missing backend feature |
| Owner oversight | Dedicated read-only owner dashboard with orders, balances, flagged runs, costs, and receivables | Reference owner persona is one of its demo choices | Already present; do not duplicate it |
| Session duration | Grainflow JWT sessions expire after eight hours | Reference offered “Remember this workstation” | Not copied: extending persistence needs a separate security decision and session policy |
| Role catalog | Salesman, Admin, Production, Accountant, Owner | Reference labels Finance and Auditor separately | Keep Grainflow's permission model; Accountant already has read-only audit/report access, and adding a new Auditor role would affect RBAC and is not required for demo access |
| Operations | Database-backed manufacturing, stock ledger, production, sales, GST, reports and audit workflows | Reference exposes many workflows via a lifecycle navigator | Core workflows already exist; prioritize discoverability over reimplementing domain features |

## Implemented

### Demo workstations

The login page now derives its demo personas from `scripts/data/benchmark.json`, so labels and identifiers stay aligned with the accounts created by `npm run seed`. The fixture's six accounts produce five distinct roles; both sales territories remain separately selectable.

For the selected persona, the page displays the account email, seeded user's name, role/territory, and a short description. “Autofill credentials” copies the selected demo credentials into the existing form. “One-click sign in” submits the same credentials through the existing NextAuth credentials provider and follows the existing callback URL or role-home redirect.

### Availability and credential safety

- Local development shows the panel by default to make the seeded evaluator walkthrough usable.
- Production hides the panel unless `DEMO_LOGIN_ENABLED=true` **and** `DEMO_LOGIN_PASSWORD` is set.
- In production, the dedicated `DEMO_LOGIN_PASSWORD` is required; the UI never falls back to the fixture's published test password or `SEED_PASSWORD`.
- In local development, password selection follows `DEMO_LOGIN_PASSWORD`, then `SEED_PASSWORD`, then the benchmark fixture default. The displayed value must match the password used to seed the local database.
- Demo credentials are intentionally visible to users who can reach the login screen. Production opt-in should only use isolated demo accounts, a separate demo database, and non-sensitive sample data.
- This is a convenience for the seeded demo, not a replacement for provisioning real staff accounts. The regular login remains available when the demo panel is hidden.

## Deferred opportunities

1. **Unified lifecycle view:** consider a compact, live stage navigator on the admin dashboard, with each stage sourced from existing orders, invoices, stock, production and collection data. Define stage semantics and empty/blocked states before implementation; do not hardcode the reference's counts or labels as business truth.
2. **Staff and governance overview:** the current Users workspace and audit viewer already provide the underlying functions. A future admin summary could surface account status, role assignment and recent audit events, while preserving existing permission checks and avoiding password exposure.
3. **Remembered workstation:** decide whether this means a longer authentication session, a trusted-device marker, or only a remembered email. Do not silently lengthen the current eight-hour session.
4. **Auditor persona:** only add a separate role if the product requires a permission boundary distinct from Accountant. A display-only login choice without server-side RBAC changes would be misleading.

## Verification checklist

- [x] Opened the reference using the VS Code browser agent.
- [x] Selected a reference role and verified its account/description changed.
- [x] Used the reference one-click action and reached the requested admin workspace.
- [x] Compared the login flow against Grainflow's login component, authentication provider, role navigation, and dashboard code.
- [x] Verified local role selection and autofill against a seeded development database.
- [x] Verified one-click login reached the selected salesperson's role dashboard.
- [x] Verified the production build hides demo access by default and shows it only when both production settings are supplied.

## Expanded review of the reference workspace

### Scope and limits

On 26 November 2026, the reference was revisited in the VS Code browser agent. In addition to the admin overview and sales-order directory, the review covered visible create-order/invoice/dispatch pages, production overview/work orders/variance reports, inventory and procurement, purchase orders, goods-receipt notes, stock adjustments, finance/payment/receivables/GST reports, master data/BOM, staff directory/profile, the admin portal, and audit pages.

The comparison is based on the public UI and sample records. ManuFlow's private source, database schema, permission enforcement and backend behavior were not inspected. A feature not visible in those pages is described as “not verified,” not as proof that ManuFlow lacks it. Sample data and staff details are intentionally excluded.

### Capability comparison

| Capability | ManuFlow UI observed | Grainflow status | Finding |
| --- | --- | --- | --- |
| Demo sign-in | Six demo personas with account details, autofill and one-click entry | Implemented | Grainflow now exposes six demo choices backed by its benchmark seed, representing five roles and two sales territories. Production remains opt-in and uses a separate demo password. |
| Role dashboards | Admin, Owner and Auditor-specific overview routes, plus domain navigation for sales, production and finance | Partial | Grainflow has five server-enforced roles and role dashboards. Its Accountant can read audit history, but there is no separate Auditor role; role-specific dashboards do not consolidate every workflow into one live navigator. |
| Sales orders and approval | Searchable order register, order creation, approval queue and status filters | Implemented | Grainflow supports salesman-scoped order submission, admin approval/rejection, stock coverage checks and invoice generation. |
| GST invoices and collections | Invoice directory, tax split, payment statuses, payment vouchers and receivables ageing | Implemented | Grainflow has GST calculations, generated invoice PDFs, partial dispatch and payments, outstanding balances, cancellation/credit notes and report exports. |
| Dispatch operations | Separate dispatch register, shortage view and visible transport/waybill fields | Partial | Grainflow has dispatch documents, partial shipments, stock deductions/returns and invoice traceability. The report catalog does not expose an equivalent dedicated delivery-shortage register. |
| Procurement | Purchase-order states from draft through receipt, plus a separate GRN registry | Missing as a matching workflow | Grainflow's purchase records represent received supplier lines and post to the ledger; no separate PO approval and GRN verification lifecycle was found. |
| Inventory assurance | Stock summary/ledger, raw/packaging/finished goods, receipts, damaged-stock adjustments and physical counts | Partial | Grainflow has a source-linked stock ledger, reconciliation, low-stock alerts and batch/expiry/FEFO controls. It lacks dedicated receiving QC and physical-count/audit screens comparable to those observed. |
| Production | BOM formulations, work-order registry, production execution, yield/variance reports | Mostly implemented; lifecycle is simpler | Grainflow has BOM-driven runs, planned-versus-actual consumption, yield variance, wastage, costing and immutable posting/reversal. Its stored run states are `draft`, `posted` and `cancelled`, rather than the observed planned/in-progress/completed work-order lifecycle. |
| Finance and reports | Sales register, GST monthly summary, purchase/stock/production reports, payment and dispatch reports | Mostly implemented | Grainflow provides sales, GST, purchases, stock, production and payments/ageing reports with shared CSV/Excel/PDF exports. The dedicated dispatch-shortage reporting surface remains a gap. |
| Master data | Product, customer, supplier, raw/packaging material, BOM and profile screens | Implemented in core | Grainflow has database-backed product/customer/supplier/inventory/BOM/price-list workspaces and factory settings. |
| Staff and access | Employee directory, role mappings, sessions, permissions/admin portal | Partial | Grainflow has user administration and centralized server-side RBAC for five roles, but not a separately editable permission matrix or Auditor role. |
| Audit | Chronological operations log described in the UI as tamper-evident | Partial | Grainflow has append-only application audit records with field-level diffs and source traceability. The inspected audit model does not implement a cryptographic hash chain or independent tamper verification. |
| Workstation profile | Self-service profile page for department/contact details | Not present as a dedicated screen | Grainflow's account menu shows account/role and theme controls; user contact/profile editing is not a prominent separate workspace. This is a lower-priority convenience, not a workflow blocker. |

### Priority roadmap

1. **Procurement and receipt control.** Add a `PurchaseOrder` lifecycle with draft/submitted/approved/partially-received/received/cancelled states. Add a `GoodsReceipt` that references its PO, permits partial receipt, stores batch/expiry, records inspection outcome, and posts only accepted quantities to `StockLedgerEntry` in one transaction. Cover duplicate receipts, over-receipt, cancellation and reversal with integration tests.
2. **Quality and physical-count controls.** Model inspections and count sessions as explicit records. Keep rejected/held stock unavailable for FEFO; post approved write-offs and count differences as audited ledger adjustments rather than changing `StockBalance` directly.
3. **Dispatch visibility.** Add an operator-facing dispatch register/shortage report linked to existing invoices and dispatches; only add carrier, vehicle or waybill fields that the business actually uses.
4. **Live lifecycle navigator.** Compose existing domain services into an admin overview for order, approval, invoice, material receipt, production, quality, finished stock, dispatch, payment and audit. Each stage needs a source query, clear zero/blocked states and a link to the underlying record.
5. **Governance decisions.** Add a separate Auditor role only after documenting its exact permissions. Decide separately whether users need self-service profile editing and whether audit proof needs cryptographic verification. Do not display a “tamper-proof” claim without a verifiable implementation.

### Grainflow capabilities to preserve

The reviewed public pages do not verify whether ManuFlow has the following capabilities; they are Grainflow strengths, not claims about the reference application's absence:

- Offline order capture and idempotent synchronization.
- Batch/expiry-aware stock allocation using FEFO.
- GPS-stamped salesman visits.
- Tally-compatible export and mock e-Invoice/e-Way Bill payload generation.
- Tamil production-floor UI.
- Weighted-average material costing, direct overhead allocation, transactional stock posting and automated workflow tests.

The most important distinction is therefore not “ManuFlow has everything Grainflow lacks.” Grainflow already implements most core sales, finance, production, stock, reporting and governance tasks. Its clearest operational opportunity is to add a controlled PO/GRN/inspection path and make the existing end-to-end trace easier to discover.
