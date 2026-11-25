import { describe, expect, it } from "vitest";
import { calculateInvoiceTotals, calculateLineTax } from "@/src/lib/gst";
import { paisaFromRupees } from "@/src/lib/money";

describe("integer-paisa GST math", () => {
  const taxable = paisaFromRupees(7500);

  it("splits intra-state tax into equal CGST and SGST", () => {
    expect(calculateLineTax(taxable, 5, true)).toEqual({
      cgstPaisa: 18750,
      sgstPaisa: 18750,
      igstPaisa: 0,
      taxPaisa: 37500,
    });
    expect(calculateInvoiceTotals([{ taxableValuePaisa: taxable, gstRate: 5 }], true).totalPaisa).toBe(787500);
  });

  it("uses IGST for inter-state supplies", () => {
    expect(calculateLineTax(taxable, 5, false)).toEqual({
      cgstPaisa: 0,
      sgstPaisa: 0,
      igstPaisa: 37500,
      taxPaisa: 37500,
    });
  });

  it("matches the benchmark intra-state invoice total", () => {
    const totals = calculateInvoiceTotals([{ taxableValuePaisa: paisaFromRupees(7500), gstRate: 5 }], true);
    expect(totals).toEqual({
      cgstPaisa: 18750,
      sgstPaisa: 18750,
      igstPaisa: 0,
      taxPaisa: 37500,
      totalPaisa: 787500,
    });
  });

  it("rounds half-paisa tax components consistently", () => {
    expect(calculateLineTax(20, 5, true)).toMatchObject({ cgstPaisa: 1, sgstPaisa: 1, taxPaisa: 2 });
    expect(calculateLineTax(20, 5, false)).toMatchObject({ igstPaisa: 1, taxPaisa: 1 });
  });
});
