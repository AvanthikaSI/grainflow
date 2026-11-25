import { describe, expect, it } from "vitest";
import { calculatePeriodBalance } from "@/src/lib/ledger";

describe("ledger balance math", () => {
  const entries = [
    { direction: "in" as const, qtyBase: 100000, createdAt: new Date("2026-01-01") },
    { direction: "in" as const, qtyBase: 60000, createdAt: new Date("2026-01-03") },
    { direction: "out" as const, qtyBase: 40000, createdAt: new Date("2026-01-05") },
  ];

  it("calculates opening, movement and closing for a period", () => {
    const result = calculatePeriodBalance(entries, new Date("2026-01-04"), new Date("2026-01-06"));
    expect(result).toEqual({ opening: 160000, incoming: 0, outgoing: 40000, closing: 120000 });
  });

  it("uses all entries when no period is supplied", () => {
    const result = calculatePeriodBalance(entries);
    expect(result.closing).toBe(120000);
  });

  it("treats everything up to a to-date as in-period movement when no from-date is supplied", () => {
    const result = calculatePeriodBalance(entries, undefined, new Date("2026-01-03"));
    expect(result).toEqual({ opening: 0, incoming: 160000, outgoing: 0, closing: 160000 });
  });
});
