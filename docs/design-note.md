# Design Note — Grainflow Phases 1–2

## Scope

Phase 1 defines the persistent model and correctness layer for an order-to-audit system. Phase 2 adds credentials authentication, role-based access and role-specific route groups. The UI is intentionally data-driven: it renders records returned by APIs and does not contain business or demo data. Factory profile values, users, masters, stock movements and financial documents are all stored in MongoDB.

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

Core collections: `User`, `Customer`, `Supplier`, `InventoryItem`, `Product`, `BOM`, `StockLedgerEntry`, `Purchase`, `ProductionRun`, `Order`, `Invoice`, `Dispatch`, `Payment`, `Overhead`, `AuditLog`, `Counter`.

Supporting collections: `StockLock`, `StockBalance`, `CreditNote`, `ReversalEntry`, `PriceListEntry`, `Setting`.

## Stock and traceability

`StockLedgerEntry` is the only source of truth for stock. Each row stores `itemId`, `itemKind`, `direction`, `qtyBase`, `ratePaisaPerBaseUnit`, `sourceType`, `sourceId`, `createdAt` and `createdBy`. Closing balance is calculated from entries:

`closing = opening + SUM(incoming qtyBase) - SUM(outgoing qtyBase)`

`StockBalance` is a rebuildable read model used for fast queries. `npm run reconcile:stock` and `POST /api/stock/reconcile` rebuild it entirely from the ledger and report mismatches. No screen or service hand-edits a balance.

Stock-sensitive workflows acquire a `StockLock`, verify coverage, and then write ledger entries inside a Mongo transaction. This prevents two concurrent approvals or dispatches from double-booking the same packets. Outbound movements that would create a negative balance are rejected.

Examples of `sourceType` values are `purchase`, `production_issue`, `production_output`, `dispatch`, `dispatch_return`, `adjustment`, `reversal` and `opening_balance`. Every movement can therefore be traced back to the document that caused it.

## Units and quantities

All quantities are stored in the item's smallest base unit: grams, millilitres, pieces or packets. `src/lib/units.ts` is the single conversion boundary. It handles kg→g, L→ml and carton→piece conversions from item configuration, including non-integer inputs such as `10.5 L = 10500 ml`.

Products remain separate from BOMs. A new pack size can be created as a new `Product` with its own `BOM` version that references the same inventory items. Historical runs persist the BOM id used and snapshot quantities, so later BOM edits do not rewrite history.

## Production and WIP

There is no separate WIP collection. Posting a production run is one transaction that:

1. Validates and snapshots the active BOM.
2. Posts outbound entries for actual raw and packaging issues.
3. Posts an inbound finished-goods entry for actual output.
4. Stores planned and actual quantities, wastage, variance flags and cost snapshots.

This matches the benchmark's atomic issue-and-output model. A posted run cannot be edited in place; reversing it creates offsetting ledger entries and `ReversalEntry` records, marks the original run cancelled, and leaves a new corrected run as a separate document.

## Money, valuation and GST

Money is stored as integer paisa. All arithmetic happens in paisa and the UI divides by 100 only for display.

GST is computed per invoice line. If `customer.state` equals factory `homeState`, the tax is split into CGST and SGST; otherwise IGST is applied. `Counter` uses an atomic increment keyed by Indian financial year, producing invoice numbers such as `INV/2026-27/0001`.

Inventory valuation uses weighted average cost. Every purchase recomputes `weightedAverageCostPaisa` from the previous quantity/value and the incoming quantity/rate. Production runs snapshot the issue-time WAC so historical cost does not drift when later purchases change the average.

Overheads are entered directly against production runs in Phase 1. At larger scale, monthly overheads would require an allocation key, such as packets produced that month; that rule is intentionally deferred with the rest of Phase 7.

## Audit and cancellation

`src/lib/audit.ts` attaches Mongoose middleware to application models. Creates, updates and soft cancellations write `AuditLog` documents containing collection name, document id, action, actor id, timestamp, and before/after snapshots. `passwordHash` is stripped from serialized audit data.

Invoices and production runs are never hard-deleted. Invoice cancellation creates a `CreditNote` plus reversal entries; production-run reversal creates a `ReversalEntry` plus offsetting entries. Reports can later exclude cancelled records while the audit trail preserves them.

## Authentication and role enforcement

Authentication uses NextAuth.js with the Credentials provider. Users sign in with email or username plus password. `verifyPassword` uses bcrypt and also accepts legacy scrypt hashes for databases created during Phase 1 development. Sessions are JWT-based, expire after 8 hours, and carry `id` and `role` through NextAuth callbacks.

Role permissions are centralized in `src/lib/rbac.ts` as a permission-to-role matrix. Enforcement is layered:

1. Middleware redirects unauthenticated page requests to `/login` and role-mismatched requests to `/forbidden`.
2. Server layouts and pages call `requirePageAccess(pathname)` before rendering role-group or record workspaces.
3. API route handlers call `requireApiAccess(permission)` and derive the audit actor from the authenticated session. Client-supplied `x-user-id` and `createdBy` fields are ignored.
4. UI controls are hidden unless `canAccess(role, permission)` allows the matching create, update, delete or special action.

Role-specific route groups exist for salesman, admin, production, accountant and owner. Each has its own navigation shell and live home screen. Salesmen are additionally row-scoped to their `salesmanId` and `assignedCustomers`. Owners have read-only oversight across operational screens.

No credentials are hardcoded. `npm run bootstrap:users` reads an operator-supplied JSON file from `BOOTSTRAP_USERS_JSON`, hashes each password with bcrypt, and upserts users by email or username. Test logins are defined by that external file, not by the repository.

## Current limitations

Seed data, benchmark scripts, PDF generation, report exports and deployment are later phases and are not represented as completed here.
