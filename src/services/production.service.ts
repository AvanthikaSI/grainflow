import { ClientSession, Types } from "mongoose";
import { AppError } from "@/src/lib/apiError";
import { calculateCostPerPacket } from "@/src/lib/costing";
import { connectDB } from "@/src/lib/db";
import { postStockMovement } from "@/src/lib/ledger";
import { withTransaction } from "@/src/lib/transactions";
import { convertToBaseUnit, type Unit, type UnitDefinition } from "@/src/lib/units";
import { computeRunVariance } from "@/src/lib/variance";
import { BOM, InventoryItem, Overhead, Product, ProductionRun, ReversalEntry } from "@/src/models";

export type ProductionIssueInput = {
  itemId: string;
  qty: number;
  unit: Unit;
};

export async function createProductionRun(input: {
  productId: string;
  runDate: Date;
  issuedLines: ProductionIssueInput[];
  actualOutputQty: number;
  wastage?: Record<string, number>;
  overheads?: Array<{ type: "labour" | "power" | "gas" | "other"; amountPaisa: number }>;
  status?: "draft" | "posted";
  createdBy?: string;
}, actorId?: string) {
  await connectDB();

  return withTransaction(async (session) => {
    const product = await Product.findById(input.productId).session(session);
    if (!product) throw new AppError(404, "Product not found");

    const bom = await BOM.findOne({
      productId: product._id,
      isActive: true,
      effectiveFrom: { $lte: new Date() },
    }).sort({ version: -1 }).session(session);
    if (!bom) throw new AppError(404, "No active BOM found for this product");

    const plannedLines: Array<{
      itemId: Types.ObjectId;
      itemName: string;
      qtyPerBatch: number;
      unit: Unit;
      qtyBase: number;
      definition: UnitDefinition;
      itemKind: "raw_material" | "packaging" | "finished_good";
      ratePaisaPerBaseUnit: number;
    }> = [];

    for (const line of bom.lines) {
      const item = await InventoryItem.findById(line.itemId).session(session);
      if (!item) throw new AppError(404, `BOM item not found: ${line.itemId}`);
      const definition: UnitDefinition = { baseUnit: item.baseUnit, cartonSize: item.unitsPerCarton };
      plannedLines.push({
        itemId: item._id,
        itemName: item.name,
        qtyPerBatch: line.qtyPerBatch,
        unit: line.unit,
        qtyBase: convertToBaseUnit(line.qtyPerBatch, line.unit, definition),
        definition,
        itemKind: item.category,
        ratePaisaPerBaseUnit: item.weightedAverageCostPaisa ?? 0,
      });
    }

    const issuedById = new Map(input.issuedLines.map((line) => [line.itemId, line]));
    if (issuedById.size !== input.issuedLines.length) throw new AppError(400, "Duplicate issued line items are not allowed");

    const varianceInput = plannedLines.map((line) => {
      const issued = issuedById.get(line.itemId.toString());
      if (!issued) throw new AppError(400, `Missing actual quantity for ${line.itemName}`);
      return {
        itemId: line.itemId.toString(),
        plannedQtyBase: line.qtyBase,
        actualQtyBase: convertToBaseUnit(issued.qty, issued.unit, line.definition),
      };
    });

    const variance = computeRunVariance({
      plannedOutputQty: bom.batchExpectedOutputQty,
      actualOutputQty: input.actualOutputQty,
      lines: varianceInput,
      tolerancePct: bom.tolerancePct ?? 3,
    });

    const issuedLines = variance.lines.map((line, index) => {
      const planned = plannedLines[index];
      const costPaisa = line.actualQtyBase * planned.ratePaisaPerBaseUnit;
      return {
        itemId: planned.itemId,
        itemName: planned.itemName,
        qty: input.issuedLines[index].qty,
        unit: input.issuedLines[index].unit,
        qtyBase: line.actualQtyBase,
        plannedQtyBase: line.plannedQtyBase,
        ratePaisaPerBaseUnit: planned.ratePaisaPerBaseUnit,
        costPaisa,
        variancePct: line.variancePct,
        flagged: line.flagged,
        flagReason: line.flagReason,
      };
    });

    const materialCostPaisa = issuedLines.reduce((total, line) => total + line.costPaisa, 0);
    const overheads = input.overheads ?? [];
    const overheadPaisa = overheads.reduce((total, line) => total + line.amountPaisa, 0);
    const costPerPacketPaisa = calculateCostPerPacket(materialCostPaisa, overheadPaisa, input.actualOutputQty);
    const runId = new Types.ObjectId();

    if (input.status !== "draft") {
      for (let index = 0; index < issuedLines.length; index += 1) {
        const line = issuedLines[index];
        await postStockMovement({
          itemId: line.itemId.toString(),
          itemKind: plannedLines[index].itemKind,
          direction: "out",
          qtyBase: line.qtyBase,
          ratePaisaPerBaseUnit: line.ratePaisaPerBaseUnit,
          sourceType: "production_issue",
          sourceId: runId.toString(),
          lineKey: `production:${runId.toString()}:issue:${index}`,
          createdBy: actorId,
          session,
        });
      }

      await postStockMovement({
        itemId: product._id.toString(),
        itemKind: "finished_good",
        direction: "in",
        qtyBase: input.actualOutputQty,
        ratePaisaPerBaseUnit: costPerPacketPaisa,
        sourceType: "production_output",
        sourceId: runId.toString(),
        lineKey: `production:${runId.toString()}:output`,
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
      productId: product._id,
      bomIdUsed: bom._id,
      bomSnapshot: {
        version: bom.version,
        batchExpectedOutputQty: bom.batchExpectedOutputQty,
        tolerancePct: bom.tolerancePct,
        lines: plannedLines.map((line) => ({
          itemId: line.itemId,
          itemName: line.itemName,
          qtyPerBatch: line.qtyPerBatch,
          unit: line.unit,
          qtyBase: line.qtyBase,
        })),
      },
      plannedOutputQty: bom.batchExpectedOutputQty,
      issuedLines,
      actualOutputQty: input.actualOutputQty,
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

export async function reverseProductionRun(runId: string, actorId?: string) {
  await connectDB();

  return withTransaction(async (session) => {
    const run = await ProductionRun.findById(runId).session(session);
    if (!run) throw new AppError(404, "Production run not found");
    if (run.status === "cancelled") throw new AppError(409, "Production run is already cancelled");

    const reversalId = new Types.ObjectId();
    const lines: Array<Record<string, unknown>> = [];

    for (let index = 0; index < run.issuedLines.length; index += 1) {
      const line = run.issuedLines[index];
      const entry = await postStockMovement({
        itemId: line.itemId.toString(),
        itemKind: await resolveItemKind(line.itemId.toString(), session),
        direction: "in",
        qtyBase: line.qtyBase,
        ratePaisaPerBaseUnit: line.ratePaisaPerBaseUnit ?? 0,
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
      { new: true, session },
    );
    return updated;
  });
}

async function resolveItemKind(itemId: string, session: ClientSession) {
  const item = await InventoryItem.findById(itemId).session(session).lean();
  return item?.category ?? "raw_material";
}
