import { Types } from "mongoose";
import { AppError } from "@/src/lib/apiError";
import { recomputeWeightedAverageCost } from "@/src/lib/costing";
import { connectDB } from "@/src/lib/db";
import { getClosingBalance, postStockMovement } from "@/src/lib/ledger";
import { withTransaction } from "@/src/lib/transactions";
import { convertToBaseUnit, getConversionFactor, type Unit, type UnitDefinition } from "@/src/lib/units";
import { InventoryItem, Purchase, Supplier } from "@/src/models";

export type PurchaseLineInput = {
  itemId: string;
  qty: number;
  unit: Unit;
  ratePaisa: number;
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
      const qtyBase = convertToBaseUnit(line.qty, line.unit, definition);
      const ratePaisaPerBaseUnit = Math.round(line.ratePaisa / getConversionFactor(line.unit, definition));

      if (input.status !== "draft") {
        const balance = await getClosingBalance(item.id.toString(), undefined, session);
        item.weightedAverageCostPaisa = recomputeWeightedAverageCost({
          currentQtyBase: balance.closing,
          currentWeightedAverageCostPaisa: item.weightedAverageCostPaisa ?? 0,
          purchasedQtyBase: qtyBase,
          purchasedRatePaisaPerBaseUnit: ratePaisaPerBaseUnit,
        });
        item.costUpdatedAt = new Date();
        await item.save({ session });

        await postStockMovement({
          itemId: item.id.toString(),
          itemKind: item.category,
          direction: "in",
          qtyBase,
          ratePaisaPerBaseUnit,
          sourceType: "purchase",
          sourceId: purchaseId.toString(),
          lineKey: `purchase:${purchaseId.toString()}:${index}`,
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
