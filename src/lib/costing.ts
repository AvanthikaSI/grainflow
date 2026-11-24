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

export function calculateCostPerPacket(materialCostPaisa: number, overheadPaisa: number, actualOutputQty: number) {
  if (actualOutputQty <= 0) throw new Error("Actual output quantity must be greater than zero");
  return Math.round((materialCostPaisa + overheadPaisa) / actualOutputQty);
}

export function calculateMarginPaisa(sellingPricePaisa: number, costPerPacketPaisa: number) {
  return sellingPricePaisa - costPerPacketPaisa;
}
