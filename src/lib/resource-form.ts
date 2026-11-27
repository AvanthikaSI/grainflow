import { paisaFromRupees } from "@/src/lib/money";
import {
  getNestedValue,
  setNestedValue,
  type FieldConfig,
  type ResourceConfig,
} from "@/src/lib/resource-config";

export type ResourceRow = Record<string, unknown>;
export type LineDraft = Record<string, string>;

function today() {
  return new Date().toISOString().slice(0, 10);
}

function idValue(value: unknown) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value === "object") {
    const doc = value as Record<string, unknown>;
    return String(doc._id ?? "");
  }
  return String(value);
}

function initialValue(field: FieldConfig): unknown {
  if (field.type === "lines") return [];
  if (field.type === "packSize") return { value: "", unit: "g" };
  if (field.type === "json") return field.key === "overheads" ? "[]" : "{}";
  if (field.type === "date") return today();
  if (field.type === "boolean") return true;
  if (field.type === "select" && field.options?.length) return field.options[0];
  return "";
}

/** Creates default form state for creating a new resource record. */
export function blankForm(config: ResourceConfig) {
  return Object.fromEntries(config.fields.map((field) => [field.key, initialValue(field)]));
}

/** Hydrates edit form state from an API row, converting stored paisa values back to rupees. */
export function formFromRow(config: ResourceConfig, row: ResourceRow) {
  const form: Record<string, unknown> = {};
  for (const field of config.fields) {
    const raw = getNestedValue(row, field.key);
    if (field.type === "lines") {
      form[field.key] = Array.isArray(raw) ? raw.map((line) => {
        const item = line && typeof line === "object" ? line as Record<string, unknown> : {};
        return {
          itemId: idValue(item.itemId ?? item.productId),
          qty: String(item.qty ?? item.qtyPerBatch ?? ""),
          unit: String(item.unit ?? "g"),
          rate: item.ratePaisa !== undefined
            ? (Number(item.ratePaisa) / 100).toFixed(2)
            : item.unitPricePaisa !== undefined ? (Number(item.unitPricePaisa) / 100).toFixed(2) : "",
          batchNumber: String(item.batchNumber ?? ""),
          expiryDate: item.expiryDate ? new Date(String(item.expiryDate)).toISOString().slice(0, 10) : "",
        };
      }) : [];
      continue;
    }
    if (field.type === "date") {
      form[field.key] = raw ? new Date(String(raw)).toISOString().slice(0, 10) : "";
      continue;
    }
    if (field.type === "boolean") {
      form[field.key] = Boolean(raw);
      continue;
    }
    if (field.type === "packSize") {
      const pack = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
      form[field.key] = { value: String(pack.value ?? ""), unit: String(pack.unit ?? "g") };
      continue;
    }
    if (field.type === "json") {
      form[field.key] = typeof raw === "string" ? raw : JSON.stringify(raw ?? (field.key === "overheads" ? [] : {}));
      continue;
    }
    if (field.type === "number" && field.paisa) {
      if (raw === undefined || raw === null || raw === "") {
        form[field.key] = "";
      } else {
        const numeric = Number(raw);
        form[field.key] = Number.isFinite(numeric) ? (numeric / 100).toFixed(2) : "";
      }
      continue;
    }
    form[field.key] = field.type === "password" ? "" : raw === undefined || raw === null ? "" : idValue(raw);
  }
  return form;
}

/** Serializes workspace form state back into an API request payload. */
export function buildResourceBody(config: ResourceConfig, form: Record<string, unknown>) {
  const body: Record<string, unknown> = {};
  for (const field of config.fields) {
    const raw = getNestedValue(form, field.key);
    if (raw === undefined || raw === null || raw === "" || (Array.isArray(raw) && !raw.length)) {
      if (field.nullable && raw !== undefined) setNestedValue(body, field.key, null);
      continue;
    }

    if (field.type === "lines") {
      const lines = raw as LineDraft[];
      const normalized = lines.map((line) => {
        const qty = Number(line.qty ?? 0);
        if (field.lineMode === "inventory" || field.lineMode === "purchase") {
          return {
            itemId: line.itemId,
            qty,
            unit: line.unit || "g",
            ratePaisa: paisaFromRupees(Number(line.rate ?? 0)),
            ...(line.batchNumber ? { batchNumber: line.batchNumber } : {}),
            ...(line.expiryDate ? { expiryDate: new Date(`${line.expiryDate}T00:00:00.000Z`).toISOString() } : {}),
          };
        }
        if (field.lineMode === "order") {
          return { productId: line.itemId, qty, unitPricePaisa: paisaFromRupees(Number(line.rate ?? 0)) };
        }
        if (field.lineMode === "bom") {
          return { itemId: line.itemId, qtyPerBatch: qty, unit: line.unit || "g" };
        }
        return { itemId: line.itemId, qty, unit: line.unit || "g" };
      });
      setNestedValue(body, field.key, normalized);
      continue;
    }
    if (field.type === "json") {
      setNestedValue(body, field.key, JSON.parse(String(raw)));
      continue;
    }
    if (field.type === "boolean") {
      setNestedValue(body, field.key, Boolean(raw));
      continue;
    }
    if (field.type === "number") {
      const numeric = Number(raw);
      setNestedValue(body, field.key, field.paisa ? paisaFromRupees(numeric) : numeric);
      continue;
    }
    if (field.type === "date") {
      setNestedValue(body, field.key, new Date(String(raw)).toISOString());
      continue;
    }
    if (field.type === "packSize") {
      const pack = raw as { value?: string; unit?: string };
      setNestedValue(body, field.key, { value: Number(pack.value ?? 0), unit: pack.unit ?? "g" });
      continue;
    }
    setNestedValue(body, field.key, raw);
  }
  return body;
}
