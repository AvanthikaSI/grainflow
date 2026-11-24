import { describe, expect, it } from "vitest";
import { canAccess, pageRoles } from "@/src/lib/rbac";

describe("role based access", () => {
  it("lets salesmen create orders but not approve them", () => {
    expect(canAccess("salesman", "orders.create")).toBe(true);
    expect(canAccess("salesman", "orders.approve")).toBe(false);
  });

  it("lets accountants record payments but not edit products", () => {
    expect(canAccess("accountant", "payments.create")).toBe(true);
    expect(canAccess("accountant", "products.update")).toBe(false);
  });

  it("keeps the owner read-only", () => {
    expect(canAccess("owner", "dashboard.read")).toBe(true);
    expect(canAccess("owner", "products.create")).toBe(false);
  });

  it("maps role home paths to the right roles", () => {
    expect(pageRoles("/salesman")).toContain("salesman");
    expect(pageRoles("/salesman")).not.toContain("admin");
    expect(pageRoles("/settings")).toContain("admin");
    expect(pageRoles("/settings")).not.toContain("salesman");
  });
});
