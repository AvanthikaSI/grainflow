/**
 * Sub-paisa scale for unit rates per smallest base unit (1 paisa = 10,000 sub-paisa).
 * Preserves exact integer arithmetic for rates like ₹42/kg (4.2 p/g = 42,000) and
 * weighted-average costs like ₹43.125/kg (4.3125 p/g = 43,125) without float drift.
 */
export const RATE_SUB_PAISA_SCALE = 10_000;

export function rateSubPaisaFromPurchaseRate(ratePaisaPerUnit: number, conversionFactor: number) {
  if (!Number.isFinite(ratePaisaPerUnit) || ratePaisaPerUnit < 0) {
    throw new Error("Purchase rate must be non-negative");
  }
  if (!Number.isFinite(conversionFactor) || conversionFactor <= 0) {
    throw new Error("Conversion factor must be greater than zero");
  }
  return Math.round((ratePaisaPerUnit * RATE_SUB_PAISA_SCALE) / conversionFactor);
}

export function paisaFromRateSubPaisa(rateSubPaisa: number) {
  return Math.round(rateSubPaisa / RATE_SUB_PAISA_SCALE);
}

export function valuePaisaFromSubPaisaRate(qtyBase: number, rateSubPaisa: number) {
  return Math.round((qtyBase * rateSubPaisa) / RATE_SUB_PAISA_SCALE);
}

export function formatSubPaisaRate(ratePaisaPerBaseUnit?: number, rateSubPaisaPerBaseUnit?: number) {
  if (rateSubPaisaPerBaseUnit && rateSubPaisaPerBaseUnit > 0) {
    const rupees = rateSubPaisaPerBaseUnit / (100 * RATE_SUB_PAISA_SCALE);
    return `₹${rupees.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`;
  }
  return ratePaisaPerBaseUnit ? `₹${(ratePaisaPerBaseUnit / 100).toFixed(2)}` : "—";
}

export function recomputeWeightedAverageCost(input: {
  currentQtyBase: number;
  currentWeightedAverageCostPaisa: number;
  purchasedQtyBase: number;
  purchasedRatePaisaPerBaseUnit: number;
}) {
  const receivedValue = input.purchasedQtyBase * input.purchasedRatePaisaPerBaseUnit;
  const existingValue = input.currentQtyBase * input.currentWeightedAverageCostPaisa;
  const totalQty = input.currentQtyBase + input.purchasedQtyBase;
  if (totalQty <= 0) return 0;
  return Math.round((existingValue + receivedValue) / totalQty);
}

export function recomputeWeightedAverageCostSubPaisa(input: {
  currentQtyBase: number;
  currentWeightedAverageCostSubPaisa: number;
  purchasedQtyBase: number;
  purchasedRateSubPaisaPerBaseUnit?: number;
  purchasedValuePaisa?: number;
}) {
  const existingQty = Math.max(input.currentQtyBase, 0);
  const existingValueSubPaisa = existingQty * input.currentWeightedAverageCostSubPaisa;
  const receivedValueSubPaisa = input.purchasedValuePaisa !== undefined
    ? input.purchasedValuePaisa * RATE_SUB_PAISA_SCALE
    : input.purchasedQtyBase * (input.purchasedRateSubPaisaPerBaseUnit ?? 0);
  const totalQty = existingQty + input.purchasedQtyBase;
  if (totalQty <= 0) return 0;
  return Math.round((existingValueSubPaisa + receivedValueSubPaisa) / totalQty);
}

export function calculateCostPerPacket(materialCostPaisa: number, overheadPaisa: number, actualOutputQty: number) {
  if (actualOutputQty <= 0) throw new Error("Actual output quantity must be greater than zero");
  return Math.round((materialCostPaisa + overheadPaisa) / actualOutputQty);
}

export function calculateMarginPaisa(sellingPricePaisa: number, costPerPacketPaisa: number) {
  return sellingPricePaisa - costPerPacketPaisa;
}
