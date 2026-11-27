import { calculateMarginPaisa } from "@/src/lib/costing";
import { connectDB } from "@/src/lib/db";
import { getInventoryValuationPaisa, getStockSummary } from "@/src/lib/ledger";
import { getSettings } from "@/src/lib/settings";
import { canAccess, type Role } from "@/src/lib/rbac";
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

export type DashboardActor = {
  id?: string;
  role?: Role;
};

export type OwnerStockRow = {
  id: string;
  name: string;
  kind: string;
  baseUnit: string;
  closingBaseQty: number;
  reorderLevel: number;
  low: boolean;
  lastLedgerAt?: Date;
};

export type OwnerDashboardSnapshot = {
  factoryName: string;
  ownerName: string;
  generatedAt: Date;
  todayOrders: {
    total: number;
    byStatus: Array<{ status: string; count: number }>;
    recent: Array<{
      id: string;
      customerName: string;
      status: string;
      requestedAt: Date;
      lineCount: number;
      totalPaisa: number;
    }>;
  };
  stock: {
    finished: OwnerStockRow[];
    materials: OwnerStockRow[];
    lowCount: number;
    finishedThreshold: number;
    thresholdPct: number;
  };
  variance: {
    totalFlagged: number;
    runs: Array<{
      id: string;
      productName: string;
      runDate: Date;
      plannedOutputQty: number;
      actualOutputQty: number;
      yieldVariancePct: number;
      flags: string[];
    }>;
  };
  costs: Array<{
    productId: string;
    productName: string;
    sku: string;
    runId: string;
    runDate: Date;
    costPerPacketPaisa: number;
    sellingPricePaisa: number;
    marginPaisa: number;
    marginPct: number;
  }>;
  outstanding: {
    totalPaisa: number;
    customers: Array<{ customerId: string; customerName: string; invoiceCount: number; outstandingPaisa: number }>;
  };
};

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

export function dashboardOrderFilter(actor: DashboardActor): Record<string, unknown> {
  if (!canAccess(actor.role, "orders.read")) return { _id: { $exists: false } };
  if (actor.role === "salesman") return actor.id ? { salesmanId: actor.id } : { _id: { $exists: false } };
  return {};
}

