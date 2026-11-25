import { describe, expect, it } from "vitest";
import { calculateCostPerPacket, calculateMarginPaisa, recomputeWeightedAverageCost } from "@/src/lib/costing";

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

  it("calculates cost per packet from material and direct overheads", () => {
    expect(calculateCostPerPacket(90000, 180000, 188)).toBe(1436);
  });

  it("calculates absolute margin from selling price and cost per packet", () => {
    const costPerPacket = calculateCostPerPacket(90000, 180000, 188);
    expect(calculateMarginPaisa(2000, costPerPacket)).toBe(564);
    expect(calculateMarginPaisa(1400, costPerPacket)).toBe(-36);
  });
});
