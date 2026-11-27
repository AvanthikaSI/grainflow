import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { withActor } from "@/src/lib/audit";
import { connectDB } from "@/src/lib/db";
import { getBatchAvailability, getClosingBalance, postStockMovement } from "@/src/lib/ledger";
import { buildTallyExport } from "@/src/lib/tally";
import { withTransaction } from "@/src/lib/transactions";
import {
  BOM,
  Customer,
  Dispatch,
  InventoryItem,
  Invoice,
  Order,
  Product,
  Setting,
  StockBatch,
  StockLedgerEntry,
  Supplier,
  User,
} from "@/src/models";
import { generateEInvoice } from "@/src/services/einvoice.service";
import { getDashboardSnapshot } from "@/src/services/dashboard.service";
import { getPlanningSnapshot } from "@/src/services/planning.service";
import { createPurchase } from "@/src/services/purchase.service";
import { approveOrder, cancelInvoice, createOrder, dispatchInvoice, getInvoiceDetail } from "@/src/services/sales.service";
import { createVisit, listVisitsForSalesman } from "@/src/services/visit.service";

const testUri = process.env.TEST_MONGODB_URI;
if (!testUri) {
  throw new Error("TEST_MONGODB_URI is required; the Vitest global setup should provide an ephemeral MongoDB replica set");
}

