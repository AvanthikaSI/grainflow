import { formatCount, formatPaisa } from "@/src/lib/money";

export const reportKeys = ["sales", "gst", "purchases", "stock", "production", "payments"] as const;

export type ReportKey = (typeof reportKeys)[number];
export type ReportFormat = "text" | "date" | "money" | "number" | "percent";
export type ReportCell = string | number | null | undefined;

export type ReportColumn = {
  key: string;
  label: string;
  format?: ReportFormat;
  width?: number;
};

export type ReportSection = {
  key: string;
  title: string;
  description?: string;
  columns: ReportColumn[];
  rows: Array<Record<string, ReportCell>>;
  totals?: Record<string, ReportCell>;
};

export type ReportSummaryItem = {
  label: string;
  value: ReportCell;
  format?: Exclude<ReportFormat, "date">;
  note?: string;
};

export type ReportPayload = {
  key: string;
  title: string;
  subtitle: string;
  generatedAt: string;
  rangeLabel: string;
  summary: ReportSummaryItem[];
  sections: ReportSection[];
  notes: string[];
};

export type ReportDefinition = {
  key: ReportKey;
  label: string;
  title: string;
  subtitle: string;
};

export const reportDefinitions: Record<ReportKey, ReportDefinition> = {
  sales: {
    key: "sales",
    label: "Sales register",
    title: "Sales register",
    subtitle: "Active invoices by customer, product, taxable value, GST and total value.",
  },
  gst: {
    key: "gst",
    label: "GST summary",
    title: "GST summary",
    subtitle: "Outward supplies by GST rate and intra-state versus inter-state place of supply.",
  },
  purchases: {
    key: "purchases",
    label: "Purchase register",
    title: "Purchase register",
    subtitle: "Posted supplier receipts by purchase, supplier and inventory item.",
  },
  stock: {
    key: "stock",
    label: "Stock summary & ledger",
    title: "Stock summary and ledger",
    subtitle: "Opening, receipts, issues and closing balances split across stock categories, with the source ledger.",
  },
  production: {
    key: "production",
    label: "Production report",
    title: "Production report",
    subtitle: "Posted runs with planned versus actual output, component consumption, wastage and variance flags.",
  },
  payments: {
    key: "payments",
    label: "Payments & ageing",
    title: "Payments, collections and outstanding ageing",
    subtitle: "Collections in the selected period and customer outstanding balances aged from the invoice date.",
  },
};

export function isReportKey(value: string): value is ReportKey {
  return (reportKeys as readonly string[]).includes(value);
}

export function formatReportCell(value: ReportCell, format: ReportFormat = "text") {
  if (value === undefined || value === null || value === "") return "—";
  if (format === "money") return formatPaisa(Number(value));
  if (format === "date") {
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(date);
  }
  if (format === "number") {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? formatCount(numeric) : String(value);
  }
  if (format === "percent") {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? `${numeric.toFixed(2)}%` : String(value);
  }
  return String(value);
}

export function formatExportCell(value: ReportCell, format: ReportFormat = "text") {
  if (value === undefined || value === null || value === "") return "";
  if (format === "money") {
    return `INR ${(Number(value) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (format === "date") {
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(date);
  }
  if (format === "number") return Number(value).toLocaleString("en-IN");
  if (format === "percent") return `${Number(value).toFixed(2)}%`;
  return String(value);
}
