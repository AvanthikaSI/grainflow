import { ClientSession, Types } from "mongoose";
import { AppError } from "@/src/lib/apiError";
import { InventoryItem, Product, StockBalance, StockLedgerEntry, StockLock } from "@/src/models";

const sourceTypes = ["opening_balance", "purchase", "production_issue", "production_output", "dispatch", "dispatch_return", "adjustment", "reversal"] as const;

export type StockMovementInput = {
  itemId: string;
  itemKind: "raw_material" | "packaging" | "finished_good";
  direction: "in" | "out";
  qtyBase: number;
  ratePaisaPerBaseUnit?: number;
  sourceType: (typeof sourceTypes)[number];
  sourceId: string;
  lineKey?: string;
  createdBy?: string;
  session?: ClientSession;
};

function objectId(value: string) {
  if (!Types.ObjectId.isValid(value)) throw new AppError(400, `Invalid identifier: ${value}`);
  return new Types.ObjectId(value);
}

export function calculatePeriodBalance(entries: Array<{ direction: "in" | "out"; qtyBase: number; createdAt: Date | string }>, from?: Date, to?: Date) {
  let opening = 0;
  let incoming = 0;
  let outgoing = 0;

  for (const entry of entries) {
    const at = entry.createdAt instanceof Date ? entry.createdAt : new Date(entry.createdAt);
    if (to && at > to) continue;
    const signed = entry.direction === "in" ? entry.qtyBase : -entry.qtyBase;
    if (from && at < from) {
      opening += signed;
      continue;
    }
    if (entry.direction === "in") incoming += entry.qtyBase;
    else outgoing += entry.qtyBase;
  }

  return { opening, incoming, outgoing, closing: opening + incoming - outgoing };
}

export async function getClosingBalance(itemId: string, asOf?: Date, session?: ClientSession) {
  const match: Record<string, unknown> = { itemId: objectId(itemId) };
  if (asOf) match.createdAt = { $lte: asOf };
  const aggregate = StockLedgerEntry.aggregate([
    { $match: match },
    { $group: { _id: "$direction", qty: { $sum: "$qtyBase" } } },
  ]);
  if (session) aggregate.session(session);
  const rows = await aggregate;
  const incoming = rows.find((row) => row._id === "in")?.qty ?? 0;
  const outgoing = rows.find((row) => row._id === "out")?.qty ?? 0;
  return { incoming, outgoing, closing: incoming - outgoing };
}

export async function getLedger(input: {
  itemId?: string;
  sourceType?: string;
  from?: Date;
  to?: Date;
  page?: number;
  limit?: number;
  session?: ClientSession;
}) {
  const filter: Record<string, any> = {};
  if (input.itemId) filter.itemId = objectId(input.itemId);
  if (input.sourceType) filter.sourceType = input.sourceType;
  if (input.from || input.to) {
    filter.createdAt = {};
    if (input.from) filter.createdAt.$gte = input.from;
    if (input.to) filter.createdAt.$lte = input.to;
  }

  const page = Math.max(input.page ?? 1, 1);
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 500);
  const [rows, total] = await Promise.all([
    StockLedgerEntry.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).session(input.session ?? null).lean(),
    StockLedgerEntry.countDocuments(filter).session(input.session ?? null),
  ]);

  return { rows, total, page, limit, pages: Math.ceil(total / limit) };
}

async function lockStockItem(itemId: string, session: ClientSession) {
  return StockLock.findOneAndUpdate(
    { itemId: objectId(itemId) },
    { $inc: { version: 1 } },
    { upsert: true, new: true, session },
  );
}

export async function reserveStock(itemId: string, qtyBase: number, session: ClientSession) {
  await lockStockItem(itemId, session);
  const lock = await StockLock.findOneAndUpdate(
    { itemId: objectId(itemId) },
    { $inc: { reservedBaseQty: qtyBase } },
    { upsert: true, new: true, session },
  );
  const balance = await getClosingBalance(itemId, undefined, session);
  const available = balance.closing - (lock?.reservedBaseQty ?? 0);
  if (available < 0) {
    throw new AppError(409, "Insufficient stock", { available: balance.closing, reserved: lock?.reservedBaseQty ?? 0, requested: qtyBase });
  }
  return { available, reserved: lock?.reservedBaseQty ?? 0 };
}

