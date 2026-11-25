import { loadEnvConfig } from "@next/env";
import mongoose from "mongoose";
import { withActor } from "../src/lib/audit";
import { AppError } from "../src/lib/apiError";
import { connectDB } from "../src/lib/db";
import { calculateInvoiceTotals } from "../src/lib/gst";
import { getClosingBalance } from "../src/lib/ledger";
import { verifyAllLedgerTraceability } from "../src/lib/traceability";
import {
  BOM,
  Customer,
  Dispatch,
  InventoryItem,
  Invoice,
  Order,
  Payment,
  Product,
  ProductionRun,
  Purchase,
  Supplier,
  User,
} from "../src/models";
import { createOverhead, getCostingReport } from "../src/services/costing.service";
import { createProductionRun } from "../src/services/production.service";
import { createPurchase } from "../src/services/purchase.service";
import { getReportPayload } from "../src/services/reports.service";
import { approveOrder, createOrder, dispatchInvoice, getOutstanding, recordPayment } from "../src/services/sales.service";
import { loadSeedData } from "./lib/seed-data";

loadEnvConfig(process.cwd());

type Check = { label: string; expected: unknown; actual: unknown; ok: boolean };

function required<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) throw new Error(`Missing ${label}. Run \`npm run seed\` first.`);
  return value;
}

function byKey<T>(rows: T[], key: (row: T) => string | undefined, label: string) {
  const map = new Map<string, T>();
  for (const row of rows) {
    const value = key(row);
    if (value) map.set(value, row);
  }
  return (value: string) => required(map.get(value), `${label} ${value}`);
}

function same(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function check(checks: Check[], label: string, actual: unknown, expected: unknown) {
  checks.push({ label, actual, expected, ok: same(actual, expected) });
}

function summaryValue(report: Awaited<ReturnType<typeof getReportPayload>>, label: string) {
  const item = report.summary.find((entry) => entry.label === label);
  return required(item, `report summary "${label}"`).value;
}

function sectionRows(report: Awaited<ReturnType<typeof getReportPayload>>, key: string) {
  return required(report.sections.find((section) => section.key === key), `report section "${key}"`).rows;
}

function startOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1, 0, 0, 0, 0);
}

function endOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59, 999);
}

