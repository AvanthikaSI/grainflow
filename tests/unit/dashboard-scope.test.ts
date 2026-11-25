import { describe, expect, it } from "vitest";
import { dashboardOrderFilter } from "@/src/services/dashboard.service";

describe("dashboard order scoping", () => {
  it("scopes salesmen to their own orders", () => {
    expect(dashboardOrderFilter({ role: "salesman", id: "salesman-1" })).toEqual({ salesmanId: "salesman-1" });
  });

  it("does not expose orders when a salesman id is missing", () => {
    expect(dashboardOrderFilter({ role: "salesman" })).toEqual({ _id: { $exists: false } });
  });

  it("gives full visibility to admin and owner", () => {
    expect(dashboardOrderFilter({ role: "admin", id: "admin-1" })).toEqual({});
    expect(dashboardOrderFilter({ role: "owner", id: "owner-1" })).toEqual({});
  });

  it("does not expose orders to roles without order access", () => {
    expect(dashboardOrderFilter({ role: "production", id: "production-1" })).toEqual({ _id: { $exists: false } });
  });
});
