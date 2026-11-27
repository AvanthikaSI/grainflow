import { ClientSession, Types } from "mongoose";
import { AppError } from "@/src/lib/apiError";
import { paisaFromRateSubPaisa, valuePaisaFromSubPaisaRate } from "@/src/lib/costing";
import { supportsTransactions } from "@/src/lib/transactions";
import { InventoryItem, Product, StockBalance, StockBatch, StockLedgerEntry, StockLock } from "@/src/models";

const sourceTypes = ["opening_balance", "purchase", "production_issue", "production_output", "dispatch", "dispatch_return", "adjustment", "reversal"] as const;

export type StockMovementInput = {
  itemId: string;
  itemKind: "raw_material" | "packaging" | "finished_good";
  direction: "in" | "out";
  qtyBase: number;
  ratePaisaPerBaseUnit?: number;
  rateSubPaisaPerBaseUnit?: number;
  totalValuePaisa?: number;
  sourceType: (typeof sourceTypes)[number];
  sourceId: string;
  lineKey?: string;
  batchId?: string;
  batchNumber?: string;
  expiryDate?: Date;
  allowNegative?: boolean;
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

export function getCurrentBalance(itemId: string, asOf?: Date, session?: ClientSession) {
  return getClosingBalance(itemId, asOf, session);
}

export async function getLedger(input: {
  itemId?: string;
  sourceType?: string;
  sourceId?: string;
  entryId?: string;
  from?: Date;
  to?: Date;
  page?: number;
  limit?: number;
  session?: ClientSession;
}) {
  const filter: Record<string, any> = {};
  if (input.itemId) filter.itemId = objectId(input.itemId);
  if (input.sourceType) filter.sourceType = input.sourceType;
  if (input.sourceId) filter.sourceId = objectId(input.sourceId);
  if (input.entryId) filter._id = objectId(input.entryId);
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

async function lockStockItem(itemId: string, session?: ClientSession) {
  return StockLock.findOneAndUpdate(
    { itemId: objectId(itemId) },
    { $inc: { version: 1 } },
    { upsert: true, returnDocument: "after", ...(session ? { session } : {}) },
  );
}

export async function reserveStock(itemId: string, qtyBase: number, session?: ClientSession) {
  await lockStockItem(itemId, session);
  const lock = await StockLock.findOneAndUpdate(
    { itemId: objectId(itemId) },
    { $inc: { reservedBaseQty: qtyBase } },
    { upsert: true, returnDocument: "after", ...(session ? { session } : {}) },
  );
  const balance = await getClosingBalance(itemId, undefined, session);
  const available = balance.closing - (lock?.reservedBaseQty ?? 0);
  if (available < 0) {
    throw new AppError(409, "Insufficient stock", { available: balance.closing, reserved: lock?.reservedBaseQty ?? 0, requested: qtyBase });
  }
  return { available, reserved: lock?.reservedBaseQty ?? 0 };
}

export async function releaseStock(itemId: string, qtyBase: number, session?: ClientSession) {
  const lock = await StockLock.findOneAndUpdate(
    { itemId: objectId(itemId) },
    { $inc: { reservedBaseQty: -qtyBase }, $set: { updatedAt: new Date() } },
    { returnDocument: "after", ...(session ? { session } : {}) },
  );
  if ((lock?.reservedBaseQty ?? 0) < 0) {
    throw new AppError(409, "Cannot release more stock than was reserved");
  }
}

export async function checkStockCoverage(productId: string, qtyBase: number, session?: ClientSession) {
  const [product, balance, lock] = await Promise.all([
    Product.findById(objectId(productId)).session(session ?? null).lean(),
    getClosingBalance(productId, undefined, session),
    StockLock.findOne({ itemId: objectId(productId) }).session(session ?? null).lean(),
  ]);
  if (!product) throw new AppError(404, "Product not found");
  const reserved = lock?.reservedBaseQty ?? 0;
  const available = balance.closing - reserved;
  return { productId, available, reserved, requested: qtyBase, covered: available >= qtyBase, shortage: Math.max(qtyBase - available, 0) };
}

export async function postStockMovement(input: StockMovementInput) {
  if (!Number.isInteger(input.qtyBase) || input.qtyBase <= 0) {
    throw new AppError(400, "qtyBase must be a whole number greater than zero");
  }
  if (!sourceTypes.includes(input.sourceType)) throw new AppError(400, "Invalid stock source type");
  const itemId = objectId(input.itemId);
  const sourceId = objectId(input.sourceId);
  const batchId = input.batchId ? objectId(input.batchId) : undefined;

  if (input.direction === "out") {
    if (!input.session && (await supportsTransactions())) {
      throw new AppError(500, "Outbound stock movements must run inside a transaction");
    }
    await lockStockItem(input.itemId, input.session);
    const balance = await getClosingBalance(input.itemId, undefined, input.session);
    if (!input.allowNegative && balance.closing < input.qtyBase) {
      throw new AppError(409, "Insufficient stock", { available: balance.closing, requested: input.qtyBase });
    }
  }

  try {
    const rateSubPaisa = input.rateSubPaisaPerBaseUnit;
    const ratePaisa = input.ratePaisaPerBaseUnit
      ?? (rateSubPaisa !== undefined ? paisaFromRateSubPaisa(rateSubPaisa) : 0);
    const totalValuePaisa = input.totalValuePaisa
      ?? (rateSubPaisa !== undefined
        ? valuePaisaFromSubPaisaRate(input.qtyBase, rateSubPaisa)
        : Math.round(input.qtyBase * ratePaisa));
    const created = await StockLedgerEntry.create([{
      itemId,
      itemKind: input.itemKind,
      direction: input.direction,
      qtyBase: input.qtyBase,
      ratePaisaPerBaseUnit: ratePaisa,
      rateSubPaisaPerBaseUnit: rateSubPaisa,
      totalValuePaisa,
      sourceType: input.sourceType,
      sourceId,
      lineKey: input.lineKey,
      batchId,
      batchNumber: input.batchNumber,
      expiryDate: input.expiryDate,
      createdBy: input.createdBy ? objectId(input.createdBy) : undefined,
    }], input.session ? { session: input.session } : {});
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

export type BatchAvailability = {
  batchId: string;
  batchNumber: string;
  expiryDate?: Date;
  receivedAt?: Date;
  remainingBaseQty: number;
};

export async function getBatchAvailability(itemId: string, session?: ClientSession): Promise<BatchAvailability[]> {
  const aggregate = StockLedgerEntry.aggregate([
    { $match: { itemId: objectId(itemId), batchId: { $ne: null } } },
    {
      $group: {
        _id: "$batchId",
        incoming: { $sum: { $cond: [{ $eq: ["$direction", "in"] }, "$qtyBase", 0] } },
        outgoing: { $sum: { $cond: [{ $eq: ["$direction", "out"] }, "$qtyBase", 0] } },
      },
    },
    { $addFields: { remaining: { $subtract: ["$incoming", "$outgoing"] } } },
    { $match: { remaining: { $gt: 0 } } },
    { $lookup: { from: StockBatch.collection.name, localField: "_id", foreignField: "_id", as: "batch" } },
    { $unwind: "$batch" },
    {
      $project: {
        _id: 0,
        batchId: "$_id",
        batchNumber: "$batch.batchNumber",
        expiryDate: "$batch.expiryDate",
        receivedAt: "$batch.receivedAt",
        remainingBaseQty: "$remaining",
        expirySort: { $ifNull: ["$batch.expiryDate", new Date("9999-12-31")] },
      },
    },
    { $sort: { expirySort: 1, receivedAt: 1 } },
  ]);
  if (session) aggregate.session(session);
  const rows = await aggregate as Array<BatchAvailability & { expirySort?: Date }>;
  return rows.map(({ expirySort: _expirySort, ...row }) => row);
}

export async function getBatchStock() {
  const [batches, ledgerRows, items, products] = await Promise.all([
    StockBatch.find().sort({ receivedAt: 1 }).lean(),
    StockLedgerEntry.aggregate([
      { $match: { batchId: { $ne: null } } },
      {
        $group: {
          _id: "$batchId",
          incomingBaseQty: { $sum: { $cond: [{ $eq: ["$direction", "in"] }, "$qtyBase", 0] } },
          outgoingBaseQty: { $sum: { $cond: [{ $eq: ["$direction", "out"] }, "$qtyBase", 0] } },
        },
      },
    ]) as Promise<Array<{ _id: Types.ObjectId; incomingBaseQty: number; outgoingBaseQty: number }>>,
    InventoryItem.find().lean(),
    Product.find().lean(),
  ]);

  const movement = new Map(ledgerRows.map((row) => [row._id.toString(), row]));
  const metadata = new Map<string, { name: string; baseUnit: string }>();
  for (const item of items) metadata.set(item._id.toString(), { name: item.name, baseUnit: item.baseUnit });
  for (const product of products) metadata.set(product._id.toString(), { name: product.name, baseUnit: product.baseUnit });

  return batches.map((batch) => {
    const itemId = batch.itemId.toString();
    const counts = movement.get(batch._id.toString());
    const incomingBaseQty = counts?.incomingBaseQty ?? 0;
    const outgoingBaseQty = counts?.outgoingBaseQty ?? 0;
    const meta = metadata.get(itemId) ?? { name: "Item", baseUnit: "piece" };
    const expiryDate = batch.expiryDate ? new Date(batch.expiryDate) : null;
    const daysToExpiry = expiryDate ? Math.ceil((expiryDate.getTime() - Date.now()) / 86400000) : null;
    return {
      batchId: batch._id.toString(),
      itemId,
      itemName: meta.name,
      itemKind: batch.itemKind,
      baseUnit: meta.baseUnit,
      batchNumber: batch.batchNumber,
      expiryDate,
      receivedAt: batch.receivedAt,
      incomingBaseQty,
      outgoingBaseQty,
      remainingBaseQty: incomingBaseQty - outgoingBaseQty,
      daysToExpiry,
      expired: daysToExpiry !== null && daysToExpiry < 0,
    };
  }).sort((left, right) => {
    const leftExpiry = left.expiryDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const rightExpiry = right.expiryDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
    return leftExpiry - rightExpiry || left.itemName.localeCompare(right.itemName);
  });
}

export type StockSummaryInput = { from?: Date; to?: Date };

export async function getStockSummary(input: StockSummaryInput = {}) {
  const match: Record<string, unknown> = {};
  if (input.to) match.createdAt = { $lte: input.to };
  const inPeriod = input.from ? { $gte: ["$createdAt", input.from] } : true;
  const signedQty = { $cond: [{ $eq: ["$direction", "in"] }, "$qtyBase", { $multiply: ["$qtyBase", -1] }] };
  const rows = await StockLedgerEntry.aggregate([
    { $match: match },
    {
      $group: {
        _id: { itemId: "$itemId", itemKind: "$itemKind" },
        openingBaseQty: {
          $sum: {
            $cond: [
              input.from ? { $lt: ["$createdAt", input.from] } : false,
              signedQty,
              0,
            ],
          },
        },
        incomingBaseQty: {
          $sum: { $cond: [{ $and: [{ $eq: ["$direction", "in"] }, inPeriod] }, "$qtyBase", 0] },
        },
        outgoingBaseQty: {
          $sum: { $cond: [{ $and: [{ $eq: ["$direction", "out"] }, inPeriod] }, "$qtyBase", 0] },
        },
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
    openingBaseQty: number;
    incomingBaseQty: number;
    outgoingBaseQty: number;
    closingBaseQty: number;
    reorderLevel: number;
    lastLedgerAt?: Date;
  }>();

  for (const row of rows) {
    const itemId = row._id.itemId.toString();
    const meta = metadata.get(itemId) ?? { name: "Item", baseUnit: "piece", reorderLevel: 0 };
    const opening = row.openingBaseQty ?? 0;
    const incoming = row.incomingBaseQty ?? 0;
    const outgoing = row.outgoingBaseQty ?? 0;
    summary.set(itemId, {
      itemId,
      itemKind: row._id.itemKind,
      name: meta.name,
      baseUnit: meta.baseUnit,
      openingBaseQty: opening,
      incomingBaseQty: incoming,
      outgoingBaseQty: outgoing,
      closingBaseQty: opening + incoming - outgoing,
      reorderLevel: meta.reorderLevel,
      lastLedgerAt: row.lastLedgerAt,
    });
  }

  return Array.from(summary.values())
    .map((row) => ({
      ...row,
      low: row.reorderLevel > 0 && row.closingBaseQty <= row.reorderLevel,
    }))
    .sort((a, b) => a.itemKind.localeCompare(b.itemKind) || a.name.localeCompare(b.name));
}

export async function getInventoryValuationPaisa() {
  const rows = await StockLedgerEntry.aggregate([
    {
      $group: {
        _id: { itemId: "$itemId", direction: "$direction" },
        qty: { $sum: "$qtyBase" },
        value: {
          $sum: {
            $ifNull: ["$totalValuePaisa", { $multiply: ["$qtyBase", "$ratePaisaPerBaseUnit"] }],
          },
        },
      },
    },
  ]);
  let value = 0;
  for (const row of rows) {
    value += row._id.direction === "in" ? row.value : -row.value;
  }
  return Math.max(Math.round(value), 0);
}
