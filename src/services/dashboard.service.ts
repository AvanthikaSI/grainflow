import { connectDB } from "@/src/lib/db";
import { getInventoryValuationPaisa, getStockSummary } from "@/src/lib/ledger";
import { getSettings } from "@/src/lib/settings";
import { AuditLog, Invoice, Order, ProductionRun, User } from "@/src/models";

function startOfToday() {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date;
}

function startOfMonth() {
  const date = new Date();
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

export type DashboardSnapshot = {
  workspaceName: string;
  ownerName: string;
  generatedAt: Date;
  metrics: {
    ordersToday: number;
    monthRevenuePaisa: number;
    productionOutputQty: number;
    inventoryValuePaisa: number;
    outstandingPaisa: number;
    flaggedRuns: number;
    lowStockItems: number;
  };
  orders: Array<Record<string, unknown>>;
  stock: Array<Record<string, unknown>>;
  production: Array<Record<string, unknown>>;
  costs: Array<Record<string, unknown>>;
  audits: Array<Record<string, unknown>>;
};

export async function getDashboardSnapshot(): Promise<DashboardSnapshot> {
  await connectDB();
  const [settings, ordersToday, monthRevenueRows, productionRows, inventoryValuePaisa, outstandingRows] = await Promise.all([
    getSettings(),
    Order.countDocuments({ requestedAt: { $gte: startOfToday() } }),
    aggregateRevenue(),
    aggregateProduction(),
    getInventoryValuationPaisa(),
    aggregateOutstanding(),
  ]);

  const [orders, runs, stockRows, audits, owner] = await Promise.all([
    Order.find().sort({ requestedAt: -1 }).limit(6)
      .populate("customerId", "name state type")
      .lean(),
    ProductionRun.find({ status: "posted" }).sort({ runDate: -1 }).limit(12)
      .populate("productId", "name baseUnit cartonSize")
      .lean(),
    getStockSummary(),
    AuditLog.find().sort({ at: -1 }).limit(6).populate("userId", "name role").lean(),
    settings.ownerName ? null : User.findOne({ role: "owner", isActive: true }).select("name").lean(),
  ]);

  const averageOutput = productionRows.outputQty && productionRows.runCount
    ? productionRows.outputQty / productionRows.runCount
    : 0;
  const thresholdPct = settings.lowStockThresholdPct ?? 20;

  const stock = stockRows.map((row) => {
    const threshold = row.itemKind === "finished_good" ? Math.round(averageOutput * (thresholdPct / 100)) : row.reorderLevel;
    return {
      id: row.itemId,
      name: row.name,
      kind: row.itemKind,
      baseUnit: row.baseUnit,
      closingBaseQty: row.closingBaseQty,
      reorderLevel: threshold,
      low: threshold > 0 && row.closingBaseQty <= threshold,
      lastLedgerAt: row.lastLedgerAt,
    };
  }).sort((a, b) => Number(b.low) - Number(a.low) || String(a.name).localeCompare(String(b.name)));

  const seenProducts = new Set<string>();
  const costs = runs
    .filter((run) => {
      const key = run.productId?._id?.toString() ?? String(run.productId);
      if (seenProducts.has(key)) return false;
      seenProducts.add(key);
      return run.costPerPacketPaisa > 0;
    })
    .map((run) => ({
      productId: run.productId?._id?.toString() ?? String(run.productId),
      productName: run.productId?.name ?? "Product",
      runId: run._id.toString(),
      costPerPacketPaisa: run.costPerPacketPaisa,
      materialCostPaisa: run.materialCostPaisa,
      overheadPaisa: run.overheadPaisa,
      actualOutputQty: run.actualOutputQty,
      runDate: run.runDate,
    }));

  const production = runs.map((run) => ({
    id: run._id.toString(),
    productName: run.productId?.name ?? "Product",
    plannedOutputQty: run.plannedOutputQty,
    actualOutputQty: run.actualOutputQty,
    yieldVariancePct: run.yieldVariancePct ?? 0,
    flags: run.varianceFlags ?? [],
    runDate: run.runDate,
  }));

  return {
    workspaceName: settings.factoryName ?? "Your factory",
    ownerName: settings.ownerName ?? owner?.name ?? "there",
    generatedAt: new Date(),
    metrics: {
      ordersToday,
      monthRevenuePaisa: monthRevenueRows[0]?.total ?? 0,
      productionOutputQty: productionRows.outputQty,
      inventoryValuePaisa,
      outstandingPaisa: outstandingRows[0]?.outstanding ?? 0,
      flaggedRuns: production.filter((run) => run.flags.length > 0).length,
      lowStockItems: stock.filter((item) => item.low).length,
    },
    orders: orders.map((order) => ({
      id: order._id.toString(),
      customerName: (order.customerId as { name?: string } | null)?.name ?? "Customer",
      status: order.status,
      requestedAt: order.requestedAt,
      lineCount: order.lines.length,
      lines: (order.lines as Array<{ productName?: string; qty: number }>).map((line) => ({ productName: line.productName, qty: line.qty })),
    })),
    stock,
    production,
    costs,
    audits: audits.map((audit) => ({
      id: audit._id.toString(),
      collectionName: audit.collectionName,
      action: audit.action,
      documentId: audit.documentId.toString(),
      userName: (audit.userId as { name?: string } | null)?.name ?? "System",
      at: audit.at,
    })),
  };
}

export async function getNavigationCounts() {
  await connectDB();
  const [submittedOrders, flaggedRuns] = await Promise.all([
    Order.countDocuments({ status: "submitted" }),
    ProductionRun.countDocuments({ "varianceFlags.0": { $exists: true } }),
  ]);
  return { orders: submittedOrders, production: flaggedRuns };
}

async function aggregateRevenue() {
  const aggregate = Invoice.aggregate([
    { $match: { status: "active", invoiceDate: { $gte: startOfMonth() } } },
    { $group: { _id: null, total: { $sum: "$totalPaisa" } } },
  ]);
  return (await aggregate) as unknown as Array<{ total: number }>;
}

async function aggregateProduction() {
  const rows = await ProductionRun.aggregate([
    { $match: { status: "posted", runDate: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } } },
    { $group: { _id: null, outputQty: { $sum: "$actualOutputQty" }, runCount: { $sum: 1 } } },
  ]) as unknown as Array<{ outputQty: number; runCount: number }>;
  return rows[0] ?? { outputQty: 0, runCount: 0 };
}

async function aggregateOutstanding() {
  const aggregate = Invoice.aggregate([
    { $match: { status: "active" } },
    {
      $lookup: {
        from: "payments",
        let: { invoiceId: "$_id" },
        pipeline: [
          { $match: { $expr: { $and: [{ $eq: ["$invoiceId", "$$invoiceId"] }, { $eq: ["$status", "active"] }] } } },
          { $group: { _id: null, paid: { $sum: "$amountPaisa" } } },
        ],
        as: "payments",
      },
    },
    { $addFields: { paidPaisa: { $ifNull: [{ $arrayElemAt: ["$payments.paid", 0] }, 0] } } },
    { $group: { _id: null, outstanding: { $sum: { $subtract: ["$totalPaisa", "$paidPaisa"] } } } },
  ]);
  return (await aggregate) as unknown as Array<{ outstanding: number }>;
}