export async function getDashboardSnapshot(actor: DashboardActor = {}): Promise<DashboardSnapshot> {
  await connectDB();
  const canReadOrders = canAccess(actor.role, "orders.read");
  const canReadInvoices = canAccess(actor.role, "invoices.read");
  const canReadProduction = canAccess(actor.role, "production-runs.read");
  const canReadStock = canAccess(actor.role, "stock.read");
  const canReadPayments = canAccess(actor.role, "payments.read");
  const canReadAudits = canAccess(actor.role, "audit-logs.read");

  const [settings, ordersToday, monthRevenueRows, productionRows, inventoryValuePaisa, outstandingRows] = await Promise.all([
    getSettings(),
    canReadOrders ? Order.countDocuments({ ...dashboardOrderFilter(actor), requestedAt: { $gte: startOfToday() } }) : Promise.resolve(0),
    canReadInvoices ? aggregateRevenue(actor) : Promise.resolve([] as Awaited<ReturnType<typeof aggregateRevenue>>),
    canReadProduction ? aggregateProduction() : Promise.resolve({ outputQty: 0, runCount: 0 }),
    canReadStock ? getInventoryValuationPaisa() : Promise.resolve(0),
    canReadPayments ? aggregateOutstanding(actor) : Promise.resolve([] as Awaited<ReturnType<typeof aggregateOutstanding>>),
  ]);

  const orders = canReadOrders
    ? await Order.find(dashboardOrderFilter(actor)).sort({ requestedAt: -1 }).limit(6)
      .populate("customerId", "name state type")
      .lean()
    : [];
  const runs = canReadProduction
    ? await ProductionRun.find({ status: "posted" }).sort({ runDate: -1 }).limit(12)
      .populate("productId", "name baseUnit cartonSize")
      .lean()
    : [];
  const stockRows = canReadStock ? await getStockSummary() : [];
  const audits = canReadAudits
    ? await AuditLog.find().sort({ at: -1 }).limit(6).populate("userId", "name role").lean()
    : [];
  const owner = settings.ownerName ? null : await User.findOne({ role: "owner", isActive: true }).select("name").lean();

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

export async function getNavigationCounts(actor: DashboardActor = {}) {
  await connectDB();
  const [submittedOrders, flaggedRuns] = await Promise.all([
    canAccess(actor.role, "orders.read")
      ? Order.countDocuments({ ...dashboardOrderFilter(actor), status: "submitted" })
      : Promise.resolve(0),
    canAccess(actor.role, "production-runs.read")
      ? ProductionRun.countDocuments({ status: "posted", "varianceFlags.0": { $exists: true } })
      : Promise.resolve(0),
  ]);
  return { orders: submittedOrders, production: flaggedRuns };
}

async function scopedInvoiceMatch(actor: DashboardActor = {}): Promise<Record<string, unknown>> {
  if (actor.role !== "salesman") return {};
  if (!actor.id) return { _id: { $exists: false } };
  const orderIds = await Order.find({ salesmanId: actor.id }).distinct("_id");
  return { orderId: { $in: orderIds } };
}

async function aggregateRevenue(actor: DashboardActor = {}) {
  const scopeMatch = await scopedInvoiceMatch(actor);
  const aggregate = Invoice.aggregate([
    { $match: { status: "active", invoiceDate: { $gte: startOfMonth() }, ...scopeMatch } },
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

async function aggregateOutstanding(actor: DashboardActor = {}) {
  const scopeMatch = await scopedInvoiceMatch(actor);
  const aggregate = Invoice.aggregate([
    { $match: { status: "active", ...scopeMatch } },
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

function marginPercent(sellingPricePaisa: number, marginPaisa: number) {
  if (sellingPricePaisa <= 0) return 0;
  return Math.round((marginPaisa / sellingPricePaisa) * 10000) / 100;
}

export async function getOwnerDashboardSnapshot(): Promise<OwnerDashboardSnapshot> {
  await connectDB();
  const settings = await getSettings();
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [orderStatusRows, recentOrders, stockRows, productionRows, flaggedTotal, flaggedRuns, costRows, outstandingRows] = await Promise.all([
    Order.aggregate([
      { $match: { requestedAt: { $gte: startOfToday() } } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]) as Promise<Array<{ _id: string; count: number }>>,
    Order.find({ requestedAt: { $gte: startOfToday() } })
      .sort({ requestedAt: -1 })
      .limit(8)
      .populate("customerId", "name")
      .lean(),
    getStockSummary(),
    ProductionRun.aggregate([
      { $match: { status: "posted", runDate: { $gte: thirtyDaysAgo } } },
      { $group: { _id: null, outputQty: { $sum: "$actualOutputQty" }, runCount: { $sum: 1 } } },
    ]) as Promise<Array<{ outputQty: number; runCount: number }>>,
    ProductionRun.countDocuments({ status: "posted", "varianceFlags.0": { $exists: true } }),
    ProductionRun.find({ status: "posted", "varianceFlags.0": { $exists: true } })
      .sort({ runDate: -1, createdAt: -1 })
      .limit(6)
      .populate("productId", "name sku")
      .lean(),
    ProductionRun.aggregate([
      { $match: { status: "posted" } },
      { $sort: { runDate: -1, createdAt: -1 } },
      {
        $group: {
          _id: "$productId",
          runId: { $first: "$_id" },
          runDate: { $first: "$runDate" },
          costPerPacketPaisa: { $first: "$costPerPacketPaisa" },
          actualOutputQty: { $first: "$actualOutputQty" },
        },
      },
      { $lookup: { from: "products", localField: "_id", foreignField: "_id", as: "product" } },
      { $unwind: { path: "$product", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          productId: "$_id",
          runId: 1,
          runDate: 1,
          costPerPacketPaisa: 1,
          actualOutputQty: 1,
          productName: { $ifNull: ["$product.name", "Product"] },
          sku: { $ifNull: ["$product.sku", ""] },
          sellingPricePaisa: { $ifNull: ["$product.sellingPricePaisa", 0] },
        },
      },
      { $sort: { productName: 1 } },
    ]) as Promise<Array<{
      productId: unknown;
      runId: unknown;
      runDate: Date;
      costPerPacketPaisa: number;
      actualOutputQty: number;
      productName: string;
      sku: string;
      sellingPricePaisa: number;
    }>>,
    Invoice.aggregate([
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
      { $addFields: { outstandingPaisa: { $subtract: ["$totalPaisa", "$paidPaisa"] } } },
      { $match: { outstandingPaisa: { $gt: 0 } } },
      { $group: { _id: "$customerId", outstandingPaisa: { $sum: "$outstandingPaisa" }, invoiceCount: { $sum: 1 } } },
      { $sort: { outstandingPaisa: -1 } },
      { $lookup: { from: "customers", localField: "_id", foreignField: "_id", as: "customer" } },
      { $unwind: { path: "$customer", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          customerId: "$_id",
          customerName: { $ifNull: ["$customer.name", "Customer"] },
          outstandingPaisa: 1,
          invoiceCount: 1,
        },
      },
    ]) as Promise<Array<{ customerId: unknown; customerName: string; outstandingPaisa: number; invoiceCount: number }>>,
  ]);

  const owner = settings.ownerName ? null : await User.findOne({ role: "owner", isActive: true }).select("name").lean();
  const averageOutput = (productionRows[0]?.runCount ?? 0) > 0
    ? (productionRows[0]?.outputQty ?? 0) / (productionRows[0]?.runCount ?? 1)
    : 0;
  const thresholdPct = settings.lowStockThresholdPct ?? 20;
  const finishedThreshold = Math.round(averageOutput * (thresholdPct / 100));

  const stock = stockRows.map<OwnerStockRow>((row) => {
    const reorderLevel = row.itemKind === "finished_good" ? finishedThreshold : row.reorderLevel;
    return {
      id: row.itemId,
      name: row.name,
      kind: row.itemKind,
      baseUnit: row.baseUnit,
      closingBaseQty: row.closingBaseQty,
      reorderLevel,
      low: reorderLevel > 0 && row.closingBaseQty <= reorderLevel,
      lastLedgerAt: row.lastLedgerAt,
    };
  }).sort((left, right) => Number(right.low) - Number(left.low) || left.name.localeCompare(right.name));

  const orderStatuses = ["submitted", "approved", "rejected", "invoiced", "dispatched"];
  const countByStatus = new Map(orderStatusRows.map((row) => [row._id, row.count]));
  const byStatus = orderStatuses.map((status) => ({ status, count: countByStatus.get(status) ?? 0 }));
  const todayOrders = Array.from(countByStatus.values()).reduce((sum, count) => sum + count, 0);

  const recentOrderRows = recentOrders as unknown as Array<{
    _id: { toString(): string };
    customerId?: { name?: string } | null;
    status: string;
    requestedAt: Date;
    lines: Array<{ qty: number; unitPricePaisa: number }>;
  }>;

  const costs = costRows
    .map((row) => {
      const sellingPricePaisa = Number(row.sellingPricePaisa ?? 0);
      const costPerPacketPaisa = Number(row.costPerPacketPaisa ?? 0);
      const marginPaisa = calculateMarginPaisa(sellingPricePaisa, costPerPacketPaisa);
      return {
        productId: String(row.productId ?? ""),
        productName: row.productName,
        sku: row.sku,
        runId: String(row.runId ?? ""),
        runDate: row.runDate,
        costPerPacketPaisa,
        sellingPricePaisa,
        marginPaisa,
        marginPct: marginPercent(sellingPricePaisa, marginPaisa),
      };
    })
    .filter((row) => row.costPerPacketPaisa > 0);

  const flaggedRunRows = flaggedRuns as unknown as Array<{
    _id: { toString(): string };
    productId?: { name?: string } | null;
    runDate: Date;
    plannedOutputQty: number;
    actualOutputQty: number;
    yieldVariancePct?: number;
    varianceFlags?: string[];
  }>;

  const outstandingTotal = outstandingRows.reduce((sum, row) => sum + Number(row.outstandingPaisa ?? 0), 0);

  return {
    factoryName: settings.factoryName ?? "Your factory",
    ownerName: settings.ownerName ?? owner?.name ?? "there",
    generatedAt: new Date(),
    todayOrders: {
      total: todayOrders,
      byStatus,
      recent: recentOrderRows.map((order) => ({
        id: order._id.toString(),
        customerName: order.customerId?.name ?? "Customer",
        status: order.status,
        requestedAt: order.requestedAt,
        lineCount: order.lines.length,
        totalPaisa: order.lines.reduce((sum, line) => sum + line.qty * line.unitPricePaisa, 0),
      })),
    },
    stock: {
      finished: stock.filter((row) => row.kind === "finished_good").slice(0, 6),
      materials: stock.filter((row) => row.kind !== "finished_good").slice(0, 6),
      lowCount: stock.filter((row) => row.low).length,
      finishedThreshold,
      thresholdPct,
    },
    variance: {
      totalFlagged: flaggedTotal,
      runs: flaggedRunRows.map((run) => ({
        id: run._id.toString(),
        productName: run.productId?.name ?? "Product",
        runDate: run.runDate,
        plannedOutputQty: Number(run.plannedOutputQty ?? 0),
        actualOutputQty: Number(run.actualOutputQty ?? 0),
        yieldVariancePct: Number(run.yieldVariancePct ?? 0),
        flags: run.varianceFlags ?? [],
      })),
    },
    costs,
    outstanding: {
      totalPaisa: outstandingTotal,
      customers: outstandingRows.slice(0, 6).map((row) => ({
        customerId: String(row.customerId ?? ""),
        customerName: row.customerName,
        invoiceCount: Number(row.invoiceCount ?? 0),
        outstandingPaisa: Number(row.outstandingPaisa ?? 0),
      })),
    },
  };
}
