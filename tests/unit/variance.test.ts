import { describe, expect, it } from "vitest";
import { computeRunVariance } from "@/src/lib/variance";

describe("production variance", () => {
  const result = computeRunVariance({
    plannedOutputQty: 200,
    actualOutputQty: 188,
    tolerancePct: 3,
    lines: [
      { itemId: "flour", plannedQtyBase: 40000, actualQtyBase: 40000 },
      { itemId: "oil", plannedQtyBase: 10000, actualQtyBase: 10500 },
      { itemId: "spice", plannedQtyBase: 1200, actualQtyBase: 1200 },
      { itemId: "pouch", plannedQtyBase: 200, actualQtyBase: 200 },
    ],
  });

  it("flags the benchmark yield variance", () => {
    expect(result.yieldVariancePct).toBe(-6);
    expect(result.yieldFlagged).toBe(true);
  });

  it("flags the benchmark oil variance and leaves other lines alone", () => {
    const oil = result.lines.find((line) => line.itemId === "oil");
    expect(oil?.variancePct).toBe(5);
    expect(oil?.flagged).toBe(true);
    expect(result.lines.filter((line) => line.flagged)).toHaveLength(1);
  });
});