export async function releaseStock(itemId: string, qtyBase: number, session: ClientSession) {
  const lock = await StockLock.findOneAndUpdate(
    { itemId: objectId(itemId) },
    { $inc: { reservedBaseQty: -qtyBase }, $set: { updatedAt: new Date() } },
    { new: true, session },
  );
  if ((lock?.reservedBaseQty ?? 0) < 0) {
    throw new AppError(409, "Cannot release more stock than was reserved");
  }
}

export async function checkStockCoverage(productId: string, qtyBase: number, session?: ClientSession) {
  const product = await Product.findById(objectId(productId)).session(session ?? null).lean();
  if (!product) throw new AppError(404, "Product not found");
  const available = (await getClosingBalance(productId, undefined, session)).closing;
  return { productId, available, requested: qtyBase, covered: available >= qtyBase, shortage: Math.max(qtyBase - available, 0) };
}

export async function postStockMovement(input: StockMovementInput) {
  if (!Number.isInteger(input.qtyBase) || input.qtyBase <= 0) {
    throw new AppError(400, "qtyBase must be a whole number greater than zero");
  }
  if (!sourceTypes.includes(input.sourceType)) throw new AppError(400, "Invalid stock source type");
  const itemId = objectId(input.itemId);
  const sourceId = objectId(input.sourceId);

  if (input.direction === "out") {
    if (!input.session) throw new AppError(500, "Outbound stock movements must run inside a transaction");
    await lockStockItem(input.itemId, input.session);
    const balance = await getClosingBalance(input.itemId, undefined, input.session);
    if (balance.closing < input.qtyBase) {
      throw new AppError(409, "Insufficient stock", { available: balance.closing, requested: input.qtyBase });
    }
  }

  try {
    const created = await StockLedgerEntry.create([{
      itemId,
      itemKind: input.itemKind,
      direction: input.direction,
      qtyBase: input.qtyBase,
      ratePaisaPerBaseUnit: input.ratePaisaPerBaseUnit ?? 0,
      sourceType: input.sourceType,
      sourceId,
      lineKey: input.lineKey,
      createdBy: input.createdBy ? objectId(input.createdBy) : undefined,
    }], { session: input.session });
    return created[0];
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      throw new AppError(409, "This stock movement was already posted", { lineKey: input.lineKey });
    }
    throw error;
  }
}

export async function rebuildStockBalances() {
  const aggregate = StockLedgerEntry.aggregate([
    {
      $group: {
        _id: { itemId: "$itemId", itemKind: "$itemKind", direction: "$direction" },
        qty: { $sum: "$qtyBase" },
        lastLedgerAt: { $max: "$createdAt" },
      },
    },
  ]);
  const rows = await aggregate;
  const grouped = new Map<string, {
    itemId: Types.ObjectId;
    itemKind: string;
    incomingBaseQty: number;
    outgoingBaseQty: number;
    lastLedgerAt?: Date;
  }>();

  for (const row of rows) {
    const key = row._id.itemId.toString();
    const current = grouped.get(key) ?? {
      itemId: row._id.itemId,
      itemKind: row._id.itemKind,
      incomingBaseQty: 0,
      outgoingBaseQty: 0,
      lastLedgerAt: row.lastLedgerAt,
    };
    if (row._id.direction === "in") current.incomingBaseQty += row.qty;
    else current.outgoingBaseQty += row.qty;
    grouped.set(key, current);
  }

  const rebuiltAt = new Date();
  for (const item of grouped.values()) {
    const closingBaseQty = item.incomingBaseQty - item.outgoingBaseQty;
    await StockBalance.findOneAndUpdate(
      { itemId: item.itemId },
      {
        $set: {
          itemKind: item.itemKind,
          openingBaseQty: 0,
          incomingBaseQty: item.incomingBaseQty,
          outgoingBaseQty: item.outgoingBaseQty,
          closingBaseQty,
          lastLedgerAt: item.lastLedgerAt,
          rebuiltAt,
        },
      },
      { upsert: true },
    );
  }

  return grouped.size;
}

