# Grainflow Design Note: System Architecture & Data Model

Grainflow is an order-to-audit operating system designed for small food manufacturing enterprises. It enforces strict separation of concerns across 5 roles, guarantees transaction-safe inventory movements, and delivers end-to-end traceability from raw procurement to GST invoice reconciliation.

---

## 1. Entity-Relationship Model (Phase 1)

The persistent architecture separates master specifications (`Product`, `BOM`, `InventoryItem`) from transactional financial documents (`Order`, `Invoice`, `Purchase`, `ProductionRun`) and the immutable audit/ledger trail.

```mermaid
erDiagram
    User ||--o{ Order : places
    User ||--o{ AuditLog : performs
    User ||--o{ Visit : logs
    Customer ||--o{ Order : receives
    Customer ||--o{ Invoice : billed
    Customer ||--o{ Payment : pays
    Customer ||--o{ PriceListEntry : has
    Customer ||--o{ Visit : visited_at
    Supplier ||--o{ Purchase : supplies
    InventoryItem ||--o{ BOM : consumed_by
    InventoryItem ||--o{ Purchase : received_in
    InventoryItem ||--o{ StockLedgerEntry : tracked_by
    InventoryItem ||--o{ StockBatch : batched_as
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

---

## 2. Stock & BOM Consumption Engine (Phases 1, 4 & 5)

Per Section 7's core mandate, **no mutable "current stock" quantity exists as a primary source of truth**. Inventory is architected as an append-only, double-entry style stock ledger:

1. **Immutable Ledger (`StockLedgerEntry`):** Every physical stock change creates an immutable document recording `itemId`, `itemKind` (`raw_material | packaging | finished_good`), `direction` (`in | out`), `qtyBase`, `ratePaisaPerBaseUnit`, `sourceType`, and `sourceId`.
2. **Deterministic Balance Computation:**
   $$\text{Closing Balance} = \text{Opening Balance} + \sum(\text{Incoming } \text{qtyBase}) - \sum(\text{Outgoing } \text{qtyBase})$$
   `StockBalance` serves purely as a rebuildable read model for high-frequency queries. It is never directly updated by hand or API writes; `POST /api/stock/reconcile` can completely regenerate it from the underlying ledger at any time.
3. **Atomic BOM Issue and Production Run:**
   - When a production supervisor records a run for a product, the active `BOM` is snapshotted.
   - The user inputs the actual materials consumed and actual good finished packets produced.
   - Inside a single MongoDB multi-document transaction (`withTransaction`):
     - Outbound (`out`) ledger entries are created for each consumed raw material and packaging component at actual issue quantities.
     - An inbound (`in`) finished-goods ledger entry is created for actual output packets with newly generated batch metadata.
     - Yield variance and component consumption variances are calculated against the BOM standard:
       $$\text{Variance \%} = \frac{\text{Actual} - \text{Planned}}{\text{Planned}} \times 100$$
       Variances exceeding tolerance (default $\pm 3\%$) are flagged in a dedicated supervisor queue.
4. **No Held-Open WIP State:** Rather than introducing a complex, intermediate work-in-progress state prone to stranded balances, manufacturing runs execute atomically in one session (raw materials issued $\rightarrow$ finished goods received).
5. **Traceability & Negative Stock Protection:** Outbound stock movements are rejected if they would cause the calculated closing balance to drop below zero. Multi-document operations acquire a serialized `StockLock` to guarantee that concurrent sales approvals cannot double-allocate the same finished stock.

---

## 3. Costing & Valuation Method Chosen (Phase 7)

### Chosen Valuation Method: Weighted Average Costing (WAC) with Sub-Paisa Precision

Inventory valuation uses **Weighted Average Cost (WAC)** rather than standard costing or FIFO:

* **Why WAC over FIFO?** In bulk food manufacturing (grain, flour, cooking oil, spices), ingredients are physically commingled in storage silos and vats. Tracking discrete FIFO lots for continuous liquids and bulk grains introduces artificial accounting complexity without operational reality. WAC reflects true smoothed procurement costs.
* **Why WAC over Standard Costing?** Standard costing relies on arbitrary cost assumptions that mask market price volatility. WAC computes exact historical acquisition costs from real supplier receipts.

### Precision & Snapshot Mechanics
* Every incoming purchase recomputes the inventory item's WAC:
  $$\text{WAC}_{\text{new}} = \frac{(\text{Existing Qty} \times \text{Existing WAC}) + (\text{Incoming Qty} \times \text{Purchase Rate})}{\text{Existing Qty} + \text{Incoming Qty}}$$
* To eliminate integer division truncation errors during component consumption, rates are maintained at a sub-paisa scale ($10,000 \times \text{paisa}$). For example, a purchase of flour at ₹45.00/kg blended with ₹42.00/kg opening stock yields exactly ₹43.125/kg. Issuing 40 kg costs exactly ₹1,725.00 with zero floating-point error.
* **Run Cost Snapshot:** When a run posts, component WACs are snapshotted onto the `ProductionRun` document. Subsequent purchases or price fluctuations never alter the recorded historical cost of previously completed batches.

### Unit Costing & Direct Overhead Allocation Rule
* Direct overheads (contract labour wages, electricity, gas cylinders, diesel) are allocated directly to individual production runs and stored as integer-paisa `Overhead` records.
* **Cost per Packet Formula:**
  $$\text{Cost per Packet} = \frac{\text{Raw Material Cost} + \text{Packaging Cost} + \sum(\text{Direct Overheads})}{\text{Actual Good Output Quantity}}$$
* **Margin Calculation:**
  $$\text{Margin per Packet} = \text{Selling Price} - \text{Cost per Packet}$$
  $$\text{Margin \%} = \frac{\text{Margin per Packet}}{\text{Selling Price}} \times 100$$
  This gives the factory owner a transparent, auditable breakdown of gross margin per SKU.

---

## 4. Section 7 Technical Compliance Summary

| Requirement | Implementation Detail |
| --- | --- |
| **Real Database** | MongoDB 7.0 via Mongoose models; all dropdowns and calculations query live collections with zero demo mocking. |
| **Correctness over Polish** | Integer-paisa arithmetic throughout; base units ($g$, $ml$, $pcs$); multi-document Mongo transactions prevent stock drift. |
| **Source Traceability** | Every ledger row stores `sourceType` and `sourceId`, resolving to exact Purchases, Production Runs, or Invoices. |
| **Soft-Cancellation & Audit** | Invoices cancel via `CreditNote` and `dispatch_return` ledger entries; Mongoose middleware logs before/after diffs in `AuditLog`. |
| **Guided AI Operations** | Contextual chatbot uses validated `FormCard` dialogs and role-scoped tools, routing writes through the same transactional domain services. |
