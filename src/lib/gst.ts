export type TaxableLine = { taxableValuePaisa: number; gstRate: number };

export type TaxBreakup = {
  cgstPaisa: number;
  sgstPaisa: number;
  igstPaisa: number;
  taxPaisa: number;
  totalPaisa: number;
};

export function calculateLineTax(taxableValuePaisa: number, gstRate: number, intraState: boolean) {
  if (!Number.isInteger(taxableValuePaisa) || taxableValuePaisa < 0) {
    throw new Error("Taxable value must be integer paisa");
  }
  if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 100) {
    throw new Error("GST rate must be between 0 and 100");
  }

  if (intraState) {
    const cgstPaisa = Math.round((taxableValuePaisa * gstRate) / 200);
    return { cgstPaisa, sgstPaisa: cgstPaisa, igstPaisa: 0, taxPaisa: cgstPaisa * 2 };
  }

  const igstPaisa = Math.round((taxableValuePaisa * gstRate) / 100);
  return { cgstPaisa: 0, sgstPaisa: 0, igstPaisa, taxPaisa: igstPaisa };
}

export function calculateInvoiceTotals(lines: TaxableLine[], intraState: boolean) {
  return lines.reduce<TaxBreakup>((totals, line) => {
    const tax = calculateLineTax(line.taxableValuePaisa, line.gstRate, intraState);
    totals.cgstPaisa += tax.cgstPaisa;
    totals.sgstPaisa += tax.sgstPaisa;
    totals.igstPaisa += tax.igstPaisa;
    totals.taxPaisa += tax.taxPaisa;
    totals.totalPaisa += line.taxableValuePaisa + tax.taxPaisa;
    return totals;
  }, { cgstPaisa: 0, sgstPaisa: 0, igstPaisa: 0, taxPaisa: 0, totalPaisa: 0 });
}
