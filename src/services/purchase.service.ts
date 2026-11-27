import { Types } from "mongoose";
import { AppError } from "@/src/lib/apiError";
import {
  paisaFromRateSubPaisa,
  RATE_SUB_PAISA_SCALE,
  rateSubPaisaFromPurchaseRate,
  recomputeWeightedAverageCostSubPaisa,
} from "@/src/lib/costing";
import { connectDB } from "@/src/lib/db";
import { getClosingBalance, postStockMovement } from "@/src/lib/ledger";
import { withTransaction } from "@/src/lib/transactions";
import { convertToBaseUnit, getConversionFactor, type Unit, type UnitDefinition } from "@/src/lib/units";
import { InventoryItem, Purchase, StockBatch, Supplier } from "@/src/models";

export type PurchaseLineInput = {
  itemId: string;
  qty: number;
  unit: Unit;
  ratePaisa: number;
  batchNumber?: string;
  expiryDate?: Date;
};

export async function createPurchase(input: {
  supplierId: string;
  lines: PurchaseLineInput[];
  invoiceRefNumber?: string;
  purchaseDate: Date;
  status?: "draft" | "posted";
  createdBy?: string;
}, actorId?: string) {
  await connectDB();

  return withTransaction(async (session) => {
    const supplier = await Supplier.findById(input.supplierId).session(session).lean();
    if (!supplier) throw new AppError(404, "Supplier not found");

    const purchaseId = new Types.ObjectId();
    const lines: Array<Record<string, unknown>> = [];

    for (let index = 0; index < input.lines.length; index += 1) {
      const line = input.lines[index];
      const item = await InventoryItem.findById(line.itemId).session(session);
      if (!item) throw new AppError(404, `Inventory item not found: ${line.itemId}`);

      const definition: UnitDefinition = { baseUnit: item.baseUnit, cartonSize: item.unitsPerCarton };
      let factor: number;
      let qtyBase: number;
      try {
        factor = getConversionFactor(line.unit, definition);
        qtyBase = convertToBaseUnit(line.qty, line.unit, definition);
      } catch (error) {
        throw new AppError(400, error instanceof Error ? `${error.message} for ${item.name}` : `Invalid unit for ${item.name}`);
      }
      const rateSubPaisaPerBaseUnit = rateSubPaisaFromPurchaseRate(line.ratePaisa, factor);
      const ratePaisaPerBaseUnit = paisaFromRateSubPaisa(rateSubPaisaPerBaseUnit);
      const purchasedValuePaisa = Math.round(line.qty * line.ratePaisa);
      const batchNumber = line.batchNumber?.trim() || undefined;
      if (line.expiryDate && !batchNumber) throw new AppError(400, `Batch number is required when an expiry date is provided for ${item.name}`);
      if (line.expiryDate && Number.isNaN(line.expiryDate.getTime())) throw new AppError(400, `Invalid expiry date for ${item.name}`);
      let batchId: Types.ObjectId | undefined;
      if (input.status !== "draft" && batchNumber) {
        const existing = await StockBatch.findOne({ itemId: item._id, batchNumber }).session(session).lean();
        if (existing) throw new AppError(409, `Batch ${batchNumber} already exists for ${item.name}`);
        batchId = new Types.ObjectId();
        await StockBatch.create([{
          _id: batchId,
          itemId: item._id,
          itemKind: item.category,
          batchNumber,
          expiryDate: line.expiryDate,
          sourceType: "purchase",
          sourceId: purchaseId,
          receivedAt: input.purchaseDate,
          createdBy: actorId ? new Types.ObjectId(actorId) : undefined,
        }], { session });
      }

      if (input.status !== "draft") {
        const balance = await getClosingBalance(item.id.toString(), undefined, session);
        const existingSubPaisaRate = item.weightedAverageCostSubPaisa
          ?? (item.weightedAverageCostPaisa ?? 0) * RATE_SUB_PAISA_SCALE;
        const nextWacSubPaisa = recomputeWeightedAverageCostSubPaisa({
          currentQtyBase: balance.closing,
          currentWeightedAverageCostSubPaisa: existingSubPaisaRate,
          purchasedQtyBase: qtyBase,
          purchasedValuePaisa,
        });
        item.weightedAverageCostSubPaisa = nextWacSubPaisa;
        item.weightedAverageCostPaisa = paisaFromRateSubPaisa(nextWacSubPaisa);
        item.costUpdatedAt = new Date();
        await item.save({ session });

        await postStockMovement({
          itemId: item.id.toString(),
          itemKind: item.category,
          direction: "in",
          qtyBase,
          ratePaisaPerBaseUnit,
          rateSubPaisaPerBaseUnit,
          totalValuePaisa: purchasedValuePaisa,
          sourceType: "purchase",
          sourceId: purchaseId.toString(),
          lineKey: `purchase:${purchaseId.toString()}:${index}`,
          batchId: batchId?.toString(),
          batchNumber,
          expiryDate: line.expiryDate,
          createdBy: actorId,
          session,
        });
      }

      lines.push({
        itemId: item._id,
        itemName: item.name,
        qty: line.qty,
        unit: line.unit,
        qtyBase,
        ratePaisa: line.ratePaisa,
        ratePaisaPerBaseUnit,
        rateSubPaisaPerBaseUnit,
        batchId,
        batchNumber,
        expiryDate: line.expiryDate,
      });
    }

    const purchase = await Purchase.create([{
      _id: purchaseId,
      supplierId: supplier._id,
      lines,
      invoiceRefNumber: input.invoiceRefNumber,
      purchaseDate: input.purchaseDate,
      status: input.status ?? "posted",
      createdBy: actorId ? new Types.ObjectId(actorId) : undefined,
    }], { session });

    return purchase[0];
  });
}
