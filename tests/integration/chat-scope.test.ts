import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectDB } from "@/src/lib/db";
import { getChatTools, type ToolContext } from "@/src/lib/chat-tools";
import { Customer, Dispatch, Invoice, Order, PriceListEntry, Product, User, Visit } from "@/src/models";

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

async function runTool(name: string, args: Record<string, unknown>, ctx: ToolContext) {
  const tool = getChatTools(ctx.role).find((item) => item.name === name);
  if (!tool) throw new Error(`Tool ${name} is not available for ${ctx.role}`);
  return await tool.execute(args, ctx) as any;
}

function idOf(value: unknown): string {
  if (!value) return "";
  if (typeof value === "object") {
    const withId = value as { _id?: unknown };
    return withId._id ? String(withId._id) : "";
  }
  return String(value);
}

describe("chat tools respect salesman row scope", () => {
  let salesA: ToolContext;
  let salesBId: string;
  let ownOrderId: string;
  let otherOrderId: string;
  let ownInvoiceId: string;
  let otherInvoiceId: string;
  let ownCustomerId: string;
  let otherCustomerId: string;

  beforeAll(async () => {
    process.env.MONGODB_URI = testUri;
    await connectDB();
  }, 120000);

  beforeEach(async () => {
    await clearDatabase();
    const suffix = new mongoose.Types.ObjectId().toString();
    const userA = await User.create({
      name: "Chat Scope A",
      email: `chat-scope-a-${suffix}@example.test`,
      passwordHash: "test-hash",
      role: "salesman",
      assignedCustomers: [],
    });
    const userB = await User.create({
      name: "Chat Scope B",
      email: `chat-scope-b-${suffix}@example.test`,
      passwordHash: "test-hash",
      role: "salesman",
      assignedCustomers: [],
    });
    salesA = { userId: userA._id.toString(), role: "salesman" };
    salesBId = userB._id.toString();

    const customerA = await Customer.create({ name: "Scope A Retailer", type: "retailer", state: "Maharashtra", isActive: true });
    const customerB = await Customer.create({ name: "Scope B Retailer", type: "retailer", state: "Maharashtra", isActive: true });
    ownCustomerId = customerA._id.toString();
    otherCustomerId = customerB._id.toString();
    await User.updateOne({ _id: userA._id }, { $set: { assignedCustomers: [customerA._id] } });

    const product = await Product.create({
      name: "Scope Product",
      sku: `SCOPE-${suffix.slice(-8)}`,
      packSize: { value: 200, unit: "g" },
      cartonSize: 20,
      hsnCode: "1904",
      gstRate: 5,
      sellingPricePaisa: 5000,
      isActive: true,
    });

    const ownOrder = await Order.create({
      customerId: customerA._id,
      salesmanId: userA._id,
      lines: [{ productId: product._id, productName: product.name, qty: 2, unitPricePaisa: 5000 }],
    });
    const otherOrder = await Order.create({
      customerId: customerB._id,
      salesmanId: userB._id,
      lines: [{ productId: product._id, productName: product.name, qty: 3, unitPricePaisa: 5000 }],
    });
    ownOrderId = ownOrder._id.toString();
    otherOrderId = otherOrder._id.toString();

    const ownInvoice = await Invoice.create({
      orderId: ownOrder._id,
      invoiceNumber: `SCOPE-A-${suffix.slice(-6)}`,
      customerId: customerA._id,
      lines: [{ productId: product._id, productName: product.name, qty: 2, hsnCode: "1904", taxableValuePaisa: 10000, gstRate: 5 }],
      placeOfSupplyState: "Maharashtra",
      taxableValuePaisa: 10000,
      taxPaisa: 500,
      totalPaisa: 10500,
    });
    const otherInvoice = await Invoice.create({
      orderId: otherOrder._id,
      invoiceNumber: `SCOPE-B-${suffix.slice(-6)}`,
      customerId: customerB._id,
      lines: [{ productId: product._id, productName: product.name, qty: 3, hsnCode: "1904", taxableValuePaisa: 15000, gstRate: 5 }],
      placeOfSupplyState: "Maharashtra",
      taxableValuePaisa: 15000,
      taxPaisa: 750,
      totalPaisa: 15750,
    });
    ownInvoiceId = ownInvoice._id.toString();
    otherInvoiceId = otherInvoice._id.toString();

    await Dispatch.create({
      invoiceId: ownInvoice._id,
      lines: [{ productId: product._id, productName: product.name, qty: 2 }],
    });
    await Dispatch.create({
      invoiceId: otherInvoice._id,
      lines: [{ productId: product._id, productName: product.name, qty: 3 }],
    });
    await Visit.create({ salesmanId: userA._id, customerId: customerA._id, lat: 18.5, lng: 73.8 });
    await Visit.create({ salesmanId: userB._id, customerId: customerB._id, lat: 19.5, lng: 74.8 });
    await PriceListEntry.create({ customerId: customerA._id, productId: product._id, pricePaisa: 4500 });
    await PriceListEntry.create({ customerId: customerB._id, productId: product._id, pricePaisa: 4000 });
  }, 120000);

  afterAll(async () => {
    await mongoose.disconnect();
  }, 120000);

  it("does not let a crafted salesmanId expose another salesman's orders or visits", async () => {
    const orders = await runTool("list_orders", { salesmanId: salesBId, limit: 50 }, salesA);
    expect(orders.data).toHaveLength(1);
    expect(String(orders.data[0]._id)).toBe(ownOrderId);
    expect(idOf(orders.data[0].salesmanId)).toBe(salesA.userId);

    const visits = await runTool("list_visits", { salesmanId: salesBId, limit: 50 }, salesA);
    expect(visits.data).toHaveLength(1);
    expect(idOf(visits.data[0].salesmanId)).toBe(salesA.userId);
  });

  it("does not let a crafted orderId expose another salesman's invoices", async () => {
    const invoices = await runTool("list_invoices", { orderId: otherOrderId, limit: 50 }, salesA);
    expect(invoices.data).toHaveLength(1);
    expect(String(invoices.data[0]._id)).toBe(ownInvoiceId);
    expect(idOf(invoices.data[0].orderId)).toBe(ownOrderId);
  });

  it("does not let a crafted invoiceId expose another salesman's dispatches", async () => {
    const dispatches = await runTool("list_dispatches", { invoiceId: otherInvoiceId, limit: 50 }, salesA);
    expect(dispatches.data).toHaveLength(1);
    expect(idOf(dispatches.data[0].invoiceId)).toBe(ownInvoiceId);
  });

  it("keeps customer assignment scope even when a search query is supplied", async () => {
    const list = await runTool("list_price_list", { q: "Scope Product", limit: 50 }, salesA);
    expect(list.data.every((row: Record<string, any>) => !row.customerId || idOf(row.customerId) === ownCustomerId)).toBe(true);
    expect(list.data.some((row: Record<string, any>) => idOf(row.customerId) === otherCustomerId)).toBe(false);
  });

  it("refuses to fetch another salesman's order by id", async () => {
    await expect(runTool("get_orders", { id: otherOrderId }, salesA)).rejects.toThrow(/permission/i);
    const own = await runTool("get_orders", { id: ownOrderId }, salesA);
    expect(String(own.data._id)).toBe(ownOrderId);
  });
});
