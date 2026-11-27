import { ClientSession, Types } from "mongoose";
import { AppError } from "@/src/lib/apiError";
import {
  calculateCostPerPacket,
  paisaFromRateSubPaisa,
  RATE_SUB_PAISA_SCALE,
  valuePaisaFromSubPaisaRate,
} from "@/src/lib/costing";
import { connectDB } from "@/src/lib/db";
import { getClosingBalance, postStockMovement } from "@/src/lib/ledger";
import { withTransaction } from "@/src/lib/transactions";
import { convertToBaseUnit, type Unit, type UnitDefinition } from "@/src/lib/units";
import { computeRunVariance } from "@/src/lib/variance";
import { BOM, InventoryItem, Overhead, Product, ProductionRun, ReversalEntry, StockBatch, StockLedgerEntry } from "@/src/models";

export type ProductionIssueInput = {
  itemId: string;
  qty: number;
  unit: Unit;
};

type StockItemKind = "raw_material" | "packaging" | "finished_good";

type ProductRecord = {
  _id: Types.ObjectId;
  name: string;
  sku?: string;
  baseUnit?: string;
  cartonSize?: number;
  packSize?: { value: number; unit: string };
  isActive?: boolean;
};

type BomRecord = {
  _id: Types.ObjectId;
  version: number;
  batchExpectedOutputQty: number;
  tolerancePct?: number;
  effectiveFrom: Date;
  lines: Array<{ itemId: Types.ObjectId; qtyPerBatch: number; unit: string }>;
};

type InventoryRecord = {
  _id: Types.ObjectId;
  name: string;
  category: StockItemKind;
  baseUnit: string;
  unitsPerCarton?: number;
  weightedAverageCostPaisa?: number;
  weightedAverageCostSubPaisa?: number;
  isActive?: boolean;
};

type StoredIssuedLine = {
  itemId: Types.ObjectId;
  itemName?: string;
  itemKind?: StockItemKind;
  qty: number;
  unit: string;
  qtyBase: number;
  plannedQtyBase?: number;
  ratePaisaPerBaseUnit?: number;
  rateSubPaisaPerBaseUnit?: number;
  costPaisa?: number;
  variancePct?: number;
  flagged?: boolean;
  flagReason?: string;
};

type StoredRun = {
  _id: Types.ObjectId;
  productId: Types.ObjectId;
  issuedLines: StoredIssuedLine[];
  actualOutputQty: number;
  outputBatchId?: Types.ObjectId;
  outputBatchNumber?: string;
  outputExpiryDate?: Date;
  costPerPacketPaisa?: number;
  status: string;
  reversalId?: Types.ObjectId;
  save: (options?: { session?: ClientSession }) => Promise<unknown>;
};

function objectId(value: string) {
  if (!Types.ObjectId.isValid(value)) throw new AppError(400, `Invalid identifier: ${value}`);
  return new Types.ObjectId(value);
}

async function loadActiveBomPlan(productId: string, session?: ClientSession) {
  const product = await Product.findOne({ _id: objectId(productId), isActive: true }).session(session ?? null) as ProductRecord | null;
  if (!product) throw new AppError(404, "Active product not found");

  const bom = await BOM.findOne({
    productId: product._id,
    isActive: true,
    effectiveFrom: { $lte: new Date() },
  }).sort({ version: -1 }).session(session ?? null) as BomRecord | null;
  if (!bom) throw new AppError(404, "No active BOM found for this product");
  if (!bom.lines.length) throw new AppError(400, "The active BOM has no component lines");

  const plannedIds = bom.lines.map((line) => line.itemId.toString());
  if (new Set(plannedIds).size !== plannedIds.length) {
    throw new AppError(400, "The active BOM contains duplicate component lines");
  }

  const items = await InventoryItem.find({ _id: { $in: bom.lines.map((line) => line.itemId) } }).session(session ?? null) as InventoryRecord[];
  const itemById = new Map(items.map((item) => [item._id.toString(), item]));

  const lines = bom.lines.map((bomLine) => {
    const item = itemById.get(bomLine.itemId.toString());
    if (!item) throw new AppError(404, `BOM component not found: ${bomLine.itemId}`);
    if (!item.isActive) throw new AppError(400, `BOM component is inactive: ${item.name}`);
    if (item.category === "finished_good") {
      throw new AppError(400, `BOM component must be raw material or packaging: ${item.name}`);
    }
    if (!Number.isFinite(bomLine.qtyPerBatch) || bomLine.qtyPerBatch <= 0) {
      throw new AppError(400, `BOM quantity must be greater than zero for ${item.name}`);
    }

    const definition: UnitDefinition = {
      baseUnit: item.baseUnit as UnitDefinition["baseUnit"],
      cartonSize: item.unitsPerCarton,
    };

    try {
      return {
        item,
        bomLine,
        definition,
        qtyBase: convertToBaseUnit(bomLine.qtyPerBatch, bomLine.unit as Unit, definition),
      };
    } catch (error) {
      throw new AppError(400, `Invalid BOM quantity for ${item.name}: ${error instanceof Error ? error.message : "conversion failed"}`);
    }
  });

  return { product, bom, lines };
}

