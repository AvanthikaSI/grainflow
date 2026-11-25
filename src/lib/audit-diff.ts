export type AuditFieldChange = {
  path: string;
  before: unknown;
  after: unknown;
};

export type AuditDiff = {
  changes: AuditFieldChange[];
  truncated: boolean;
};

const ignoredFields = new Set(["passwordHash", "__v", "updatedAt"]);

function isObjectId(value: unknown) {
  return Boolean(value)
    && typeof value === "object"
    && typeof (value as { toHexString?: unknown }).toHexString === "function"
    && typeof (value as { constructor?: { name?: string } }).constructor?.name === "string"
    && (value as { constructor: { name: string } }).constructor.name === "ObjectId";
}

function normalize(value: unknown): unknown {
  if (value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (isObjectId(value)) return (value as { toString: () => string }).toString();
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) result[key] = normalize(item);
    return result;
  }
  return value;
}

function flatten(value: unknown, prefix: string, result: Map<string, unknown>) {
  const normalized = normalize(value);
  if (normalized === null || normalized === undefined) {
    result.set(prefix, null);
    return;
  }
  if (Array.isArray(normalized)) {
    if (!normalized.length) {
      result.set(prefix, []);
      return;
    }
    normalized.forEach((item, index) => flatten(item, `${prefix}[${index}]`, result));
    return;
  }
  if (typeof normalized === "object") {
    const entries = Object.entries(normalized as Record<string, unknown>);
    if (!entries.length) {
      result.set(prefix, {});
      return;
    }
    for (const [key, item] of entries) {
      if (ignoredFields.has(key)) continue;
      flatten(item, prefix ? `${prefix}.${key}` : key, result);
    }
    return;
  }
  result.set(prefix, normalized);
}

function same(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function diffAuditValues(before: unknown, after: unknown, maxFields = 200): AuditDiff {
  const beforeFields = new Map<string, unknown>();
  const afterFields = new Map<string, unknown>();
  flatten(before, "", beforeFields);
  flatten(after, "", afterFields);

  const paths = new Set([...beforeFields.keys(), ...afterFields.keys()]);
  const changes: AuditFieldChange[] = [];
  for (const path of [...paths].sort()) {
    if (!path) continue;
    const previous = beforeFields.get(path) ?? null;
    const next = afterFields.get(path) ?? null;
    if (same(previous, next)) continue;
    changes.push({ path, before: previous, after: next });
  }

  return {
    changes: changes.slice(0, Math.max(maxFields, 1)),
    truncated: changes.length > Math.max(maxFields, 1),
  };
}

export function formatAuditValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) return value.length ? JSON.stringify(value) : "[]";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
