/**
 * Shared, UI-agnostic description of a rich answer block.
 *
 * The assistant calls `present_data` with one of these payloads; the API stores it
 * on the assistant message's `meta.render` and the chat UI picks a component based
 * on `component`. Keeping this module free of server/browser imports lets both
 * sides (and unit tests) use the same shape.
 */

export const RENDER_COMPONENTS = [
  "table",
  "list",
  "cards",
  "accordion",
  "carousel",
  "flow",
  "stats",
  "timeline",
  "text",
] as const;

export type RenderComponent = (typeof RENDER_COMPONENTS)[number];

export type RenderTone = "neutral" | "good" | "warn" | "bad" | "accent";

export type RenderColumn = {
  key: string;
  label: string;
  paisa?: boolean;
  date?: boolean;
};

export type RenderItem = {
  title: string;
  subtitle?: string;
  description?: string;
  meta?: string;
  tone?: RenderTone;
};

export type RenderStep = {
  label: string;
  description?: string;
  status?: "done" | "active" | "todo";
};

export type RenderStat = {
  label: string;
  value: string;
  note?: string;
  tone?: RenderTone;
};

export type RenderBlock = {
  component: RenderComponent;
  title?: string;
  subtitle?: string;
  columns?: RenderColumn[];
  rows?: Array<Record<string, unknown>>;
  items?: RenderItem[];
  steps?: RenderStep[];
  stats?: RenderStat[];
  suggestions?: string[];
};

const KNOWN_TOOL_NAMES = [
  "list_my_capabilities",
  "present_data",
  "collect_form",
  "ask_user",
  "get_resource_schema",
  "get_dashboard",
  "get_report",
  "get_costing",
  "get_stock_summary",
  "get_stock_batches",
  "get_stock_ledger",
  "get_planning",
  "list_reports",
  "approve_order",
  "reject_order",
  "create_visit",
  "cancel_invoice",
  "generate_einvoice",
  "share_invoice_on_whatsapp",
  "reverse_production_run",
];

const TOOL_NAME_PATTERN = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;

function toolAliases(names: string[]) {
  const aliases = new Set<string>();
  for (const name of names) {
    const clean = String(name ?? "").trim();
    if (!clean) continue;
    aliases.add(clean.toLowerCase());
    aliases.add(clean.replace(/_/g, " ").toLowerCase());
    aliases.add(toolCallLabel(clean).toLowerCase());
  }
  return aliases;
}

/**
 * Defensively remove model planning / tool-call artifacts from a visible answer.
 * New turns keep reasoning in `meta.reasoning`, but older stored rows (or a model
 * that writes its thoughts into `content`) can still contain them.
 */
