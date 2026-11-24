# Grainflow

Grainflow is an order-to-audit operating system for a small food manufacturer. Phases 1 and 2 from `IMPLEMENTATION_PLAN.md` are implemented: the full MongoDB data model, transaction-safe domain services, validated APIs, audit trail, reconciliation tooling, credentials authentication, role-based access control, and a product-style workspace UI driven entirely by live database data.

## Run locally

1. Start MongoDB locally or create a MongoDB Atlas cluster.
2. Copy `.env.example` to `.env.local` and set `MONGODB_URI`, `NEXTAUTH_SECRET` and `NEXTAUTH_URL`.
3. Install and run:

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. You will be redirected to `/login`.

The application intentionally ships with no users, credentials or business records. Create an operator-supplied bootstrap file outside source control, point `BOOTSTRAP_USERS_JSON` at it, and run:

```bash
npm run bootstrap:users
```

Each object in the JSON array must contain `name`, `email`, `password` and `role`, and may contain `username` and `territory`. Valid roles are `salesman`, `admin`, `production`, `accountant` and `owner`. The script hashes passwords with bcrypt, upserts users by email/username, and prints only identifiers and roles — never passwords. The file can include one user per role to create the Phase 2 test logins; the credentials are whatever you supplied, so nothing demo-like is hardcoded.

After signing in, create the factory profile in **Settings**, then add products, customers, suppliers, inventory items, BOMs and transactions through the workspace. All dropdowns and tables load from MongoDB APIs.

## Stack and architecture

- **Next.js App Router + TypeScript** for server routes and UI.
- **MongoDB + Mongoose** as the single source of truth.
- **Zod** for every API input.
- **NextAuth.js Credentials provider** with JWT sessions and bcrypt password verification.
- **Role-based access control** enforced in middleware, server layouts, pages and API route handlers.
- **Mongoose middleware** for automatic audit logs.
- **MongoDB transactions** for purchase, production, approval, dispatch, payment and cancellation workflows.
- **Integer paisa** for money and integer base units for quantity.
- **Lucide React** for icons and hand-written CSS for the responsive product UI.

## Authentication and roles

| Role | Home | Access summary |
| --- | --- | --- |
| Salesman | `/salesman` | Customers assigned to the user, products, orders, stock availability |
| Admin | `/admin` | Full master data, order approval/rejection, users, settings, finance and audit |
| Production | `/production` | Purchases, production runs, BOM, inventory items, stock, reversals and reconciliation |
| Accountant | `/accountant` | Invoices, payments, overheads, orders, stock valuation and audit trail |
| Owner | `/owner` | Read-only oversight across the full operation |

Role permissions are centralized in `src/lib/rbac.ts`. Middleware protects page routes, server layouts call `requirePageAccess`, and every API handler calls `requireApiAccess` with a permission key. API writes derive the actor id from the authenticated session; `x-user-id` and `createdBy` request values are no longer trusted.

Salesmen only see orders where `salesmanId` matches their session user and customers assigned to them. Other roles receive permission-scoped resource access. Sessions expire after 8 hours and sign-out is available in every shell.

## Product workspace

| Area | Route | Purpose |
| --- | --- | --- |
| Login | `/login` | Credentials sign-in with role-based redirect |
| Forbidden | `/forbidden` | Shown when a signed-in user lacks role access |
| Role homes | `/salesman`, `/admin`, `/production`, `/accountant`, `/owner` | Role-scoped live dashboards |
| Dashboard | `/` | Full live order, stock, production, invoice and receivable metrics |
| Records | `/records/[resource]` | Validated CRUD workspace; actions are hidden unless permitted |
| Stock | `/stock` | Ledger, balances, low-stock view and permission-gated reconciliation |
| Settings | `/settings` | Factory profile and GST home state; read-only for non-admins |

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
| POST | `/api/orders/:id/approve` | Stock-checked approval and GST invoice generation |
| POST | `/api/orders/:id/reject` | Reject a submitted order |
| POST | `/api/production-runs/:id/reverse` | Soft-cancel a posted run and post reversing entries |
| POST | `/api/invoices/:id/cancel` | Soft-cancel an invoice with credit note and reversal entries |
| GET/PUT | `/api/settings` | Factory settings stored as key/value documents |
| GET | `/api/dashboard` | Dashboard metrics and counters |
| GET | `/api/stock/summary` | Current balances derived from ledger entries |
| GET | `/api/stock/ledger` | Ledger rows with calculated opening/closing balance |
| POST | `/api/stock/reconcile` | Rebuild the `StockBalance` read model from the ledger |

Supported generic resources are `users`, `products`, `customers`, `suppliers`, `inventory-items`, `bom`, `purchases`, `production-runs`, `orders`, `invoices`, `dispatches`, `payments`, `overheads`, `audit-logs`, `stock-ledger`, `stock-balances`, `credit-notes`, `reversal-entries` and `price-list`.

## Data integrity decisions

- Money is stored as integer paisa fields and only divided by 100 for display.
- Quantities are stored in each item's smallest base unit; conversion is centralized in `src/lib/units.ts`.
- Stock is ledger-first. `StockBalance` is only a rebuildable read model, never a hand-edited source of truth.
- Every ledger entry carries `sourceType` and `sourceId` pointing at the purchase, production run, dispatch, adjustment or reversal that caused it.
- Outbound stock movements are rejected when they would make the closing balance negative.
- `StockLock` serializes stock-sensitive operations; all multi-document writes run inside Mongo transactions.
- Financial documents are soft-cancelled, not deleted. Cancellations create `CreditNote` and `ReversalEntry` documents.
- Every create, update and cancellation is captured by `AuditLog` with before/after snapshots; password hashes are excluded.
- Authenticated user identity overwrites client-supplied actor fields before writes reach services or audit logs.
- Invoice numbers are financial-year-scoped and generated from an atomic `Counter` increment.
- GST uses integer paisa arithmetic and switches between CGST+SGST and IGST using customer state versus factory home state.
- There is no separate WIP collection: a production run atomically issues inputs and posts finished-goods output in one transaction.
- Valuation uses weighted average cost; overheads are entered directly against production runs.

## Scripts

```bash
npm run dev              # Start the development server
npm run build            # Production build
npm run typecheck        # TypeScript validation
npm test                 # Unit tests for units, money, GST, variance, costing, FY and passwords
npm run reconcile:stock  # Rebuild StockBalance from StockLedgerEntry
npm run bootstrap:users  # Upsert operator-provided users with bcrypt passwords
```

## Collections

`User`, `Customer`, `Supplier`, `InventoryItem`, `Product`, `BOM`, `StockLedgerEntry`, `Purchase`, `ProductionRun`, `Order`, `Invoice`, `Dispatch`, `Payment`, `Overhead`, `AuditLog`, `Counter`, `StockLock`, `StockBalance`, `CreditNote`, `ReversalEntry`, `PriceListEntry` and `Setting` are defined in `src/models/index.ts`.

See `docs/design-note.md` for the ER diagram and design rationale.

## Current scope boundary

Implemented: Phases 1 and 2 — data model, correctness tooling, API validation, audit trail, transactional services, reconciliation, credentials authentication, role enforcement, role-specific route groups and a live product workspace.

Not implemented yet: Phase 11 seed/benchmark script, PDF invoice generation, report exports and deployment.

Do not expose the app publicly until `NEXTAUTH_SECRET` is a strong secret, the bootstrap account set is reviewed, and HTTPS is configured.