async function main() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");
  const data = await loadSeedData();
  await connectDB();

  const [purchases, runs, invoices, orders, payments] = await Promise.all([
    Purchase.countDocuments(),
    ProductionRun.countDocuments(),
    Invoice.countDocuments(),
    Order.countDocuments(),
    Payment.countDocuments(),
  ]);
  if (purchases + runs + invoices + orders + payments > 0) {
    throw new Error("Benchmark requires a fresh seed. Run `npm run seed` before `npm run benchmark`.");
  }

  const checks: Check[] = [];
  const now = new Date();
  const range = { from: startOfMonth(now), to: endOfMonth(now) };

  const userRows = await User.find({ email: { $in: data.users.map((user) => user.email) } }).lean();
  const supplierRows = await Supplier.find({ name: { $in: data.suppliers.map((supplier) => supplier.name) } }).lean();
  const customerRows = await Customer.find({ name: { $in: data.customers.map((customer) => customer.name) } }).lean();
  const itemRows = await InventoryItem.find({ name: { $in: data.inventoryItems.map((item) => item.name) } }).lean();
  const productRows = await Product.find({ sku: { $in: data.products.map((product) => product.sku) } }).lean();

  const userByKey = byKey(userRows, (user) => data.users.find((entry) => entry.email === user.email)?.key, "user");
  const supplierByKey = byKey(supplierRows, (supplier) => data.suppliers.find((entry) => entry.name === supplier.name)?.key, "supplier");
  const customerByKey = byKey(customerRows, (customer) => data.customers.find((entry) => entry.name === customer.name)?.key, "customer");
  const itemByKey = byKey(itemRows, (item) => data.inventoryItems.find((entry) => entry.name === item.name)?.key, "inventory item");
  const productByKey = byKey(productRows, (product) => data.products.find((entry) => entry.sku === product.sku)?.key, "product");

  const admin = userByKey("admin");
  const productionUser = userByKey("production");
  const accountant = userByKey("accountant");
  const adminId = admin._id.toString();
  const productionId = productionUser._id.toString();
  const accountantId = accountant._id.toString();

  const productSpec = required(data.products.find((entry) => entry.key === data.benchmark.production.productKey), "benchmark product fixture");
  const product = productByKey(data.benchmark.production.productKey);
  const productId = product._id.toString();
  const bom = await BOM.findOne({ productId: product._id, isActive: true }).lean();
  required(bom, "active BOM");
  check(checks, "Seeded opening finished goods", (await getClosingBalance(productId)).closing, productSpec.openingQtyBase);

  const purchase = await withActor(productionId, () => createPurchase({
    supplierId: supplierByKey(data.benchmark.purchase.supplierKey)._id.toString(),
    invoiceRefNumber: data.benchmark.purchase.invoiceRefNumber,
    purchaseDate: now,
    status: "posted",
    lines: data.benchmark.purchase.lines.map((line) => ({
      itemId: itemByKey(line.itemKey)._id.toString(),
      qty: line.qty,
      unit: line.unit,
      ratePaisa: line.ratePaisa,
    })),
  }, productionId));
  check(checks, "Purchase lines posted", purchase.lines.length, data.benchmark.purchase.lines.length);

  const run = await withActor(productionId, () => createProductionRun({
    productId,
    runDate: now,
    issuedLines: data.benchmark.production.issuedLines.map((line) => ({
      itemId: itemByKey(line.itemKey)._id.toString(),
      qty: line.qty,
      unit: line.unit,
    })),
    actualOutputQty: data.benchmark.production.actualOutputQty,
    wastage: data.benchmark.production.wastage,
    status: "posted",
  }, productionId));

  check(checks, "Finished goods after run", (await getClosingBalance(productId)).closing, data.benchmark.expected.finishedGoodsAfterRun);

  const invoiceByOrder = new Map<string, Awaited<ReturnType<typeof approveOrder>>>();
  for (const orderSpec of data.benchmark.orders) {
    const customer = customerByKey(orderSpec.customerKey);
    const salesUser = userByKey(orderSpec.userKey);
    const salesUserId = salesUser._id.toString();
    const order = await withActor(salesUserId, () => createOrder({
      customerId: customer._id.toString(),
      salesmanId: salesUserId,
      lines: [{ productId, qty: orderSpec.qty }],
      requestedAt: now,
    }, salesUserId, "salesman"));

    const coverage = (order.stockCheckResult as Array<{ shortage?: number; covered?: boolean }> | null)?.[0];
    if (orderSpec.expected.approve) {
      const invoice = await withActor(adminId, () => approveOrder(order._id.toString(), adminId));
      invoiceByOrder.set(orderSpec.key, invoice);
      const lines = invoice.lines as Array<{ taxableValuePaisa: number; cgstPaisa: number; sgstPaisa: number; igstPaisa: number }>;
      const cgstPaisa = lines.reduce((total, line) => total + line.cgstPaisa, 0);
      const sgstPaisa = lines.reduce((total, line) => total + line.sgstPaisa, 0);
      const igstPaisa = lines.reduce((total, line) => total + line.igstPaisa, 0);
      const expected = orderSpec.expected;
      check(checks, `${orderSpec.key} place of supply`, invoice.placeOfSupplyState, customer.state);
      check(checks, `${orderSpec.key} taxable value`, invoice.taxableValuePaisa, expected.taxableValuePaisa);
      check(checks, `${orderSpec.key} CGST`, cgstPaisa, expected.cgstPaisa);
      check(checks, `${orderSpec.key} SGST`, sgstPaisa, expected.sgstPaisa);
      check(checks, `${orderSpec.key} IGST`, igstPaisa, expected.igstPaisa);
      check(checks, `${orderSpec.key} invoice total`, invoice.totalPaisa, expected.totalPaisa);

      if (orderSpec.expected.dispatch) {
        await withActor(adminId, () => dispatchInvoice({ invoiceId: invoice._id.toString() }, adminId));
        const refreshedOrder = await Order.findById(order._id).lean();
        check(checks, `${orderSpec.key} dispatch status`, refreshedOrder?.status, "dispatched");
        check(checks, "Finished goods after dispatch", (await getClosingBalance(productId)).closing, data.benchmark.expected.finishedGoodsAfterDispatch);
      }
    } else {
      const expected = orderSpec.expected;
      check(checks, `${orderSpec.key} coverage recorded`, coverage?.covered, false);
      check(checks, `${orderSpec.key} shortage`, coverage?.shortage, expected.shortageBaseQty);

      const intraState = customer.state === data.factory.homeState;
      const tax = calculateInvoiceTotals([{
        taxableValuePaisa: orderSpec.qty * product.sellingPricePaisa,
        gstRate: product.gstRate,
      }], intraState);
      check(checks, `${orderSpec.key} would-be taxable value`, tax.totalPaisa - tax.taxPaisa, expected.taxableValuePaisa);
      check(checks, `${orderSpec.key} would-be IGST`, tax.igstPaisa, expected.igstPaisa);
      check(checks, `${orderSpec.key} would-be total`, tax.totalPaisa, expected.totalPaisa);

      let approvalError: unknown;
      try {
        await withActor(adminId, () => approveOrder(order._id.toString(), adminId));
      } catch (error) {
        approvalError = error;
      }
      check(checks, `${orderSpec.key} approval blocked`, approvalError instanceof AppError ? approvalError.status : 0, 409);
      const shortage = approvalError instanceof AppError && typeof approvalError.details === "object" && approvalError.details !== null && "shortage" in approvalError.details
        ? (approvalError.details as { shortage?: number }).shortage
        : undefined;
      check(checks, `${orderSpec.key} approval shortage`, shortage, expected.shortageBaseQty);
      check(checks, `${orderSpec.key} remains submitted`, (await Order.findById(order._id).lean())?.status, "submitted");
    }
  }

  const paidOrder = invoiceByOrder.get(data.benchmark.payment.orderKey);
  const paidInvoice = required(paidOrder, "invoice for benchmark payment");
  await withActor(accountantId, () => recordPayment({
    invoiceId: paidInvoice._id.toString(),
    customerId: paidInvoice.customerId.toString(),
    amountPaisa: data.benchmark.payment.amountPaisa,
    method: data.benchmark.payment.method,
    paidAt: now,
    reference: data.benchmark.payment.reference,
  }, accountantId));
  check(checks, "Invoice outstanding after payment", await getOutstanding(paidInvoice._id.toString()), data.benchmark.payment.expectedOutstandingPaisa);

  for (const overhead of data.benchmark.overheads) {
    await withActor(accountantId, () => createOverhead({
      type: overhead.type,
      amountPaisa: overhead.amountPaisa,
      productionRunId: run._id.toString(),
    }, accountantId));
  }

  const refreshedRun = required(await ProductionRun.findById(run._id).lean(), "production run");
  const issuedLines = refreshedRun.issuedLines as Array<{ itemName?: string; variancePct?: number; flagged?: boolean }>;
  const oilLine = issuedLines.find((line) => line.itemName === itemByKey("oil").name);
  const pouchLine = issuedLines.find((line) => line.itemName === itemByKey("pouch").name);
  check(checks, "Yield variance", refreshedRun.yieldVariancePct, data.benchmark.expected.yieldVariancePct);
  check(checks, "Oil consumption variance", oilLine?.variancePct, data.benchmark.expected.oilVariancePct);
  check(checks, "Pouch consumption variance", pouchLine?.variancePct, data.benchmark.expected.pouchVariancePct);
  check(checks, "Oil variance flagged", oilLine?.flagged, Math.abs(data.benchmark.expected.oilVariancePct) > data.bom.tolerancePct);
  check(checks, "Pouch variance within tolerance", pouchLine?.flagged, Math.abs(data.benchmark.expected.pouchVariancePct) > data.bom.tolerancePct);
  check(checks, "Material cost", refreshedRun.materialCostPaisa, data.benchmark.expected.materialCostPaisa);
  check(checks, "Total run cost", (refreshedRun.materialCostPaisa ?? 0) + (refreshedRun.overheadPaisa ?? 0), data.benchmark.expected.totalCostPaisa);
  check(checks, "Cost per packet", refreshedRun.costPerPacketPaisa, data.benchmark.expected.costPerPacketPaisa);

  for (const balance of data.benchmark.expected.balances) {
    if ("itemKey" in balance) {
      check(checks, `${balance.itemKey} closing balance`, (await getClosingBalance(itemByKey(balance.itemKey)._id.toString())).closing, balance.closingBaseQty);
    } else {
      check(checks, `${balance.productKey} closing balance`, (await getClosingBalance(productByKey(balance.productKey)._id.toString())).closing, balance.closingBaseQty);
    }
  }

  const [sales, gst, purchaseReport, stock, production, paymentReport] = await Promise.all([
    getReportPayload("sales", range),
    getReportPayload("gst", range),
    getReportPayload("purchases", range),
    getReportPayload("stock", range),
    getReportPayload("production", range),
    getReportPayload("payments", range),
  ]);
  const costing = await getCostingReport({ ...range, productId });
  const costingRun = required(costing.runs.find((entry) => entry._id === run._id.toString()), "costing run");
  const costingProduct = required(costing.products.find((entry) => entry.productId === productId), "costing product");

  check(checks, "Sales report invoices", summaryValue(sales, "Invoices"), data.benchmark.expected.salesReport.invoices);
  check(checks, "Sales report taxable value", summaryValue(sales, "Taxable value"), data.benchmark.expected.salesReport.taxableValuePaisa);
  check(checks, "Sales report GST", summaryValue(sales, "GST"), data.benchmark.expected.salesReport.taxPaisa);
  check(checks, "Sales report total", summaryValue(sales, "Invoice value"), data.benchmark.expected.salesReport.totalPaisa);
  const approvedOrder = required(data.benchmark.orders.find((order) => order.expected.approve), "approved benchmark order");
  check(checks, "GST report taxable outward", summaryValue(gst, "Taxable outward"), data.benchmark.expected.salesReport.taxableValuePaisa);
  check(checks, "GST report CGST", summaryValue(gst, "CGST"), approvedOrder.expected.cgstPaisa);
  check(checks, "GST report SGST", summaryValue(gst, "SGST"), approvedOrder.expected.sgstPaisa);
  check(checks, "GST report IGST", summaryValue(gst, "IGST"), approvedOrder.expected.igstPaisa);
  check(checks, "Purchase report value", summaryValue(purchaseReport, "Purchase value"), data.benchmark.expected.purchaseReportValuePaisa);
  check(checks, "Production report posted runs", summaryValue(production, "Posted runs"), 1);
  check(checks, "Production report planned output", summaryValue(production, "Planned output"), data.bom.batchExpectedOutputQty);
  check(checks, "Production report actual output", summaryValue(production, "Actual output"), data.benchmark.production.actualOutputQty);
  check(checks, "Production report yield variance", summaryValue(production, "Yield variance"), data.benchmark.expected.yieldVariancePct);
  check(checks, "Payments report collections", summaryValue(paymentReport, "Collections"), data.benchmark.expected.collectionsPaisa);
  check(checks, "Payments report outstanding", summaryValue(paymentReport, "Outstanding"), data.benchmark.expected.outstandingPaisa);
  check(checks, "Costing report cost per packet", costingRun.costPerPacketPaisa, data.benchmark.expected.costPerPacketPaisa);
  check(checks, "Costing report total cost", costingRun.totalCostPaisa, data.benchmark.expected.totalCostPaisa);
  check(checks, "Costing report margin", costingRun.marginPaisa, data.benchmark.expected.marginPaisa);
  check(checks, "Costing product cost per packet", costingProduct.costPerPacketPaisa, data.benchmark.expected.costPerPacketPaisa);

  for (const balance of data.benchmark.expected.balances) {
    if (!("itemKey" in balance)) continue;
    const item = itemByKey(balance.itemKey);
    const section = data.inventoryItems.find((entry) => entry.key === balance.itemKey)?.category === "raw_material"
      ? "stock-raw_material"
      : data.inventoryItems.find((entry) => entry.key === balance.itemKey)?.category === "packaging"
        ? "stock-packaging"
        : "stock-finished_good";
    const row = sectionRows(stock, section).find((entry) => entry.item === item.name);
    check(checks, `${balance.itemKey} stock report closing`, row?.closing, balance.closingBaseQty);
  }

  const traceability = await verifyAllLedgerTraceability();
  check(checks, "Traceable ledger entries", traceability.failed.length, 0);
  const expectedInvoices = data.benchmark.orders.filter((order) => order.expected.approve).length;
  const expectedDispatches = data.benchmark.orders.filter((order) => order.expected.dispatch).length;
  check(checks, "Purchase count", await Purchase.countDocuments(), 1);
  check(checks, "Production run count", await ProductionRun.countDocuments(), 1);
  check(checks, "Invoice count", await Invoice.countDocuments(), expectedInvoices);
  check(checks, "Order count", await Order.countDocuments(), data.benchmark.orders.length);
  check(checks, "Payment count", await Payment.countDocuments(), 1);
  check(checks, "Dispatch count", await Dispatch.countDocuments(), expectedDispatches);

  console.log("\nPhase 11 benchmark checks");
  for (const entry of checks) {
    console.log(`${entry.ok ? "PASS" : "FAIL"}  ${entry.label}: ${JSON.stringify(entry.actual)} (expected ${JSON.stringify(entry.expected)})`);
  }
  const failures = checks.filter((entry) => !entry.ok);
  if (failures.length) {
    console.error(`\nBenchmark failed: ${failures.length} of ${checks.length} checks did not match.`);
    process.exitCode = 1;
  } else {
    console.log(`\nBenchmark passed: ${checks.length} checks matched.`);
  }

  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  await mongoose.disconnect().catch(() => undefined);
  process.exitCode = 1;
});
