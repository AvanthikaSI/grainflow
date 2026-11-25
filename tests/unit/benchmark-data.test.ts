import { beforeAll, describe, expect, it } from "vitest";
import { calculateCostPerPacket, calculateMarginPaisa, recomputeWeightedAverageCost } from "@/src/lib/costing";
import { calculateLineTax } from "@/src/lib/gst";
import { convertToBaseUnit, getConversionFactor } from "@/src/lib/units";
import { loadSeedData, type SeedData } from "@/scripts/lib/seed-data";

let data: SeedData;

beforeAll(async () => {
  data = await loadSeedData();
});

function item(key: string) {
  const value = data.inventoryItems.find((entry) => entry.key === key);
  if (!value) throw new Error(`Missing fixture item ${key}`);
  return value;
}

function expectedBalance(key: string, product = false) {
  const value = data.benchmark.expected.balances.find((entry) => (
    product ? "productKey" in entry && entry.productKey === key : "itemKey" in entry && entry.itemKey === key
  ));
  if (!value) throw new Error(`Missing expected balance ${key}`);
  return value.closingBaseQty;
}

function toBase(qty: number, unit: Parameters<typeof convertToBaseUnit>[1], key: string) {
  const source = item(key);
  return convertToBaseUnit(qty, unit, { baseUnit: source.baseUnit, cartonSize: source.unitsPerCarton });
}

describe("Phase 11 benchmark fixture", () => {
  it("keeps the expected opening, receipt and issue balances consistent", () => {
    const purchase = data.benchmark.purchase.lines[0];
    const issue = data.benchmark.production.issuedLines;
    const flour = item("flour");
    const flourPurchase = toBase(purchase.qty, purchase.unit, "flour");
    const flourIssue = toBase(issue.find((line) => line.itemKey === "flour")!.qty, issue.find((line) => line.itemKey === "flour")!.unit, "flour");
    expect(flour.openingQtyBase + flourPurchase - flourIssue).toBe(expectedBalance("flour"));

    for (const line of issue) {
      if (line.itemKey === "flour") continue;
      expect(item(line.itemKey).openingQtyBase - toBase(line.qty, line.unit, line.itemKey)).toBe(expectedBalance(line.itemKey));
    }

    const dispatched = data.benchmark.orders
      .filter((order) => order.expected.dispatch)
      .reduce((total, order) => total + order.qty, 0);
    expect(data.products[0].openingQtyBase + data.benchmark.production.actualOutputQty - dispatched)
      .toBe(expectedBalance(data.products[0].key, true));
  });

  it("derives the expected material cost, cost per packet and margin", () => {
    const flour = item("flour");
    const purchase = data.benchmark.purchase.lines[0];
    const purchasedRate = Math.round(
      purchase.ratePaisa / getConversionFactor(purchase.unit, { baseUnit: flour.baseUnit, cartonSize: flour.unitsPerCarton }),
    );
    const flourWac = recomputeWeightedAverageCost({
      currentQtyBase: flour.openingQtyBase,
      currentWeightedAverageCostPaisa: flour.openingRatePaisaPerBaseUnit,
      purchasedQtyBase: toBase(purchase.qty, purchase.unit, "flour"),
      purchasedRatePaisaPerBaseUnit: purchasedRate,
    });

    const materialCostPaisa = data.benchmark.production.issuedLines.reduce((total, line) => {
      const source = item(line.itemKey);
      const rate = line.itemKey === "flour" ? flourWac : source.openingRatePaisaPerBaseUnit;
      return total + toBase(line.qty, line.unit, line.itemKey) * rate;
    }, 0);
    const overheadPaisa = data.benchmark.overheads.reduce((total, row) => total + row.amountPaisa, 0);
    const costPerPacketPaisa = calculateCostPerPacket(materialCostPaisa, overheadPaisa, data.benchmark.production.actualOutputQty);

    expect(materialCostPaisa).toBe(data.benchmark.expected.materialCostPaisa);
    expect(materialCostPaisa + overheadPaisa).toBe(data.benchmark.expected.totalCostPaisa);
    expect(costPerPacketPaisa).toBe(data.benchmark.expected.costPerPacketPaisa);
    expect(calculateMarginPaisa(data.products[0].sellingPricePaisa, costPerPacketPaisa)).toBe(data.benchmark.expected.marginPaisa);
  });

  it("keeps the GST and report expectations aligned", () => {
    const order = data.benchmark.orders.find((entry) => entry.expected.approve)!;
    const tax = calculateLineTax(order.qty * data.products[0].sellingPricePaisa, data.products[0].gstRate, true);
    expect(tax.cgstPaisa).toBe(order.expected.cgstPaisa);
    expect(tax.sgstPaisa).toBe(order.expected.sgstPaisa);
    expect(order.qty * data.products[0].sellingPricePaisa + tax.taxPaisa).toBe(order.expected.totalPaisa);
    expect(data.benchmark.expected.salesReport.totalPaisa).toBe(order.expected.totalPaisa);
    expect(data.benchmark.payment.expectedOutstandingPaisa)
      .toBe((order.expected.totalPaisa ?? 0) - data.benchmark.payment.amountPaisa);
  });
});
