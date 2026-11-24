import { describe, expect, it } from "vitest";
import { formatInvoiceNumber, getFinancialYearKey } from "@/src/lib/financial-year";

describe("financial-year numbering", () => {
  it("rolls over in April, not January", () => {
    expect(getFinancialYearKey(new Date("2026-03-31T00:00:00Z"))).toBe("2025-26");
    expect(getFinancialYearKey(new Date("2026-04-01T00:00:00Z"))).toBe("2026-27");
    expect(getFinancialYearKey(new Date("2027-01-15T00:00:00Z"))).toBe("2026-27");
  });

  it("pads invoice sequences", () => {
    expect(formatInvoiceNumber(1, "2026-27")).toBe("INV/2026-27/0001");
  });
});
