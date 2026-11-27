import { describe, expect, it } from "vitest";
import { canAccess, pageRoles, permissions } from "@/src/lib/rbac";

describe("role based access", () => {
  it("lets salesmen create orders but not approve them", () => {
    expect(canAccess("salesman", "orders.create")).toBe(true);
    expect(canAccess("salesman", "orders.approve")).toBe(false);
  });

  it("lets accountants record payments but not edit products", () => {
    expect(canAccess("accountant", "payments.create")).toBe(true);
    expect(canAccess("accountant", "products.update")).toBe(false);
  });

  it("keeps the owner read-only across operations and finance", () => {
    expect(canAccess("owner", "dashboard.read")).toBe(true);
    expect(canAccess("owner", "production-runs.read")).toBe(true);
    expect(canAccess("owner", "reports.read")).toBe(true);
    expect(canAccess("owner", "products.create")).toBe(false);
    expect(canAccess("owner", "bom.create")).toBe(false);
    expect(canAccess("owner", "purchases.create")).toBe(false);
    expect(canAccess("owner", "production-runs.create")).toBe(false);
    expect(canAccess("owner", "production-runs.reverse")).toBe(false);
    expect(canAccess("owner", "payments.create")).toBe(false);
    expect(canAccess("owner", "overheads.update")).toBe(false);
    expect(canAccess("owner", "settings.update")).toBe(false);
    const writeActions = Object.entries(permissions).filter(([key]) => /(create|update|delete|reverse|cancel|reconcile)$/.test(key));
    for (const [, roles] of writeActions) expect(roles).not.toContain("owner");
  });

  it("maps role home paths to the right roles", () => {
    expect(pageRoles("/salesman")).toContain("salesman");
    expect(pageRoles("/salesman")).not.toContain("admin");
    expect(pageRoles("/settings")).toContain("admin");
    expect(pageRoles("/settings")).not.toContain("salesman");
  });

  it("keeps accounting reports read-only for finance and oversight roles", () => {
    expect(canAccess("accountant", "reports.read")).toBe(true);
    expect(canAccess("accountant", "reports.export")).toBe(true);
    expect(canAccess("owner", "reports.read")).toBe(true);
    expect(canAccess("salesman", "reports.read")).toBe(false);
    expect(canAccess("production", "reports.read")).toBe(false);
    expect(pageRoles("/accountant/reports/sales")).toContain("accountant");
    expect(pageRoles("/accountant/reports/sales")).not.toContain("salesman");
  });

  it("limits costing to operations and finance roles", () => {
    expect(canAccess("production", "costing.read")).toBe(true);
    expect(canAccess("accountant", "costing.read")).toBe(true);
    expect(canAccess("salesman", "costing.read")).toBe(false);
    expect(pageRoles("/costing")).toContain("owner");
    expect(pageRoles("/costing")).not.toContain("salesman");
  });

  it("prevents in-place production-run edits while allowing reversal", () => {
    expect(canAccess("admin", "production-runs.update")).toBe(false);
    expect(canAccess("production", "production-runs.update")).toBe(false);
    expect(canAccess("production", "production-runs.create")).toBe(true);
    expect(canAccess("production", "production-runs.reverse")).toBe(true);
  });

  it("keeps the audit viewer read-only and out of shop-floor roles", () => {
    expect(canAccess("admin", "audit-logs.read")).toBe(true);
    expect(canAccess("owner", "audit-logs.read")).toBe(true);
    expect(canAccess("accountant", "audit-logs.read")).toBe(true);
    expect(canAccess("salesman", "audit-logs.read")).toBe(false);
    expect(canAccess("production", "audit-logs.read")).toBe(false);
    expect(canAccess("admin", "audit-logs.create")).toBe(false);
    expect(canAccess("admin", "audit-logs.update")).toBe(false);
    expect(canAccess("admin", "audit-logs.delete")).toBe(false);
  });

  it("enforces role boundaries across production, accountant, salesman, and admin", () => {
    // Purchases create ledger entries and weighted average costs, so in-place update is disabled.
    expect(canAccess("admin", "purchases.update")).toBe(false);
    expect(canAccess("production", "purchases.update")).toBe(false);

    // Production stays isolated from commercial sales, customer PII, and financial ledgers.
    expect(canAccess("production", "orders.read")).toBe(false);
    expect(canAccess("production", "invoices.read")).toBe(false);
    expect(canAccess("production", "payments.read")).toBe(false);
    expect(canAccess("production", "customers.read")).toBe(false);
    expect(canAccess("production", "users.read")).toBe(false);

    // Accountant can handle payments/e-invoices/overheads/reports, not operational stock or order mutations.
    expect(canAccess("accountant", "invoices.einvoice")).toBe(true);
    expect(canAccess("accountant", "overheads.update")).toBe(true);
    expect(canAccess("accountant", "tally.export")).toBe(true);
    expect(canAccess("accountant", "orders.approve")).toBe(false);
    expect(canAccess("accountant", "dispatches.create")).toBe(false);
    expect(canAccess("accountant", "production-runs.create")).toBe(false);
    expect(canAccess("accountant", "settings.update")).toBe(false);

    // Salesman cannot read factory-wide financial, purchase, production, or user administration resources.
    expect(canAccess("salesman", "purchases.read")).toBe(false);
    expect(canAccess("salesman", "production-runs.read")).toBe(false);
    expect(canAccess("salesman", "payments.read")).toBe(false);
    expect(canAccess("salesman", "credit-notes.read")).toBe(false);
    expect(canAccess("salesman", "users.read")).toBe(false);
  });
});