export async function verifyStockReconciliation() {
  const aggregate = StockLedgerEntry.aggregate([
    {
      $group: {
        _id: "$itemId",
        incoming: { $sum: { $cond: [{ $eq: ["$direction", "in"] }, "$qtyBase", 0] } },
        outgoing: { $sum: { $cond: [{ $eq: ["$direction", "out"] }, "$qtyBase", 0] } },
      },
    },
    { $addFields: { closing: { $subtract: ["$incoming", "$outgoing"] } } },
  ]);
  const [ledgerRows, cached] = await Promise.all([aggregate, StockBalance.find().lean()]);
  const cachedById = new Map(cached.map((row) => [row.itemId.toString(), row.closingBaseQty]));
  const mismatches = ledgerRows
    .filter((row) => cachedById.get(row._id.toString()) !== row.closing)
    .map((row) => ({ itemId: row._id.toString(), ledgerClosing: row.closing, cachedClosing: cachedById.get(row._id.toString()) ?? null }));
  return { itemCount: ledgerRows.length, mismatches };
}

export async function getStockSummary() {
  const rows = await StockLedgerEntry.aggregate([
    {
      $group: {
        _id: { itemId: "$itemId", itemKind: "$itemKind", direction: "$direction" },
        qty: { $sum: "$qtyBase" },
        lastLedgerAt: { $max: "$createdAt" },
      },
    },
  ]);

  const itemIds = rows.map((row) => row._id.itemId);
  const [items, products] = await Promise.all([
    InventoryItem.find({ _id: { $in: itemIds } }).lean(),
    Product.find({ _id: { $in: itemIds } }).lean(),
  ]);
  const metadata = new Map<string, { name: string; baseUnit: string; reorderLevel: number }>();
  for (const item of items) {
    metadata.set(item._id.toString(), { name: item.name, baseUnit: item.baseUnit, reorderLevel: item.reorderLevel ?? 0 });
  }
  for (const product of products) {
    metadata.set(product._id.toString(), { name: product.name, baseUnit: product.baseUnit, reorderLevel: 0 });
  }

  const summary = new Map<string, {
    itemId: string;
    itemKind: string;
    name: string;
    baseUnit: string;
    incomingBaseQty: number;
    outgoingBaseQty: number;
    closingBaseQty: number;
    reorderLevel: number;
    lastLedgerAt?: Date;
  }>();

  for (const row of rows) {
    const itemId = row._id.itemId.toString();
    const meta = metadata.get(itemId) ?? { name: "Item", baseUnit: "piece", reorderLevel: 0 };
    const current = summary.get(itemId) ?? {
      itemId,
      itemKind: row._id.itemKind,
      name: meta.name,
      baseUnit: meta.baseUnit,
      incomingBaseQty: 0,
      outgoingBaseQty: 0,
      closingBaseQty: 0,
      reorderLevel: meta.reorderLevel,
      lastLedgerAt: row.lastLedgerAt,
    };
    if (row._id.direction === "in") current.incomingBaseQty += row.qty;
    else current.outgoingBaseQty += row.qty;
    current.closingBaseQty = current.incomingBaseQty - current.outgoingBaseQty;
    summary.set(itemId, current);
  }

  return Array.from(summary.values()).map((row) => ({
    ...row,
    low: row.reorderLevel > 0 && row.closingBaseQty <= row.reorderLevel,
  }));
}

export async function getInventoryValuationPaisa() {
  const rows = await StockLedgerEntry.aggregate([
    {
      $group: {
        _id: { itemId: "$itemId", direction: "$direction" },
        qty: { $sum: "$qtyBase" },
        value: { $sum: { $multiply: ["$qtyBase", "$ratePaisaPerBaseUnit"] } },
      },
    },
  ]);
  let value = 0;
  for (const row of rows) {
    value += row._id.direction === "in" ? row.value : -row.value;
  }
  return Math.max(Math.round(value), 0);
}