export async function getProductionPlan(productId: string) {
  await connectDB();
  const plan = await loadActiveBomPlan(productId);

  return {
    product: {
      _id: plan.product._id.toString(),
      name: plan.product.name,
      sku: plan.product.sku,
      baseUnit: plan.product.baseUnit,
      cartonSize: plan.product.cartonSize,
      packSize: plan.product.packSize,
    },
    bom: {
      _id: plan.bom._id.toString(),
      version: plan.bom.version,
      batchExpectedOutputQty: plan.bom.batchExpectedOutputQty,
      tolerancePct: plan.bom.tolerancePct ?? 3,
      effectiveFrom: plan.bom.effectiveFrom,
      lines: plan.lines.map((line) => ({
        itemId: line.item._id.toString(),
        itemName: line.item.name,
        itemKind: line.item.category,
        baseUnit: line.item.baseUnit,
        cartonSize: line.item.unitsPerCarton ?? null,
        qtyPerBatch: line.bomLine.qtyPerBatch,
        unit: line.bomLine.unit,
        qtyBase: line.qtyBase,
      })),
    },
  };
}

export async function createProductionRun(input: {
  productId: string;
  runDate: Date;
  issuedLines: ProductionIssueInput[];
  actualOutputQty: number;
  outputBatchNumber?: string;
  outputExpiryDate?: Date;
  wastage?: Record<string, number>;
  overheads?: Array<{ type: "labour" | "power" | "gas" | "other"; amountPaisa: number }>;
  status?: "draft" | "posted";
  createdBy?: string;
}, actorId?: string) {
  await connectDB();

  if (!Number.isInteger(input.actualOutputQty) || input.actualOutputQty <= 0) {
    throw new AppError(400, "Actual output must be a whole number greater than zero");
  }
  if (!(input.runDate instanceof Date) || Number.isNaN(input.runDate.getTime())) {
    throw new AppError(400, "Run date is invalid");
  }
  if (!input.issuedLines.length) throw new AppError(400, "At least one issued component is required");
  if (input.outputExpiryDate && !input.outputBatchNumber?.trim()) {
    throw new AppError(400, "Output batch number is required when an expiry date is provided");
  }

  return withTransaction(async (session) => {
    const plan = await loadActiveBomPlan(input.productId, session);

    const issuedById = new Map(input.issuedLines.map((line) => [line.itemId, line]));
    if (issuedById.size !== input.issuedLines.length) throw new AppError(400, "Duplicate issued line items are not allowed");

    const plannedIds = new Set(plan.lines.map((line) => line.item._id.toString()));
    for (const issued of input.issuedLines) {
      if (!plannedIds.has(issued.itemId)) {
        throw new AppError(400, `Issued item is not part of the active BOM: ${issued.itemId}`);
      }
    }

    const varianceInput = plan.lines.map((line) => {
      const issued = issuedById.get(line.item._id.toString());
      if (!issued) throw new AppError(400, `Missing actual quantity for ${line.item.name}`);
      try {
        return {
          itemId: line.item._id.toString(),
          label: line.item.name,
          plannedQtyBase: line.qtyBase,
          actualQtyBase: convertToBaseUnit(issued.qty, issued.unit, line.definition),
        };
      } catch (error) {
        throw new AppError(400, `Invalid issued quantity for ${line.item.name}: ${error instanceof Error ? error.message : "conversion failed"}`);
      }
    });

    const variance = computeRunVariance({
      plannedOutputQty: plan.bom.batchExpectedOutputQty,
      actualOutputQty: input.actualOutputQty,
      lines: varianceInput,
      tolerancePct: plan.bom.tolerancePct ?? 3,
    });

    const issuedLines = plan.lines.map((line, index) => {
      const issued = issuedById.get(line.item._id.toString());
      if (!issued) throw new AppError(400, `Missing actual quantity for ${line.item.name}`);
      const varianceLine = variance.lines[index];
      const rateSubPaisaPerBaseUnit = line.item.weightedAverageCostSubPaisa
        ?? (line.item.weightedAverageCostPaisa ?? 0) * RATE_SUB_PAISA_SCALE;
      const ratePaisaPerBaseUnit = paisaFromRateSubPaisa(rateSubPaisaPerBaseUnit);
      const costPaisa = valuePaisaFromSubPaisaRate(varianceLine.actualQtyBase, rateSubPaisaPerBaseUnit);
      return {
        itemId: line.item._id,
        itemName: line.item.name,
        itemKind: line.item.category as StockItemKind,
        qty: issued.qty,
        unit: issued.unit,
        qtyBase: varianceLine.actualQtyBase,
        plannedQtyBase: varianceLine.plannedQtyBase,
        ratePaisaPerBaseUnit,
        rateSubPaisaPerBaseUnit,
        costPaisa,
        variancePct: varianceLine.variancePct,
        flagged: varianceLine.flagged,
        flagReason: varianceLine.flagReason,
      };
    });

    const materialCostPaisa = issuedLines.reduce((total, line) => total + line.costPaisa, 0);
    const overheads = input.overheads ?? [];
    const overheadPaisa = overheads.reduce((total, line) => total + line.amountPaisa, 0);
    const costPerPacketPaisa = calculateCostPerPacket(materialCostPaisa, overheadPaisa, input.actualOutputQty);
    const runId = new Types.ObjectId();
    const outputBatchNumber = input.outputBatchNumber?.trim() || undefined;
    let outputBatchId: Types.ObjectId | undefined;
    const sessionOpts = session ? { session } : {};

    if (input.status !== "draft") {
      if (outputBatchNumber) {
        const existing = await StockBatch.findOne({ itemId: plan.product._id, batchNumber: outputBatchNumber }).session(session ?? null).lean();
        if (existing) throw new AppError(409, `Output batch ${outputBatchNumber} already exists for ${plan.product.name}`);
      }
      // Verify all issued raw-material/packaging balances upfront so standalone MongoDB
      // never writes partial ledger entries if a later component has insufficient stock.
      for (const line of issuedLines) {
        const balance = await getClosingBalance(line.itemId.toString(), undefined, session);
        if (balance.closing < line.qtyBase) {
          throw new AppError(409, `Insufficient stock for ${line.itemName}`, {
            itemId: line.itemId.toString(),
            available: balance.closing,
            requested: line.qtyBase,
          });
        }
      }
      if (outputBatchNumber) {
        outputBatchId = new Types.ObjectId();
        await StockBatch.create([{
          _id: outputBatchId,
          itemId: plan.product._id,
          itemKind: "finished_good",
          batchNumber: outputBatchNumber,
          expiryDate: input.outputExpiryDate,
          sourceType: "production_output",
          sourceId: runId,
          receivedAt: input.runDate,
          createdBy: actorId ? new Types.ObjectId(actorId) : undefined,
        }], sessionOpts);
      }
    }

    if (input.status !== "draft") {
      for (let index = 0; index < issuedLines.length; index += 1) {
        const line = issuedLines[index];
        await postStockMovement({
          itemId: line.itemId.toString(),
          itemKind: line.itemKind,
          direction: "out",
          qtyBase: line.qtyBase,
          ratePaisaPerBaseUnit: line.ratePaisaPerBaseUnit,
          rateSubPaisaPerBaseUnit: line.rateSubPaisaPerBaseUnit,
          totalValuePaisa: line.costPaisa,
          sourceType: "production_issue",
          sourceId: runId.toString(),
          lineKey: `production:${runId.toString()}:issue:${index}`,
          createdBy: actorId,
          session,
        });
      }

      const totalRunCostPaisa = materialCostPaisa + overheadPaisa;
      const outputRateSubPaisa = Math.round((totalRunCostPaisa * RATE_SUB_PAISA_SCALE) / input.actualOutputQty);
      await postStockMovement({
        itemId: plan.product._id.toString(),
        itemKind: "finished_good",
        direction: "in",
        qtyBase: input.actualOutputQty,
        ratePaisaPerBaseUnit: costPerPacketPaisa,
        rateSubPaisaPerBaseUnit: outputRateSubPaisa,
        totalValuePaisa: totalRunCostPaisa,
        sourceType: "production_output",
        sourceId: runId.toString(),
        lineKey: `production:${runId.toString()}:output`,
        batchId: outputBatchId?.toString(),
        batchNumber: outputBatchNumber,
        expiryDate: input.outputExpiryDate,
        createdBy: actorId,
        session,
      });
    }

    if (overheads.length) {
      await Overhead.create(overheads.map((overhead) => ({
        type: overhead.type,
        amountPaisa: overhead.amountPaisa,
        productionRunId: runId,
        createdBy: actorId ? new Types.ObjectId(actorId) : undefined,
      })), { session });
    }

    const run = await ProductionRun.create([{
      _id: runId,
      productId: plan.product._id,
      bomIdUsed: plan.bom._id,
      bomSnapshot: {
        version: plan.bom.version,
        batchExpectedOutputQty: plan.bom.batchExpectedOutputQty,
        tolerancePct: plan.bom.tolerancePct,
        lines: plan.lines.map((line) => ({
          itemId: line.item._id,
          itemName: line.item.name,
          itemKind: line.item.category,
          baseUnit: line.item.baseUnit,
          qtyPerBatch: line.bomLine.qtyPerBatch,
          unit: line.bomLine.unit,
          qtyBase: line.qtyBase,
        })),
      },
      plannedOutputQty: plan.bom.batchExpectedOutputQty,
      issuedLines,
      actualOutputQty: input.actualOutputQty,
      outputBatchId,
      outputBatchNumber,
      outputExpiryDate: input.outputExpiryDate,
      yieldVariancePct: variance.yieldVariancePct,
      wastage: input.wastage ?? {},
      variances: variance,
      varianceFlags: variance.flags,
      materialCostPaisa,
      overheadPaisa,
      costPerPacketPaisa,
      status: input.status ?? "posted",
      runDate: input.runDate,
      createdBy: actorId ? new Types.ObjectId(actorId) : undefined,
    }], { session });

    return run[0];
  });
}

