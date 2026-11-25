import { describe, expect, it } from "vitest";
import { gstinChecksum, isValidGstin } from "@/src/lib/gstin";
import { indianStateNames, isIndianState, stateForGstin } from "@/src/lib/indian-states";
import { Customer, Supplier } from "@/src/models";

describe("GSTIN validation", () => {
  it("computes the documented checksum", () => {
    expect(gstinChecksum("27AAPFU0939F1Z")).toBe("V");
  });

  it("accepts a structurally valid GSTIN with the right checksum", () => {
    expect(isValidGstin("27AAPFU0939F1ZV")).toBe(true);
  });

  it("rejects an invalid checksum and an unknown state code", () => {
    expect(isValidGstin("27AAPFU0939F1ZA")).toBe(false);
    expect(isValidGstin("99AAPFU0939F1ZV")).toBe(false);
  });

  it("exposes current Indian states for constrained dropdowns", () => {
    expect(isIndianState("Tamil Nadu")).toBe(true);
    expect(isIndianState("Atlantis")).toBe(false);
    expect(indianStateNames).toContain("Tamil Nadu");
    expect(stateForGstin("29AAPFU0939F1ZV")).toBe("Karnataka");
  });

  it("allows an omitted GSTIN on unregistered customers and suppliers", async () => {
    const customer = new Customer({ name: "Unregistered Retailer", type: "retailer", state: "Tamil Nadu" });
    const supplier = new Supplier({ name: "Local Supplier", state: "Tamil Nadu" });
    await expect(customer.validate()).resolves.toBeUndefined();
    await expect(supplier.validate()).resolves.toBeUndefined();
  });
});
