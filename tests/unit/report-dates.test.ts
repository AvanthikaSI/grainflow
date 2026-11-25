import { describe, expect, it } from "vitest";
import { parseReportDate, parseReportRange } from "@/src/lib/report-dates";

describe("report date ranges", () => {
  it("turns date-only filters into local start and end of day", () => {
    const from = parseReportDate("2026-11-01", false);
    const to = parseReportDate("2026-11-30", true);
    expect(from?.getHours()).toBe(0);
    expect(to?.getHours()).toBe(23);
    expect(to?.getMinutes()).toBe(59);
  });

  it("rejects impossible dates and reversed ranges", () => {
    expect(parseReportDate("2026-02-30", false)).toBeNull();
    expect(() => parseReportRange(new URLSearchParams({ from: "2026-11-30", to: "2026-11-01" }))).toThrow();
  });
});