export async function getProductionRunDetail(runId: string) {
  await connectDB();
  const id = objectId(runId);
  const run = await ProductionRun.findById(id)
    .populate("productId", "name sku baseUnit cartonSize packSize sellingPricePaisa")
    .populate("issuedLines.itemId", "name baseUnit unitsPerCarton category")
    .lean();
  if (!run) throw new AppError(404, "Production run not found");

  const [ledger, reversal, overheads] = await Promise.all([
    StockLedgerEntry.find({ sourceId: id }).sort({ createdAt: 1 }).lean(),
    run.reversalId ? ReversalEntry.findById(run.reversalId).lean() : Promise.resolve(null),
    Overhead.find({ productionRunId: id }).sort({ createdAt: 1 }).lean(),
  ]);

  return { run, ledger, reversal, overheads };
}

export async function reverseProductionRun(runId: string, actorId?: string) {
  await connectDB();
  const id = objectId(runId);

  return withTransaction(async (session) => {
    const run = await ProductionRun.findById(id).session(session) as StoredRun | null;
    if (!run) throw new AppError(404, "Production run not found");
    if (run.status === "cancelled") throw new AppError(409, "Production run is already cancelled");

    if (run.status === "draft") {
      run.status = "cancelled";
      await run.save({ session });
      return run;
    }

    if (run.status !== "posted") throw new AppError(409, "Only posted production runs can be reversed");

    const reversalId = new Types.ObjectId();
    const lines: Array<Record<string, unknown>> = [];

    for (let index = 0; index < run.issuedLines.length; index += 1) {
      const line = run.issuedLines[index];
      const entry = await postStockMovement({
        itemId: line.itemId.toString(),
        itemKind: (line.itemKind as StockItemKind | undefined) ?? await resolveItemKind(line.itemId.toString(), session),
        direction: "in",
        qtyBase: line.qtyBase,
        ratePaisaPerBaseUnit: line.ratePaisaPerBaseUnit ?? 0,
        rateSubPaisaPerBaseUnit: line.rateSubPaisaPerBaseUnit,
        totalValuePaisa: line.costPaisa,
        sourceType: "reversal",
        sourceId: run._id.toString(),
        lineKey: `reverse-production:${run._id.toString()}:issue:${index}`,
        createdBy: actorId,
        session,
      });
      lines.push({ itemId: line.itemId, itemKind: entry.itemKind, direction: "in", qtyBase: line.qtyBase, ledgerEntryId: entry._id });
    }

    const outputEntry = await postStockMovement({
      itemId: run.productId.toString(),
      itemKind: "finished_good",
      direction: "out",
      qtyBase: run.actualOutputQty,
      ratePaisaPerBaseUnit: run.costPerPacketPaisa ?? 0,
      sourceType: "reversal",
      sourceId: run._id.toString(),
      lineKey: `reverse-production:${run._id.toString()}:output`,
      batchId: run.outputBatchId?.toString(),
      batchNumber: run.outputBatchNumber,
      expiryDate: run.outputExpiryDate,
      allowNegative: true,
      createdBy: actorId,
      session,
    });
    lines.push({ itemId: run.productId, itemKind: "finished_good", direction: "out", qtyBase: run.actualOutputQty, ledgerEntryId: outputEntry._id });

    await ReversalEntry.create([{
      _id: reversalId,
      sourceType: "production_run",
      sourceId: run._id,
      reason: "Production run reversed",
      lines,
      createdBy: actorId ? new Types.ObjectId(actorId) : undefined,
    }], { session });

    const updated = await ProductionRun.findOneAndUpdate(
      { _id: run._id },
      { $set: { status: "cancelled", reversalId } },
      { returnDocument: "after", session },
    );
    return updated;
  });
}

async function resolveItemKind(itemId: string, session?: ClientSession): Promise<StockItemKind> {
  const item = await InventoryItem.findById(itemId).session(session ?? null).lean();
  return item?.category ?? "raw_material";
}
