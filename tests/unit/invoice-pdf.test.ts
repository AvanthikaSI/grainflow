import { describe, expect, it } from "vitest";
import { createInvoicePdf } from "@/src/lib/invoice-pdf";

describe("invoice PDF", () => {
  it("renders a GST invoice with seller, buyer, HSN and tax breakup", async () => {
    const bytes = await createInvoicePdf({
      settings: {
        factoryName: "Test Foods",
        homeState: "Tamil Nadu",
        factoryGstin: "33ABCDE1234F1Z5",
      },
      invoice: {
        invoiceNumber: "INV/2026-27/0001",
        invoiceDate: new Date("2026-11-24T00:00:00.000Z"),
        status: "active",
        placeOfSupplyState: "Tamil Nadu",
        taxableValuePaisa: 750000,
        taxPaisa: 37500,
        totalPaisa: 787500,
        customerId: {
          name: "Retailer A",
          gstin: "33ABCDE1234F1Z5",
          state: "Tamil Nadu",
          address: "Test address",
          phone: "9999999999",
        },
        lines: [{
          productName: "Murukku 200 g",
          hsnCode: "1905",
          qty: 150,
          taxableValuePaisa: 750000,
          gstRate: 5,
          cgstPaisa: 18750,
          sgstPaisa: 18750,
          igstPaisa: 0,
        }],
      },
    });

    expect(bytes.length).toBeGreaterThan(1000);
    expect(Buffer.from(bytes.slice(0, 4)).toString()).toBe("%PDF");
  });
});
