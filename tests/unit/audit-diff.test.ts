import { describe, expect, it } from "vitest";
import { diffAuditValues, formatAuditValue } from "@/src/lib/audit-diff";

describe("audit before/after diffs", () => {
  it("reports nested invoice and production changes without unchanged noise", () => {
    const before = {
      status: "active",
      totalPaisa: 10000,
      lines: [{ productId: "a", qty: 2, taxableValuePaisa: 5000 }],
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const after = {
      status: "cancelled",
      totalPaisa: 10000,
      lines: [{ productId: "a", qty: 3, taxableValuePaisa: 5000 }],
      updatedAt: "2026-01-02T00:00:00.000Z",
      creditNoteId: "note-1",
    };

    const diff = diffAuditValues(before, after);
    expect(diff.truncated).toBe(false);
    expect(diff.changes).toEqual([
      { path: "creditNoteId", before: null, after: "note-1" },
      { path: "lines[0].qty", before: 2, after: 3 },
      { path: "status", before: "active", after: "cancelled" },
    ]);
  });

  it("treats a create as additions and a cancel as status and link changes", () => {
    expect(diffAuditValues(null, { status: "posted", actualOutputQty: 120 }).changes).toEqual([
      { path: "actualOutputQty", before: null, after: 120 },
      { path: "status", before: null, after: "posted" },
    ]);
    expect(diffAuditValues({ status: "posted", reversalId: null }, { status: "cancelled", reversalId: "r1" }).changes).toEqual([
      { path: "reversalId", before: null, after: "r1" },
      { path: "status", before: "posted", after: "cancelled" },
    ]);
  });

  it("normalizes dates and object ids, ignores secrets, and caps large diffs", () => {
    const date = new Date("2026-02-03T04:05:06.000Z");
    const diff = diffAuditValues(
      { passwordHash: "old", at: date },
      { passwordHash: "new", at: date, extra: "x" },
    );
    expect(diff.changes).toEqual([{ path: "extra", before: null, after: "x" }]);

    const large = diffAuditValues({}, Object.fromEntries(Array.from({ length: 205 }, (_, index) => [`field${index}`, index])), 10);
    expect(large.changes).toHaveLength(10);
    expect(large.truncated).toBe(true);
  });

  it("formats compact values for the viewer", () => {
    expect(formatAuditValue(null)).toBe("—");
    expect(formatAuditValue(false)).toBe("false");
    expect(formatAuditValue([1, 2])).toBe("[1,2]");
    expect(formatAuditValue({ a: 1 })).toBe("{\"a\":1}");
  });
});
