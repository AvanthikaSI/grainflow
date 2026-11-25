import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { withActor } from "@/src/lib/audit";
import { connectDB } from "@/src/lib/db";
import { nextSequence } from "@/src/lib/financial-year";
import { getClosingBalance, postStockMovement } from "@/src/lib/ledger";
import {
  BOM,
  Customer,
  Dispatch,
  InventoryItem,
  Invoice,
  Order,
  Payment,
  Product,
  Setting,
  StockLedgerEntry,
  StockLock,
  Supplier,
  User,
} from "@/src/models";
import { createProductionRun } from "@/src/services/production.service";
import { createPurchase } from "@/src/services/purchase.service";
import { approveOrder, createOrder, dispatchInvoice, getOutstanding, recordPayment } from "@/src/services/sales.service";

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
    name: "Phase 12 Admin",
    email: `phase12-admin-${suffix}@example.test`,
    passwordHash: "test-hash",
    role: "admin",
  });
  const salesman = await User.create({
    name: "Phase 12 Salesman",
    email: `phase12-sales-${suffix}@example.test`,
    passwordHash: "test-hash",
    role: "salesman",
  });
  const customer = await Customer.create({
    name: "Phase 12 Retailer",
    type: "retailer",
    state: "Maharashtra",
    isActive: true,
  });
  const supplier = await Supplier.create({
    name: "Phase 12 Supplier",
    state: "Maharashtra",
    isActive: true,
  });
  const product = await Product.create({
    name: "Phase 12 Pack",
    sku: `P12-${suffix.slice(-8)}`,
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

describe("Phase 12 integration coverage", () => {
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

  it("posts a production run atomically and flags yield and component variance", async () => {
    const fixture = await seedBase();
    const adminId = fixture.admin._id.toString();

    const flour = await InventoryItem.create({
      name: "Phase 12 Flour",
      category: "raw_material",
      baseUnit: "g",
      unitsPerCarton: 1000,
      weightedAverageCostPaisa: 100,
      isActive: true,
    });
    const oil = await InventoryItem.create({
      name: "Phase 12 Oil",
      category: "raw_material",
      baseUnit: "ml",
      unitsPerCarton: 1000,
      weightedAverageCostPaisa: 200,
      isActive: true,
    });
    const spice = await InventoryItem.create({
      name: "Phase 12 Spice",
      category: "raw_material",
      baseUnit: "g",
      unitsPerCarton: 1000,
      weightedAverageCostPaisa: 500,
      isActive: true,
    });
    const pouch = await InventoryItem.create({
      name: "Phase 12 Pouch",
      category: "packaging",
      baseUnit: "piece",
      unitsPerCarton: 100,
      weightedAverageCostPaisa: 1,
      isActive: true,
    });
    const carton = await InventoryItem.create({
      name: "Phase 12 Carton",
      category: "packaging",
      baseUnit: "piece",
      unitsPerCarton: 20,
      weightedAverageCostPaisa: 10,
      isActive: true,
    });

    await BOM.create({
      productId: fixture.product._id,
      batchExpectedOutputQty: 200,
      lines: [
        { itemId: flour._id, itemName: flour.name, qtyPerBatch: 40, unit: "kg" },
        { itemId: oil._id, itemName: oil.name, qtyPerBatch: 10, unit: "L" },
        { itemId: spice._id, itemName: spice.name, qtyPerBatch: 1.2, unit: "kg" },
        { itemId: pouch._id, itemName: pouch.name, qtyPerBatch: 200, unit: "piece" },
        { itemId: carton._id, itemName: carton.name, qtyPerBatch: 10, unit: "carton" },
      ],
      tolerancePct: 3,
      version: 1,
      effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
      isActive: true,
    });

    await postOpening({ itemId: flour._id.toString(), itemKind: "raw_material", qtyBase: 100000, ratePaisaPerBaseUnit: 100, actorId: adminId });
    await postOpening({ itemId: oil._id.toString(), itemKind: "raw_material", qtyBase: 30000, ratePaisaPerBaseUnit: 200, actorId: adminId });
    await postOpening({ itemId: spice._id.toString(), itemKind: "raw_material", qtyBase: 5000, ratePaisaPerBaseUnit: 500, actorId: adminId });
    await postOpening({ itemId: pouch._id.toString(), itemKind: "packaging", qtyBase: 500, ratePaisaPerBaseUnit: 1, actorId: adminId });
    await postOpening({ itemId: carton._id.toString(), itemKind: "packaging", qtyBase: 600, ratePaisaPerBaseUnit: 10, actorId: adminId });
    await postOpening({ itemId: fixture.product._id.toString(), itemKind: "finished_good", qtyBase: 50, ratePaisaPerBaseUnit: 1000, actorId: adminId });

    await withActor(adminId, () => createPurchase({
      supplierId: fixture.supplier._id.toString(),
      lines: [{ itemId: flour._id.toString(), qty: 60, unit: "kg", ratePaisa: 14000 }],
      purchaseDate: new Date(),
      status: "posted",
    }, adminId));

    const run = await withActor(adminId, () => createProductionRun({
      productId: fixture.product._id.toString(),
      runDate: new Date(),
      issuedLines: [
        { itemId: flour._id.toString(), qty: 40, unit: "kg" },
        { itemId: oil._id.toString(), qty: 10.5, unit: "L" },
        { itemId: spice._id.toString(), qty: 1.2, unit: "kg" },
        { itemId: pouch._id.toString(), qty: 200, unit: "piece" },
        { itemId: carton._id.toString(), qty: 10, unit: "carton" },
      ],
      actualOutputQty: 188,
      wastage: { "pouches damaged": 6, "cartons used": 9 },
      status: "posted",
    }, adminId));

    expect(run.status).toBe("posted");
    expect(run.plannedOutputQty).toBe(200);
    expect(run.actualOutputQty).toBe(188);
    expect(run.yieldVariancePct).toBe(-6);
    expect(run.varianceFlags).toContain("yield -6%");

    const issuedLines = run.issuedLines as Array<{
      itemId: { toString(): string };
      qty: number;
      qtyBase: number;
      variancePct?: number;
      flagged?: boolean;
    }>;
    const oilLine = issuedLines.find((line) => line.itemId.toString() === oil._id.toString());
    expect(oilLine?.qty).toBe(10.5);
    expect(oilLine?.qtyBase).toBe(10500);
    expect(oilLine?.variancePct).toBe(5);
    expect(oilLine?.flagged).toBe(true);
    expect((run.varianceFlags as string[]).some((flag) => flag.includes("Phase 12 Oil") && flag.includes("+5%"))).toBe(true);

    const issueEntries = await StockLedgerEntry.find({ sourceType: "production_issue", sourceId: run._id }).lean();
    const outputEntry = await StockLedgerEntry.findOne({ sourceType: "production_output", sourceId: run._id }).lean();
    expect(issueEntries).toHaveLength(5);
    expect(issueEntries.find((entry) => entry.itemId.toString() === oil._id.toString())?.qtyBase).toBe(10500);
    expect(outputEntry?.qtyBase).toBe(188);
    expect(outputEntry?.itemId.toString()).toBe(fixture.product._id.toString());

    expect((await getClosingBalance(flour._id.toString())).closing).toBe(120000);
    expect((await getClosingBalance(oil._id.toString())).closing).toBe(19500);
    expect((await getClosingBalance(fixture.product._id.toString())).closing).toBe(238);
  }, 120000);

  it("blocks approval when finished-goods stock is insufficient", async () => {
    const fixture = await seedBase();
    const adminId = fixture.admin._id.toString();
    await postOpening({ itemId: fixture.product._id.toString(), itemKind: "finished_good", qtyBase: 5, actorId: adminId });

    const order = await withActor(adminId, () => createOrder({
      customerId: fixture.customer._id.toString(),
      salesmanId: fixture.salesman._id.toString(),
      lines: [{ productId: fixture.product._id.toString(), qty: 10 }],
    }, adminId, "admin"));

    await expect(withActor(adminId, () => approveOrder(order._id.toString(), adminId))).rejects.toMatchObject({
      status: 409,
      message: "Insufficient stock for Phase 12 Pack",
    });

    expect(await Invoice.countDocuments()).toBe(0);
    expect(await Order.findById(order._id).lean()).toMatchObject({ status: "submitted" });
    expect(await StockLock.findOne({ itemId: fixture.product._id }).lean()).toBeNull();
    expect((await getClosingBalance(fixture.product._id.toString())).closing).toBe(5);
  }, 120000);

  it("runs order, invoice, dispatch and payment with the correct outstanding balance", async () => {
    const fixture = await seedBase();
    const adminId = fixture.admin._id.toString();
    await postOpening({ itemId: fixture.product._id.toString(), itemKind: "finished_good", qtyBase: 100, actorId: adminId });

    const order = await withActor(adminId, () => createOrder({
      customerId: fixture.customer._id.toString(),
      salesmanId: fixture.salesman._id.toString(),
      lines: [{ productId: fixture.product._id.toString(), qty: 10 }],
    }, adminId, "admin"));
    const invoice = await withActor(adminId, () => approveOrder(order._id.toString(), adminId));

    expect(invoice.taxableValuePaisa).toBe(50000);
    expect(invoice.lines[0].cgstPaisa).toBe(1250);
    expect(invoice.lines[0].sgstPaisa).toBe(1250);
    expect(invoice.taxPaisa).toBe(2500);
    expect(invoice.totalPaisa).toBe(52500);

    await withActor(adminId, () => dispatchInvoice({ invoiceId: invoice._id.toString() }, adminId));
    const dispatchedOrder = await Order.findById(order._id).lean();
    expect(dispatchedOrder?.status).toBe("dispatched");
    expect(await Dispatch.countDocuments({ invoiceId: invoice._id })).toBe(1);
    expect((await getClosingBalance(fixture.product._id.toString())).closing).toBe(90);
    expect((await StockLock.findOne({ itemId: fixture.product._id }).lean())?.reservedBaseQty).toBe(0);

    await withActor(adminId, () => recordPayment({
      invoiceId: invoice._id.toString(),
      customerId: fixture.customer._id.toString(),
      amountPaisa: 20000,
      method: "upi",
    }, adminId));

    expect(await Payment.countDocuments({ invoiceId: invoice._id })).toBe(1);
    expect(await getOutstanding(invoice._id.toString())).toBe(32500);
    expect((await Invoice.findById(invoice._id).lean())?.status).toBe("active");
  }, 120000);

  it("allocates unique invoice sequences atomically and keeps financial years independent", async () => {
    const sequences = await Promise.all(Array.from({ length: 25 }, () => nextSequence("invoice-2026-27")));
    expect([...sequences].sort((a, b) => a - b)).toEqual(Array.from({ length: 25 }, (_, index) => index + 1));

    expect(await nextSequence("invoice-2027-28")).toBe(1);
    expect(await nextSequence("invoice-2027-28")).toBe(2);
    expect(await nextSequence("invoice-2026-27")).toBe(26);
  }, 120000);
});
