import { describe, expect, it } from "vitest";
import { convertToBaseUnit, getConversionFactor } from "@/src/lib/units";

describe("base-unit conversion", () => {
  it("converts kilograms and litres without floating-point drift", () => {
    expect(convertToBaseUnit(40, "kg", { baseUnit: "g" })).toBe(40000);
    expect(convertToBaseUnit(1.2, "kg", { baseUnit: "g" })).toBe(1200);
    expect(convertToBaseUnit(10.5, "L", { baseUnit: "ml" })).toBe(10500);
  });

  it("converts cartons with a configurable carton size", () => {
    const definition = { baseUnit: "piece" as const, cartonSize: 20 };
    expect(convertToBaseUnit(9, "carton", definition)).toBe(180);
    expect(getConversionFactor("carton", definition)).toBe(20);
  });

  it("rejects incompatible or incomplete conversions", () => {
    expect(() => convertToBaseUnit(1, "carton", { baseUnit: "piece" })).toThrow();
    expect(() => convertToBaseUnit(1, "kg", { baseUnit: "ml" })).toThrow();
    expect(() => convertToBaseUnit(10.5, "g", { baseUnit: "g" })).toThrow();
  });
});
