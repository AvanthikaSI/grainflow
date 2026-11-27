import { describe, expect, it } from "vitest";
import {
  calculateCostPerPacket,
  calculateMarginPaisa,
  formatSubPaisaRate,
  paisaFromRateSubPaisa,
  rateSubPaisaFromPurchaseRate,
  recomputeWeightedAverageCost,
  recomputeWeightedAverageCostSubPaisa,
  valuePaisaFromSubPaisaRate,
} from "@/src/lib/costing";

describe("weighted-average cost and cost per packet", () => {
  it("recomputes WAC after purchases", () => {
    const first = recomputeWeightedAverageCost({
      currentQtyBase: 0,
      currentWeightedAverageCostPaisa: 0,
      purchasedQtyBase: 100000,
      purchasedRatePaisaPerBaseUnit: 4500,
    });
    const second = recomputeWeightedAverageCost({
      currentQtyBase: 100000,
      currentWeightedAverageCostPaisa: first,
      purchasedQtyBase: 1000,
      purchasedRatePaisaPerBaseUnit: 5000,
    });
    expect(first).toBe(4500);
    expect(second).toBe(4505);
  });

  it("preserves sub-paisa precision per gram without integer-paisa truncation", () => {
    const openingSubPaisa = rateSubPaisaFromPurchaseRate(4200, 1000); // ₹42/kg -> 4.2 p/g (42,000 sub-paisa/g)
    const purchaseSubPaisa = rateSubPaisaFromPurchaseRate(4500, 1000); // ₹45/kg -> 4.5 p/g (45,000 sub-paisa/g)
    expect(openingSubPaisa).toBe(42000);
    expect(purchaseSubPaisa).toBe(45000);

    const wacSubPaisa = recomputeWeightedAverageCostSubPaisa({
      currentQtyBase: 100000,
      currentWeightedAverageCostSubPaisa: openingSubPaisa,
      purchasedQtyBase: 60000,
      purchasedRateSubPaisaPerBaseUnit: purchaseSubPaisa,
      purchasedValuePaisa: 270000,
    });
    expect(wacSubPaisa).toBe(43125); // 4.3125 p/g = ₹43.125/kg
    expect(paisaFromRateSubPaisa(wacSubPaisa)).toBe(4);
    expect(valuePaisaFromSubPaisaRate(40000, wacSubPaisa)).toBe(172500); // ₹1,725.00 exact, not ₹1,600.00
    expect(formatSubPaisaRate(4, wacSubPaisa)).toBe("₹0.043125");
  });

  it("calculates cost per packet from material and direct overheads", () => {
    expect(calculateCostPerPacket(90000, 180000, 188)).toBe(1436);
  });

  it("calculates absolute margin from selling price and cost per packet", () => {
    const costPerPacket = calculateCostPerPacket(90000, 180000, 188);
    expect(calculateMarginPaisa(2000, costPerPacket)).toBe(564);
    expect(calculateMarginPaisa(1400, costPerPacket)).toBe(-36);
  });
});
