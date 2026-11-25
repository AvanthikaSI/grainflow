import { connectDB } from "@/src/lib/db";
import { getStockSummary } from "@/src/lib/ledger";
import { BOM, Dispatch, Order, Product } from "@/src/models";

const openStatuses = ["approved", "invoiced"];

type LeanBom = {
  _id: { toString(): string };
  productId: { toString(): string };
  version: number;
  batchExpectedOutputQty: number;
};

type LeanProduct = {
  _id: { toString(): string };
  name: string;
  sku?: string;
  baseUnit?: string;
  isActive?: boolean;
};

type LeanOrder = {
  _id: { toString(): string };
  status: string;
  invoiceId?: { toString(): string } | null;
  lines: Array<{ productId: { toString(): string }; productName?: string; qty: number }>;
};

type LeanDispatch = {
  invoiceId?: { toString(): string } | null;
  lines: Array<{ productId: { toString(): string }; qty: number }>;
};

export async function getPlanningSnapshot() {
  await connectDB();
  const [stock, orders, boms, products] = await Promise.all([
    getStockSummary(),
    Order.find({ status: { $in: openStatuses } }).select("status invoiceId lines").lean() as Promise<LeanOrder[]>,
    BOM.find({ isActive: true, effectiveFrom: { $lte: new Date() } }).sort({ version: -1 }).lean() as Promise<LeanBom[]>,
    Product.find({ isActive: true }).lean() as Promise<LeanProduct[]>,
  ]);

  const invoiceIds = orders
    .map((order) => order.invoiceId?.toString())
    .filter((invoiceId): invoiceId is string => Boolean(invoiceId));
  const dispatches = invoiceIds.length
    ? await Dispatch.find({ invoiceId: { $in: invoiceIds }, status: "active" })
      .select("invoiceId lines")
      .lean() as LeanDispatch[]
    : [];

  const stockByItem = new Map(stock.map((row) => [row.itemId, row]));
  const latestBom = new Map<string, LeanBom>();
  for (const bom of boms) {
    const productId = bom.productId.toString();
    if (!latestBom.has(productId)) latestBom.set(productId, bom);
  }

  const demand = new Map<string, { qty: number; dispatchedQty: number; orderIds: Set<string>; productName?: string }>();
  for (const order of orders) {
    for (const line of order.lines) {
      const productId = line.productId.toString();
      const entry = demand.get(productId) ?? { qty: 0, dispatchedQty: 0, orderIds: new Set<string>(), productName: line.productName };
      entry.qty += Number(line.qty ?? 0);
      entry.orderIds.add(order._id.toString());
      demand.set(productId, entry);
    }
  }
  for (const dispatch of dispatches) {
    for (const line of dispatch.lines) {
      const entry = demand.get(line.productId.toString());
      if (entry) entry.dispatchedQty += Number(line.qty ?? 0);
    }
  }

  const demandRows = Array.from(demand.entries()).map(([productId, entry]) => {
    const product = products.find((row) => row._id.toString() === productId);
    const stockRow = stockByItem.get(productId);
    const onHand = Number(stockRow?.closingBaseQty ?? 0);
    const bom = latestBom.get(productId);
    const openQty = Math.max(entry.qty - entry.dispatchedQty, 0);
    const shortfall = Math.max(0, openQty - onHand);
    return {
      productId,
      productName: product?.name ?? entry.productName ?? "Product",
      sku: product?.sku ?? "",
      baseUnit: product?.baseUnit ?? "packet",
      orderedQty: entry.qty,
      dispatchedQty: entry.dispatchedQty,
      openQty,
      onHandQty: onHand,
      shortfallQty: shortfall,
      orderCount: entry.orderIds.size,
      bomVersion: bom?.version ?? null,
      batchOutputQty: bom?.batchExpectedOutputQty ?? null,
      suggestedBatches: bom && shortfall > 0 ? Math.ceil(shortfall / bom.batchExpectedOutputQty) : 0,
      hasBom: Boolean(bom),
    };
  }).filter((row) => row.openQty > 0)
    .sort((left, right) => Number(right.shortfallQty > 0) - Number(left.shortfallQty > 0) || right.openQty - left.openQty);

  const lowStock = stock
    .filter((row) => row.itemKind !== "finished_good" && row.reorderLevel > 0 && row.closingBaseQty <= row.reorderLevel)
    .map((row) => ({
      itemId: row.itemId,
      name: row.name,
      itemKind: row.itemKind,
      baseUnit: row.baseUnit,
      closingBaseQty: row.closingBaseQty,
      reorderLevel: row.reorderLevel,
      shortfallQty: Math.max(0, row.reorderLevel - row.closingBaseQty),
    }))
    .sort((left, right) => right.shortfallQty - left.shortfallQty);

  return {
    generatedAt: new Date(),
    openOrderCount: orders.length,
    summary: {
      openDemandQty: demandRows.reduce((sum, row) => sum + row.openQty, 0),
      shortfallQty: demandRows.reduce((sum, row) => sum + row.shortfallQty, 0),
      suggestedBatches: demandRows.reduce((sum, row) => sum + row.suggestedBatches, 0),
      lowStockCount: lowStock.length,
    },
    demand: demandRows,
    lowStock,
  };
}
