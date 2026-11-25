import { describe, expect, it } from "vitest";
import { exportToCsv, exportToExcel, exportToPdf, reportFilename } from "@/src/lib/report-export";
import type { ReportPayload } from "@/src/lib/reports";

const report: ReportPayload = {
  key: "payments",
  title: "Payments, collections and outstanding ageing",
  subtitle: "Collections and receivables by age.",
  generatedAt: "2026-11-24T10:00:00.000Z",
  rangeLabel: "01 Nov 2026 to 30 Nov 2026",
  summary: [
    { label: "Collections", value: 125050, format: "money", note: "In period" },
    { label: "Outstanding", value: 75000, format: "money", note: "Net of payments" },
  ],
  sections: [
    {
      key: "collections",
      title: "Collections",
      description: "Active payments",
      columns: [
        { key: "paidAt", label: "Paid", format: "date" },
        { key: "customer", label: "Customer" },
        { key: "amount", label: "Amount", format: "money" },
        { key: "bucket", label: "Ageing" },
      ],
      rows: [{ paidAt: "2026-11-10T00:00:00.000Z", customer: "A, B & Co", amount: 125050, bucket: "0–30 days" }],
      totals: { paidAt: "Total", amount: 125050 },
    },
  ],
  notes: ["Payments are read from the ledger-backed collections register."],
};

describe("report exports", () => {
  it("exports escaped CSV with sections, totals and notes", () => {
    const csv = exportToCsv(report);
    expect(csv).toContain("Collections");
    expect(csv).toContain('"A, B & Co"');
    expect(csv).toContain("INR 1,250.50");
    expect(csv).toContain("REPORT NOTES");
  });

  it("builds non-empty Excel and PDF files for the shared report template", async () => {
    const [excel, pdf] = await Promise.all([exportToExcel(report), exportToPdf(report)]);
    expect(excel.byteLength).toBeGreaterThan(1000);
    expect(String.fromCharCode(excel[0], excel[1])).toBe("PK");
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
  });

  it("names downloads by report and generation date", () => {
    expect(reportFilename(report, "pdf")).toBe("grainflow-payments-report-2026-11-24.pdf");
  });
});