const databaseName = (() => {
  try {
    return decodeURIComponent(new URL(testUri).pathname.replace(/^\//, ""));
  } catch {
    return "";
  }
})();
if (!/(test|ci)/i.test(databaseName)) {
  throw new Error("TEST_MONGODB_URI must point at a database whose name contains 'test' or 'ci'");
}

async function clearDatabase() {
  const collections = await mongoose.connection.db?.collections();
  await Promise.all((collections ?? []).map((collection) => collection.deleteMany({})));
}

async function postOpening(input: {
  itemId: string;
  itemKind: "raw_material" | "packaging" | "finished_good";
  qtyBase: number;
  ratePaisaPerBaseUnit?: number;
  actorId?: string;
}) {
  return postStockMovement({
    itemId: input.itemId,
    itemKind: input.itemKind,
    direction: "in",
    qtyBase: input.qtyBase,
    ratePaisaPerBaseUnit: input.ratePaisaPerBaseUnit ?? 0,
    sourceType: "opening_balance",
    sourceId: input.itemId,
    createdBy: input.actorId,
  });
}

async function seedBase() {
  const suffix = new mongoose.Types.ObjectId().toString();
  const admin = await User.create({
    name: "Phase 13 Admin",
    email: `phase13-admin-${suffix}@example.test`,
    passwordHash: "test-hash",
    role: "admin",
  });
  const salesman = await User.create({
    name: "Phase 13 Salesman",
    email: `phase13-sales-${suffix}@example.test`,
    passwordHash: "test-hash",
    role: "salesman",
    assignedCustomers: [],
  });
  const customer = await Customer.create({
    name: "Phase 13 Retailer",
    type: "retailer",
    state: "Maharashtra",
    isActive: true,
  });
  const supplier = await Supplier.create({
    name: "Phase 13 Supplier",
    state: "Maharashtra",
    isActive: true,
  });
  const product = await Product.create({
    name: "Phase 13 Pack",
    sku: `P13-${suffix.slice(-8)}`,
    packSize: { value: 200, unit: "g" },
    cartonSize: 20,
    hsnCode: "1904",
    gstRate: 5,
    sellingPricePaisa: 5000,
    isActive: true,
  });
  await Setting.create({ key: "homeState", value: "Maharashtra" });
  return { admin, salesman, customer, supplier, product };
}

async function createBatchedOpening(input: {
  productId: string;
  batchNumber: string;
  expiryDate: Date;
  qtyBase: number;
  actorId?: string;
}) {
  const batch = await StockBatch.create({
    itemId: input.productId,
    itemKind: "finished_good",
    batchNumber: input.batchNumber,
    expiryDate: input.expiryDate,
    sourceType: "adjustment",
    sourceId: input.productId,
    receivedAt: new Date("2026-01-01T00:00:00.000Z"),
    createdBy: input.actorId,
  });
  await postStockMovement({
    itemId: input.productId,
    itemKind: "finished_good",
    direction: "in",
    qtyBase: input.qtyBase,
    ratePaisaPerBaseUnit: 1000,
    sourceType: "opening_balance",
    sourceId: input.productId,
    batchId: batch._id.toString(),
    batchNumber: input.batchNumber,
    expiryDate: input.expiryDate,
    createdBy: input.actorId,
  });
  return batch;
}

describe("Phase 13 stretch-goal coverage", () => {
  beforeAll(async () => {
    process.env.MONGODB_URI = testUri;
    await connectDB();
  }, 120000);

  beforeEach(async () => {
    await clearDatabase();
  }, 120000);

  afterAll(async () => {
    await mongoose.disconnect();
  }, 120000);

  it("dispatches earliest-expiry batches FEFO and returns each allocation on cancellation", async () => {
    const fixture = await seedBase();
    const adminId = fixture.admin._id.toString();
    const earlyExpiry = new Date("2026-12-31T00:00:00.000Z");
    const lateExpiry = new Date("2027-12-31T00:00:00.000Z");
    await createBatchedOpening({ productId: fixture.product._id.toString(), batchNumber: "GF-EARLY", expiryDate: earlyExpiry, qtyBase: 10, actorId: adminId });
    await createBatchedOpening({ productId: fixture.product._id.toString(), batchNumber: "GF-LATE", expiryDate: lateExpiry, qtyBase: 10, actorId: adminId });

    const order = await withActor(adminId, () => createOrder({
      customerId: fixture.customer._id.toString(),
      salesmanId: fixture.salesman._id.toString(),
      lines: [{ productId: fixture.product._id.toString(), qty: 15 }],
    }, adminId, "admin"));
    const invoice = await withActor(adminId, () => approveOrder(order._id.toString(), adminId));
    const dispatch = await withActor(adminId, () => dispatchInvoice({ invoiceId: invoice._id.toString() }, adminId));

    const allocations = dispatch.lines[0].batchAllocations as Array<{ batchNumber?: string; qty: number; batchId?: mongoose.Types.ObjectId }>;
    expect(allocations.map((allocation) => [allocation.batchNumber, allocation.qty])).toEqual([
      ["GF-EARLY", 10],
      ["GF-LATE", 5],
    ]);
    expect(allocations.every((allocation) => Boolean(allocation.batchId))).toBe(true);

    const afterDispatch = await getBatchAvailability(fixture.product._id.toString());
    expect(afterDispatch).toHaveLength(1);
    expect(afterDispatch[0]).toMatchObject({ batchNumber: "GF-LATE", remainingBaseQty: 5 });

    await withActor(adminId, () => cancelInvoice(invoice._id.toString(), adminId, "Phase 13 FEFO return test"));
    expect((await Dispatch.findById(dispatch._id).lean())?.status).toBe("cancelled");
    const returned = await StockLedgerEntry.find({ sourceType: "dispatch_return" }).sort({ batchNumber: 1 }).lean();
    expect(returned.map((entry) => [entry.batchNumber, entry.qtyBase])).toEqual([
      ["GF-EARLY", 10],
      ["GF-LATE", 5],
    ]);
    expect((await getClosingBalance(fixture.product._id.toString())).closing).toBe(20);
    const afterReturn = await getBatchAvailability(fixture.product._id.toString());
    expect(afterReturn.map((row) => [row.batchNumber, row.remainingBaseQty])).toEqual([
      ["GF-EARLY", 10],
      ["GF-LATE", 10],
    ]);
  }, 120000);

  it("syncs an offline order idempotently and rejects reuse by another salesman", async () => {
    const fixture = await seedBase();
    const adminId = fixture.admin._id.toString();
    const otherSalesman = await User.create({
      name: "Phase 13 Other Salesman",
      email: "phase13-other@example.test",
      passwordHash: "test-hash",
      role: "salesman",
    });
    const clientRequestId = "offline-phase13-0001";
    const input = {
      customerId: fixture.customer._id.toString(),
      salesmanId: fixture.salesman._id.toString(),
      lines: [{ productId: fixture.product._id.toString(), qty: 2 }],
      clientRequestId,
      captureSource: "offline_sync" as const,
    };

    const first = await withActor(adminId, () => createOrder(input, adminId, "admin"));
    const second = await withActor(adminId, () => createOrder(input, adminId, "admin"));
    expect(second._id.toString()).toBe(first._id.toString());
    expect(await Order.countDocuments()).toBe(1);
    expect((await Order.findById(first._id).lean())?.captureSource).toBe("offline_sync");

    await expect(withActor(adminId, () => createOrder({
      ...input,
      salesmanId: otherSalesman._id.toString(),
    }, adminId, "admin"))).rejects.toMatchObject({
      status: 409,
      message: "This offline order id is already used by another salesman",
    });
  }, 120000);

  it("plans only undispatched approved demand, nets partial dispatches and flags reorder stock", async () => {
    const fixture = await seedBase();
    const adminId = fixture.admin._id.toString();
    const outputPerBatch = 10;
    const lowStockItem = await InventoryItem.create({
      name: "Phase 13 Low Stock Spice",
      category: "raw_material",
      baseUnit: "g",
      unitsPerCarton: 1000,
      reorderLevel: 5,
      isActive: true,
    });
    await BOM.create({
      productId: fixture.product._id,
      batchExpectedOutputQty: outputPerBatch,
      lines: [{ itemId: lowStockItem._id, itemName: lowStockItem.name, qtyPerBatch: 1, unit: "g" }],
      tolerancePct: 3,
      version: 1,
      effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
      isActive: true,
    });
    await postOpening({ itemId: fixture.product._id.toString(), itemKind: "finished_good", qtyBase: 30, ratePaisaPerBaseUnit: 1000, actorId: adminId });
    await postOpening({ itemId: lowStockItem._id.toString(), itemKind: "raw_material", qtyBase: 2, ratePaisaPerBaseUnit: 100, actorId: adminId });

    const order = await withActor(adminId, () => createOrder({
      customerId: fixture.customer._id.toString(),
      salesmanId: fixture.salesman._id.toString(),
      lines: [{ productId: fixture.product._id.toString(), qty: 30 }],
    }, adminId, "admin"));
    const invoice = await withActor(adminId, () => approveOrder(order._id.toString(), adminId));
    await withActor(adminId, () => dispatchInvoice({
      invoiceId: invoice._id.toString(),
      lines: [{ productId: fixture.product._id.toString(), qty: 12 }],
    }, adminId));
    await withTransaction(async (session) => postStockMovement({
      itemId: fixture.product._id.toString(),
      itemKind: "finished_good",
      direction: "out",
      qtyBase: 15,
      sourceType: "adjustment",
      sourceId: fixture.product._id.toString(),
      createdBy: adminId,
      session,
    }));

    const snapshot = await getPlanningSnapshot();
    expect(snapshot.demand).toHaveLength(1);
    expect(snapshot.demand[0]).toMatchObject({
      productId: fixture.product._id.toString(),
      orderedQty: 30,
      dispatchedQty: 12,
      openQty: 18,
      onHandQty: 3,
      shortfallQty: 15,
      suggestedBatches: 2,
      bomVersion: 1,
    });
    expect(snapshot.lowStock.find((row) => row.itemId === lowStockItem._id.toString())).toMatchObject({
      closingBaseQty: 2,
      reorderLevel: 5,
      shortfallQty: 3,
    });
  }, 120000);

  it("generates a stable mock e-invoice QR and exports both sales and purchase vouchers to Tally", async () => {
    const fixture = await seedBase();
    const adminId = fixture.admin._id.toString();
    const material = await InventoryItem.create({
      name: "Phase 13 Flour",
      category: "raw_material",
      baseUnit: "g",
      unitsPerCarton: 1000,
      isActive: true,
    });
    await createPurchase({
      supplierId: fixture.supplier._id.toString(),
      lines: [{
        itemId: material._id.toString(),
        qty: 1,
        unit: "kg",
        ratePaisa: 10000,
        batchNumber: "FLOUR-13",
        expiryDate: new Date("2027-06-30T00:00:00.000Z"),
      }],
      invoiceRefNumber: "SUP-13-001",
      purchaseDate: new Date(),
      status: "posted",
    }, adminId);
    await postOpening({ itemId: fixture.product._id.toString(), itemKind: "finished_good", qtyBase: 20, ratePaisaPerBaseUnit: 1000, actorId: adminId });
    const order = await withActor(adminId, () => createOrder({
      customerId: fixture.customer._id.toString(),
      salesmanId: fixture.salesman._id.toString(),
      lines: [{ productId: fixture.product._id.toString(), qty: 10 }],
    }, adminId, "admin"));
    const invoice = await withActor(adminId, () => approveOrder(order._id.toString(), adminId));

    const first = await generateEInvoice(invoice._id.toString(), adminId);
    const second = await generateEInvoice(invoice._id.toString(), adminId);
    expect(first.irn).toHaveLength(64);
    expect(first.eWayBillNumber).toHaveLength(12);
    expect(second).toMatchObject({
      irn: first.irn,
      qrPayload: first.qrPayload,
      ackNumber: first.ackNumber,
      eWayBillNumber: first.eWayBillNumber,
    });
    expect(JSON.parse(first.qrPayload)).toMatchObject({
      provider: "grainflow-mock",
      irn: first.irn,
      invoiceNumber: invoice.invoiceNumber,
      totalPaisa: invoice.totalPaisa,
    });
    expect((await Invoice.findById(invoice._id).lean())?.eInvoiceQrPayload).toBe(first.qrPayload);

    const from = new Date(Date.now() - 86400000);
    const to = new Date(Date.now() + 86400000);
    const xml = await buildTallyExport(from, to);
    expect(xml).toContain('VCHTYPE="Sales"');
    expect(xml).toContain('VCHTYPE="Purchase"');
    expect(xml).toContain("Phase 13 Retailer");
    expect(xml).toContain("Phase 13 Supplier");
    expect(xml).toContain("Phase 13 Pack");
    expect(xml).toContain("Phase 13 Flour");
    expect(xml).toContain("SUP-13-001");
    expect(xml).toContain("Output CGST");
    expect(xml).toContain("100.00");
  }, 120000);

  it("logs GPS visits per salesman and scopes the visit list", async () => {
    const fixture = await seedBase();
    const salesmanId = fixture.salesman._id.toString();
    const otherSalesman = await User.create({
      name: "Phase 13 Visit Other",
      email: "phase13-visit-other@example.test",
      passwordHash: "test-hash",
      role: "salesman",
    });
    await withActor(salesmanId, () => createVisit({
      customerId: fixture.customer._id.toString(),
      salesmanId,
      lat: 13.0827,
      lng: 80.2707,
      accuracyMeters: 8,
      source: "gps",
      notes: "Shelf audit",
    }, salesmanId, "salesman"));
    await withActor(otherSalesman._id.toString(), () => createVisit({
      customerId: fixture.customer._id.toString(),
      salesmanId: otherSalesman._id.toString(),
      lat: 12.9716,
      lng: 77.5946,
      source: "gps",
    }, otherSalesman._id.toString(), "salesman"));

    const visits = await listVisitsForSalesman(salesmanId);
    expect(visits).toHaveLength(1);
    expect(visits[0]).toMatchObject({
      lat: 13.0827,
      lng: 80.2707,
      accuracyMeters: 8,
      source: "gps",
      notes: "Shelf audit",
    });
    expect((visits[0].customerId as unknown as { name?: string }).name).toBe("Phase 13 Retailer");
  }, 120000);

  it("isolates salesman dashboard revenue, order counts, and invoice access per salesman", async () => {
    const fixture = await seedBase();
    const adminId = fixture.admin._id.toString();
    const salesAId = fixture.salesman._id.toString();
    const salesB = await User.create({
      name: "Phase 13 Salesman B",
      email: "phase13-sales-b@example.test",
      passwordHash: "test-hash",
      role: "salesman",
      assignedCustomers: [],
    });
    const salesBId = salesB._id.toString();

    await withActor(adminId, () => postOpening({
      itemId: fixture.product._id.toString(),
      itemKind: "finished_good",
      qtyBase: 20,
      actorId: adminId,
    }));

    const orderA = await withActor(salesAId, () => createOrder({
      customerId: fixture.customer._id.toString(),
      salesmanId: salesAId,
      lines: [{ productId: fixture.product._id.toString(), qty: 5 }],
    }, salesAId, "salesman"));
    const invoiceA = await withActor(adminId, () => approveOrder(orderA._id.toString(), adminId));

    const snapA = await getDashboardSnapshot({ id: salesAId, role: "salesman" });
    const snapB = await getDashboardSnapshot({ id: salesBId, role: "salesman" });

    expect(snapA.metrics.ordersToday).toBe(1);
    expect(snapA.metrics.monthRevenuePaisa).toBe(invoiceA.totalPaisa);
    expect(snapB.metrics.ordersToday).toBe(0);
    expect(snapB.metrics.monthRevenuePaisa).toBe(0);

    const salesBOrderIds = await Order.find({ salesmanId: salesB._id }).distinct("_id");
    const salesBInvoices = await Invoice.find({ orderId: { $in: salesBOrderIds } }).lean();
    expect(salesBInvoices).toHaveLength(0);

    await expect(getInvoiceDetail(invoiceA._id.toString(), { id: salesBId, role: "salesman" })).rejects.toThrow(
      "You can only view invoices for your own orders",
    );
  }, 120000);
});
