import { formatSubPaisaRate } from "@/src/lib/costing";
import { formatCount, formatPaisa } from "@/src/lib/money";
import { getNestedValue, type ColumnConfig } from "@/src/lib/resource-config";

export function StatusPill({ value }: { value: unknown }) {
  const label = String(value ?? "—").replaceAll("_", " ");
  const tone = ["active", "posted", "approved", "dispatched", "invoiced"].includes(label)
    ? "good"
    : ["cancelled", "rejected", "draft"].includes(label)
      ? "bad"
      : ["submitted", "low", "flagged"].includes(label)
        ? "warn"
        : "neutral";
  return <span className={`status-pill ${tone}`}><i />{label}</span>;
}

export function shortId(value: unknown) {
  const text = String(value ?? "—");
  return text.length > 14 ? `${text.slice(0, 8)}…${text.slice(-4)}` : text;
}

export function formatDate(value: unknown) {
  if (!value) return "—";
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(date);
}

function displayName(value: unknown) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "object") {
    const doc = value as Record<string, unknown>;
    if (doc.value !== undefined && doc.value !== null && doc.value !== "") {
      return `${doc.value}${doc.unit ? ` ${doc.unit}` : ""}`;
    }
    return String(doc.name ?? doc.invoiceNumber ?? doc.sku ?? shortId(doc._id ?? doc));
  }
  return String(value);
}

function summarizeLines(value: unknown) {
  if (!Array.isArray(value) || value.length === 0) return "—";
  const parts = value.slice(0, 3).map((line) => {
    if (!line || typeof line !== "object") return "Line";
    const item = line as Record<string, unknown>;
    const name = displayName(item.itemName) ?? displayName(item.productName) ?? displayName(item.itemId) ?? displayName(item.productId) ?? "Item";
    const qty = item.qtyBase ?? item.qty ?? item.actualQtyBase;
    return qty ? `${name} · ${String(qty)}` : name;
  });
  return value.length > 3 ? `${parts.join(", ")} +${value.length - 3}` : parts.join(", ");
}

export function formatCell(row: Record<string, unknown>, column: ColumnConfig) {
  const raw = getNestedValue(row, column.key);
  if (raw === undefined || raw === null || raw === "") return <span className="muted">—</span>;

  switch (column.format) {
    case "paisa":
      return typeof raw === "number" ? formatPaisa(raw) : String(raw);
    case "unitRate": {
      const subPaisa = getNestedValue(row, "weightedAverageCostSubPaisa");
      return formatSubPaisaRate(typeof raw === "number" ? raw : Number(raw), typeof subPaisa === "number" ? subPaisa : undefined);
    }
    case "date":
      return formatDate(raw);
    case "count": {
      const numeric = typeof raw === "number" ? raw : Number(raw);
      if (Number.isInteger(numeric)) return new Intl.NumberFormat("en-IN").format(numeric);
      return `${Number(numeric.toFixed(2))}%`;
    }
    case "status":
      return <StatusPill value={raw} />;
    case "lines":
      return <span className="cell-lines">{summarizeLines(raw)}</span>;
    case "coverage": {
      const checks = Array.isArray(raw)
        ? raw.filter((check): check is { covered?: boolean; shortage?: number; productName?: string } => Boolean(check) && typeof check === "object")
        : [];
      if (!checks.length) return <span className="muted">—</span>;
      const shortages = checks.filter((check) => check.covered === false);
      const title = shortages.map((check) => `${check.productName ?? "Item"}: short ${formatCount(check.shortage ?? 0)}`).join("\n");
      return <span className={`status-pill ${shortages.length ? "bad" : "good"}`} title={title}><i />{shortages.length ? `${shortages.length} short` : "Covered"}</span>;
    }
    default:
      return displayName(raw) ?? "—";
  }
}