export function sanitizeAssistantContent(text: string, toolCalls: string[] = []): string {
  const raw = String(text ?? "").replace(/\r\n/g, "\n").trim();
  if (!raw) return "";

  const reasoningStart = /^(?:the user|user asks|user wants|i should|i can|i could|i have|i need to|i will|i'll|let me|let's|actually|wait|looking at|now i|first,|based on|since the|i could also|i don't need|i'll use|i'll call|using|calling|called|invoking|running|executing)\b/i;
  const aliases = toolAliases([...KNOWN_TOOL_NAMES, ...toolCalls]);

  const kept = raw.split("\n").filter((line) => {
    const value = line.trim();
    if (!value) return false;
    if (reasoningStart.test(value)) return false;
    if (/^[`*_>#\-\d.\s]*$/.test(value)) return false;
    if (/^```/.test(value)) return false;
    if (/^["'{\[]/.test(value) && /[}:]/.test(value)) return false;
    if (/^(?:component|items|columns|rows|steps|stats|suggestions|arguments)\s*:/i.test(value)) return false;

    const normalized = value.toLowerCase().replace(/[`*]/g, "").trim();
    if (aliases.has(normalized)) return false;

    // A line made only of tool names (e.g. `approve_order, reject_order`) is trace data.
    const parts = normalized.split(/[,;|]/).map((part) => part.trim()).filter(Boolean);
    if (parts.length > 0 && parts.every((part) => TOOL_NAME_PATTERN.test(part) || aliases.has(part))) {
      return false;
    }
    return true;
  });

  return kept.join("\n").trim();
}

/** Show tool-name metadata as readable action labels, leaving ordinary metadata untouched. */
export function formatMetaText(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value).trim();
  if (!text) return "";
  const parts = text.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length > 0 && parts.every((part) => TOOL_NAME_PATTERN.test(part))) {
    return parts
      .map((part) => toolCallLabel(part).replace(/^[a-z]/, (letter) => letter.toUpperCase()))
      .join(", ");
  }
  return text;
}

function asString(value: unknown, fallback = ""): string {
  if (value === null || value === undefined) return fallback;
  return typeof value === "string" ? value : String(value);
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => asString(item).trim())
    .filter((item) => item.length > 0)
    .slice(0, 8);
}

function tone(value: unknown): RenderTone {
  return value === "good" || value === "warn" || value === "bad" || value === "accent"
    ? value
    : "neutral";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function itemList(value: unknown): RenderItem[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 24).map((entry) => {
    const raw = asRecord(entry);
    return {
      title: asString(raw.title ?? raw.label ?? raw.name),
      subtitle: raw.subtitle ? asString(raw.subtitle) : undefined,
      description: raw.description ? asString(raw.description) : undefined,
      meta: raw.meta ? asString(raw.meta) : undefined,
      tone: tone(raw.tone),
    };
  }).filter((item) => item.title.length > 0);
}

function columns(value: unknown): RenderColumn[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 12).map((entry) => {
    const raw = asRecord(entry);
    return {
      key: asString(raw.key ?? raw.field),
      label: asString(raw.label ?? raw.key ?? raw.field),
      paisa: Boolean(raw.paisa),
      date: Boolean(raw.date),
    };
  }).filter((column) => column.key.length > 0);
}

function rows(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 24).map((entry) => asRecord(entry));
}

function steps(value: unknown): RenderStep[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 16).map((entry) => {
    const raw = asRecord(entry);
    const status = raw.status;
    const resolved: RenderStep["status"] =
      status === "done" || status === "active" || status === "todo" ? status : "todo";
    return {
      label: asString(raw.label ?? raw.title),
      description: raw.description ? asString(raw.description) : undefined,
      status: resolved,
    };
  }).filter((step) => step.label.length > 0);
}

function stats(value: unknown): RenderStat[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 12).map((entry) => {
    const raw = asRecord(entry);
    return {
      label: asString(raw.label),
      value: asString(raw.value ?? raw.number),
      note: raw.note ? asString(raw.note) : undefined,
      tone: tone(raw.tone),
    };
  }).filter((stat) => stat.label.length > 0 && stat.value.length > 0);
}

/** Convert an untrusted `present_data` payload into a safe, bounded render block. */
export function normalizeRenderBlock(args: unknown): RenderBlock | null {
  const raw = asRecord(args);
  const requested = asString(raw.component ?? raw.type, "text");
  const component: RenderComponent = RENDER_COMPONENTS.includes(requested as RenderComponent)
    ? (requested as RenderComponent)
    : "text";

  return {
    component,
    title: raw.title ? asString(raw.title).slice(0, 160) : undefined,
    subtitle: raw.subtitle ? asString(raw.subtitle).slice(0, 240) : undefined,
    columns: columns(raw.columns),
    rows: rows(raw.rows),
    items: itemList(raw.items ?? raw.cards ?? raw.entries),
    steps: steps(raw.steps ?? raw.nodes),
    stats: stats(raw.stats ?? raw.metrics),
    suggestions: stringArray(raw.suggestions ?? raw.followUps ?? raw.followups),
  };
}

/** Humanise a tool name for the collapsible reasoning trace (no args/results). */
export function toolCallLabel(name: string) {
  return name.replace(/^chat_/, "").replaceAll("_", " ");
}

/** Format an integer-paisa value for display without depending on app services. */
export function formatPaisa(value: unknown) {
  const number = Number(value);
  if (!Number.isFinite(number)) return asString(value, "—");
  return `₹${(number / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
