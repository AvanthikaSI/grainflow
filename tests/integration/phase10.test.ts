import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { withActor } from "@/src/lib/audit";
import { connectDB } from "@/src/lib/db";
import { getClosingBalance, postStockMovement } from "@/src/lib/ledger";
import { verifyAllLedgerTraceability } from "@/src/lib/traceability";
import {
  AuditLog,
  BOM,
  CreditNote,
  Customer,
  Dispatch,
  InventoryItem,
  Invoice,
  Order,
  Product,
  ProductionRun,
  Purchase,
  ReversalEntry,
  Setting,
  StockLedgerEntry,
  StockLock,
  Supplier,
  User,
} from "@/src/models";
import { createProductionRun, reverseProductionRun } from "@/src/services/production.service";
import { createPurchase } from "@/src/services/purchase.service";
import { getReportPayload } from "@/src/services/reports.service";
import { approveOrder, cancelInvoice, createOrder, dispatchInvoice } from "@/src/services/sales.service";

const testUri = process.env.TEST_MONGODB_URI;
const databaseName = (() => {
  if (!testUri) return "";
  try {
    return decodeURIComponent(new URL(testUri).pathname.replace(/^\//, ""));
  } catch {
    return "";
  }
})();

if (testUri && !/(test|ci)/i.test(databaseName)) {
  throw new Error("TEST_MONGODB_URI must point at a database whose name contains 'test' or 'ci'");
}

const integration = testUri ? describe : describe.skip;
const fullRange = { from: new Date("2020-01-01T00:00:00.000Z"), to: new Date("2035-01-01T00:00:00.000Z") };

async function clearDatabase() {
  const collections = await mongoose.connection.db?.collections();
  await Promise.all((collections ?? []).map((collection) => collection.deleteMany({})));
}

async function seedStockAndMasters() {
  const suffix = new mongoose.Types.ObjectId().toString();
  const admin = await User.create({ name: "Audit Admin", email: `admin-${suffix}@example.test`, passwordHash: "test-hash", role: "admin" });
  const salesman = await User.create({ name: "Test Salesman", email: `sales-${suffix}@example.test`, passwordHash: "test-hash", role: "salesman" });
  const customer = await Customer.create({ name: "Traceability Retail", type: "retailer", state: "Maharashtra", isActive: true });
  const supplier = await Supplier.create({ name: "Traceability Supplier", state: "Maharashtra", isActive: true });
  const raw = await InventoryItem.create({ name: "Raw Input", category: "raw_material", baseUnit: "g", unitsPerCarton: 1000, weightedAverageCostPaisa: 0, isActive: true });
  const packaging = await InventoryItem.create({ name: "Pack Pouch", category: "packaging", baseUnit: "piece", unitsPerCarton: 100, weightedAverageCostPaisa: 0, isActive: true });
  const product = await Product.create({
    name: "Traceability Pack",
    sku: `TRACE-${suffix.slice(-8)}`,
    packSize: { value: 100, unit: "g" },
    cartonSize: 10,
    hsnCode: "1904",
    gstRate: 5,
    sellingPricePaisa: 5000,
    isActive: true,
  });
  await BOM.create({
    productId: product._id,
    batchExpectedOutputQty: 100,
    lines: [
      { itemId: raw._id, itemName: raw.name, qtyPerBatch: 1000, unit: "g" },
      { itemId: packaging._id, itemName: packaging.name, qtyPerBatch: 100, unit: "piece" },
    ],
    tolerancePct: 3,
    version: 1,
    effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
    isActive: true,
  });
  await Setting.create({ key: "homeState", value: "Maharashtra" });
  await StockLock.create({ itemId: product._id, reservedBaseQty: 0, version: 0 });

  const adminId = admin._id.toString();
  const purchase = await withActor(adminId, () => createPurchase({
    supplierId: supplier._id.toString(),
    lines: [
      { itemId: raw._id.toString(), qty: 10, unit: "kg", ratePaisa: 10000 },
      { itemId: packaging._id.toString(), qty: 1000, unit: "piece", ratePaisa: 100 },
    ],
    purchaseDate: new Date(),
    status: "posted",
  }, adminId));

  const run = await withActor(adminId, () => createProductionRun({
    productId: product._id.toString(),
    runDate: new Date(),
    issuedLines: [
      { itemId: raw._id.toString(), qty: 1, unit: "kg" },
      { itemId: packaging._id.toString(), qty: 100, unit: "piece" },
    ],
    actualOutputQty: 100,
    overheads: [{ type: "labour", amountPaisa: 1000 }],
    status: "posted",
  }, adminId));

  return { admin, salesman, customer, supplier, raw, packaging, product, purchase, run };
}

async function createAndApproveOrder(fixture: Awaited<ReturnType<typeof seedStockAndMasters>>, qty: number) {
  const adminId = fixture.admin._id.toString();
  const order = await withActor(adminId, () => createOrder({
    customerId: fixture.customer._id.toString(),
    salesmanId: fixture.salesman._id.toString(),
    lines: [{ productId: fixture.product._id.toString(), qty }],
  }, adminId, "admin"));
  const invoice = await withActor(adminId, () => approveOrder(order._id.toString(), adminId));
  return { order, invoice };
}

integration("Phase 10 audit hardening", () => {
  beforeAll(async () => {
    process.env.MONGODB_URI = testUri;
    await connectDB();
  }, 30000);

  beforeEach(async () => {
    await clearDatabase();
  }, 30000);

  afterAll(async () => {
    await mongoose.disconnect();
  }, 30000);

  it("resolves every stock-ledger source and item created by a full sales/production cycle", async () => {
    const fixture = await seedStockAndMasters();
    const adminId = fixture.admin._id.toString();
    const { invoice } = await createAndApproveOrder(fixture, 10);
    await withActor(adminId, () => dispatchInvoice({ invoiceId: invoice._id.toString() }, adminId));
    await withActor(adminId, () => cancelInvoice(invoice._id.toString(), adminId, "Traceability test cancellation"));
    await withActor(adminId, () => reverseProductionRun(fixture.run._id.toString(), adminId));
    await StockLedgerEntry.create({
      itemId: fixture.raw._id,
      itemKind: "raw_material",
      direction: "in",
      qtyBase: 1,
      ratePaisaPerBaseUnit: 10,
      sourceType: "opening_balance",
      sourceId: fixture.raw._id,
      createdBy: fixture.admin._id,
    });

    const entries = await StockLedgerEntry.find().lean();
    const sourceTypes = new Set(entries.map((entry) => entry.sourceType));
    expect([...sourceTypes]).toEqual(expect.arrayContaining([
      "opening_balance", "purchase", "production_issue", "production_output", "dispatch", "dispatch_return", "reversal",
    ]));

    const traceability = await verifyAllLedgerTraceability();
    expect(traceability.checked).toBe(entries.length);
    expect(traceability.failed).toEqual([]);
  }, 60000);

  it("keeps cancelled invoices and runs, links their reversal documents, and excludes them from reports", async () => {
    const fixture = await seedStockAndMasters();
    const adminId = fixture.admin._id.toString();
    const { invoice } = await createAndApproveOrder(fixture, 10);
    await withActor(adminId, () => dispatchInvoice({ invoiceId: invoice._id.toString() }, adminId));

    const salesBefore = await getReportPayload("sales", fullRange);
    const productionBefore = await getReportPayload("production", fullRange);
    expect(salesBefore.summary.find((item) => item.label === "Invoices")?.value).toBe(1);
    expect(productionBefore.summary.find((item) => item.label === "Posted runs")?.value).toBe(1);

    await withActor(adminId, () => cancelInvoice(invoice._id.toString(), adminId, "Customer cancelled"));
    await withActor(adminId, () => reverseProductionRun(fixture.run._id.toString(), adminId));

    const storedInvoice = await Invoice.findById(invoice._id).lean();
    const storedRun = await ProductionRun.findById(fixture.run._id).lean();
    expect(storedInvoice?.status).toBe("cancelled");
    expect(storedInvoice?.creditNoteId).toBeTruthy();
    expect(storedInvoice?.reversalId).toBeTruthy();
    expect(storedInvoice?.lines).toHaveLength(1);
    expect(storedRun?.status).toBe("cancelled");
    expect(storedRun?.reversalId).toBeTruthy();
    expect(storedRun?.issuedLines).toHaveLength(2);

    const creditNote = await CreditNote.findById(storedInvoice?.creditNoteId).lean();
    const invoiceReversal = await ReversalEntry.findById(storedInvoice?.reversalId).lean();
    const runReversal = await ReversalEntry.findById(storedRun?.reversalId).lean();
    expect(creditNote?.invoiceId.toString()).toBe(invoice._id.toString());
    expect(invoiceReversal?.sourceType).toBe("invoice");
    expect(invoiceReversal?.sourceId.toString()).toBe(invoice._id.toString());
    expect(runReversal?.sourceType).toBe("production_run");
    expect(runReversal?.sourceId.toString()).toBe(fixture.run._id.toString());
    expect(await Invoice.countDocuments()).toBe(1);
    expect(await ProductionRun.countDocuments()).toBe(1);
    expect(await CreditNote.countDocuments()).toBe(1);
    expect(await ReversalEntry.countDocuments()).toBe(2);

    const salesAfter = await getReportPayload("sales", fullRange);
    const productionAfter = await getReportPayload("production", fullRange);
    expect(salesAfter.summary.find((item) => item.label === "Invoices")?.value).toBe(0);
    expect(productionAfter.summary.find((item) => item.label === "Posted runs")?.value).toBe(0);

    const invoiceAudit = await AuditLog.findOne({ collectionName: "Invoice", documentId: invoice._id, action: "cancel" }).lean();
    const runAudit = await AuditLog.findOne({ collectionName: "ProductionRun", documentId: fixture.run._id, action: "cancel" }).lean();
    expect(invoiceAudit).toBeTruthy();
    expect(runAudit).toBeTruthy();
    expect(invoiceAudit?.userId?.toString()).toBe(adminId);
    expect(runAudit?.userId?.toString()).toBe(adminId);
    expect((invoiceAudit?.before as { status?: string } | null)?.status).toBe("active");
    expect((runAudit?.before as { status?: string } | null)?.status).toBe("posted");
    expect((invoiceAudit?.after as { status?: string } | null)?.status).toBe("cancelled");
    expect((runAudit?.after as { status?: string } | null)?.status).toBe("cancelled");
  }, 60000);

  it("allows only one concurrent approval to reserve the last available units", async () => {
    const fixture = await seedStockAndMasters();
    const adminId = fixture.admin._id.toString();
    const first = await withActor(adminId, () => createOrder({
      customerId: fixture.customer._id.toString(),
      salesmanId: fixture.salesman._id.toString(),
      lines: [{ productId: fixture.product._id.toString(), qty: 60 }],
    }, adminId, "admin"));
    const second = await withActor(adminId, () => createOrder({
      customerId: fixture.customer._id.toString(),
      salesmanId: fixture.salesman._id.toString(),
      lines: [{ productId: fixture.product._id.toString(), qty: 60 }],
    }, adminId, "admin"));

    const results = await Promise.allSettled([
      withActor(adminId, () => approveOrder(first._id.toString(), adminId)),
      withActor(adminId, () => approveOrder(second._id.toString(), adminId)),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);

    const balance = await getClosingBalance(fixture.product._id.toString());
    const lock = await StockLock.findOne({ itemId: fixture.product._id }).lean();
    expect(balance.closing).toBe(100);
    expect(lock?.reservedBaseQty).toBe(60);
    expect(balance.closing - (lock?.reservedBaseQty ?? 0)).toBeGreaterThanOrEqual(0);
    expect(await Invoice.countDocuments()).toBe(1);
    expect(await Order.countDocuments({ status: "invoiced" })).toBe(1);
    expect(await Order.countDocuments({ status: "submitted" })).toBe(1);
    expect(await Dispatch.countDocuments()).toBe(0);
    expect(await Purchase.countDocuments()).toBe(1);
  }, 60000);

  it("supports production runs, salesman orders, approval and dispatch on standalone MongoDB without transactions", async () => {
    const prevDisable = process.env.DISABLE_MONGO_TRANSACTIONS;
    process.env.DISABLE_MONGO_TRANSACTIONS = "1";
    try {
      const fixture = await seedStockAndMasters();
      const adminId = fixture.admin._id.toString();
      const salesmanId = fixture.salesman._id.toString();

      // Finished goods produced cleanly even though withTransaction passes session = undefined.
      expect((await getClosingBalance(fixture.product._id.toString())).closing).toBe(100);

      // Atomic pre-check prevents partial writes when an issued component is short on standalone MongoDB.
      const ledgerBefore = await StockLedgerEntry.countDocuments();
      const runsBefore = await ProductionRun.countDocuments();
      await expect(withActor(adminId, () => createProductionRun({
        productId: fixture.product._id.toString(),
        runDate: new Date(),
        issuedLines: [
          { itemId: fixture.raw._id.toString(), qty: 1, unit: "kg" },
          { itemId: fixture.packaging._id.toString(), qty: 99999, unit: "piece" },
        ],
        actualOutputQty: 100,
        status: "posted",
      }, adminId))).rejects.toThrow(/Insufficient stock/);
      expect(await StockLedgerEntry.countDocuments()).toBe(ledgerBefore);
      expect(await ProductionRun.countDocuments()).toBe(runsBefore);

      // Salesman places order, admin approves & dispatches cleanly without replica-set transactions.
      const order = await withActor(salesmanId, () => createOrder({
        customerId: fixture.customer._id.toString(),
        salesmanId,
        lines: [{ productId: fixture.product._id.toString(), qty: 15 }],
      }, salesmanId, "salesman"));
      expect(order.status).toBe("submitted");

      const invoice = await withActor(adminId, () => approveOrder(order._id.toString(), adminId));
      const dispatch = await withActor(adminId, () => dispatchInvoice({ invoiceId: invoice._id.toString() }, adminId));
      expect(dispatch.status).toBe("active");
      expect((await getClosingBalance(fixture.product._id.toString())).closing).toBe(85);
    } finally {
      if (prevDisable === undefined) delete process.env.DISABLE_MONGO_TRANSACTIONS;
      else process.env.DISABLE_MONGO_TRANSACTIONS = prevDisable;
    }
  }, 60000);

  it("still enforces explicit session on replica-set outbound movements when called outside withTransaction", async () => {
    const fixture = await seedStockAndMasters();
    await expect(postStockMovement({
      itemId: fixture.product._id.toString(),
      itemKind: "finished_good",
      direction: "out",
      qtyBase: 5,
      sourceType: "adjustment",
      sourceId: fixture.product._id.toString(),
    })).rejects.toThrow(/Outbound stock movements must run inside a transaction/);
  }, 60000);
});
