import { describe, expect, it } from "vitest";
import { resourceConfigs } from "@/src/lib/resource-config";
import { buildResourceBody, formFromRow } from "@/src/lib/resource-form";

describe("resource form paisa round-trip", () => {
  it("hydrates and saves products sellingPricePaisa without 100x inflation", () => {
    const row = {
      _id: "prod-1",
      name: "Masala Peanuts",
      sku: "MP-200",
      packSize: { value: 200, unit: "g" },
      gstRate: 5,
      sellingPricePaisa: 5000,
      isActive: true,
    };

    const form = formFromRow(resourceConfigs.products, row);
    expect(form.sellingPricePaisa).toBe("50.00");

    const unchanged = buildResourceBody(resourceConfigs.products, form);
    expect(unchanged.sellingPricePaisa).toBe(5000);

    const edited = buildResourceBody(resourceConfigs.products, { ...form, sellingPricePaisa: "54.25" });
    expect(edited.sellingPricePaisa).toBe(5425);
  });

  it("handles customer creditLimitPaisa when set and when unset/cleared", () => {
    const withLimit = {
      _id: "cust-1",
      name: "Nandini Mart",
      creditLimitPaisa: 250000,
      priceListId: { _id: "pl-1" },
      isActive: true,
    };

    const form = formFromRow(resourceConfigs.customers, withLimit);
    expect(form.creditLimitPaisa).toBe("2500.00");
    expect(form.priceListId).toBe("pl-1");

    const body = buildResourceBody(resourceConfigs.customers, form);
    expect(body.creditLimitPaisa).toBe(250000);
    expect(body.priceListId).toBe("pl-1");

    const withoutLimit = {
      _id: "cust-2",
      name: "Cash Counter",
      creditLimitPaisa: null,
      isActive: true,
    };
    const unsetForm = formFromRow(resourceConfigs.customers, withoutLimit);
    expect(unsetForm.creditLimitPaisa).toBe("");
    const unsetBody = buildResourceBody(resourceConfigs.customers, unsetForm);
    expect(unsetBody.creditLimitPaisa).toBeUndefined();
  });

  it("preserves exact paisa values across overheads, payments, and price-list edits", () => {
    const overheadForm = formFromRow(resourceConfigs.overheads, {
      _id: "oh-1",
      type: "labour",
      amountPaisa: 120000,
      period: "2026-11",
    });
    expect(overheadForm.amountPaisa).toBe("1200.00");
    expect(buildResourceBody(resourceConfigs.overheads, overheadForm).amountPaisa).toBe(120000);

    const paymentForm = formFromRow(resourceConfigs.payments, {
      _id: "pay-1",
      customerId: { _id: "cust-1" },
      amountPaisa: 45050,
      method: "upi",
      paidAt: "2026-11-26T00:00:00.000Z",
    });
    expect(paymentForm.amountPaisa).toBe("450.50");
    expect(buildResourceBody(resourceConfigs.payments, paymentForm).amountPaisa).toBe(45050);

    const priceListForm = formFromRow(resourceConfigs["price-list"], {
      _id: "pl-1",
      productId: { _id: "prod-1" },
      pricePaisa: 4750,
      effectiveFrom: "2026-11-01T00:00:00.000Z",
    });
    expect(priceListForm.pricePaisa).toBe("47.50");
    expect(buildResourceBody(resourceConfigs["price-list"], priceListForm).pricePaisa).toBe(4750);
  });
});
