/**
 * Shared contract for guided, multi-field assistant forms.
 *
 * The model describes a form with `collect_form`; the API validates submitted
 * values with these helpers, maps them onto the target tool's arguments, and the
 * chat UI renders the same schema. Keeping this module free of server/browser
 * imports lets both sides use identical rules.
 */

export const FORM_FIELD_TYPES = [
  "text",
  "textarea",
  "number",
  "integer",
  "paisa",
  "date",
  "select",
  "multiselect",
  "boolean",
] as const;

export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

export type FormField = {
  key: string;
  label: string;
  type: FormFieldType;
  required: boolean;
  placeholder?: string;
  help?: string;
  options?: string[];
  min?: number;
  max?: number;
  /** Regex source; checked on both client and server. */
  pattern?: string;
  patternHelp?: string;
  /** Tool argument key. Defaults to `key`. */
  argKey?: string;
  /** Render/enter as rupees, store as integer paisa. Valid for `paisa` fields. */
  paisa?: boolean;
  defaultValue?: string | number | boolean | string[];
};

export type FormSchema = {
  id: string;
  title: string;
  description?: string;
  intent?: string;
  submitLabel?: string;
  /** Write tool the answers are intended for, e.g. `create_orders`. */
  toolName?: string;
  fields: FormField[];
  suggestions?: string[];
};

export type FormValues = Record<string, unknown>;

/** Everything the review card needs to show before a write is confirmed. */
export type FormReview = {
  form: FormSchema;
  values: FormValues;
  fields: Array<{ key: string; label: string; value: string }>;
};

function asString(value: unknown, fallback = ""): string {
  if (value === null || value === undefined) return fallback;
  return typeof value === "string" ? value : String(value);
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => asString(item).trim())
    .filter((item) => item.length > 0)
    .slice(0, 40);
}

function optionalNumber(value: unknown): number | undefined {
  if (value === "" || value === null || value === undefined) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

/** Convert untrusted model output into a safe, bounded form schema. */
export function normalizeFormSchema(args: unknown, id: string): FormSchema | null {
  if (!args || typeof args !== "object" || Array.isArray(args)) return null;
  const raw = args as Record<string, unknown>;

  const fields: FormField[] = (Array.isArray(raw.fields) ? raw.fields : []).slice(0, 12).flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const field = entry as Record<string, unknown>;
    const key = asString(field.key ?? field.name).trim();
    if (!key || !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key)) return [];
    const requested = asString(field.type, "text");
    const type: FormFieldType = FORM_FIELD_TYPES.includes(requested as FormFieldType)
      ? (requested as FormFieldType)
      : "text";
    const argKey = asString(field.argKey).trim();
    return [{
      key,
      label: asString(field.label, key).trim().slice(0, 120),
      type,
      required: Boolean(field.required),
      placeholder: field.placeholder ? asString(field.placeholder).slice(0, 180) : undefined,
      help: field.help ? asString(field.help).slice(0, 240) : undefined,
      options: type === "select" || type === "multiselect" ? stringList(field.options) : undefined,
      min: optionalNumber(field.min),
      max: optionalNumber(field.max),
      pattern: field.pattern ? asString(field.pattern).slice(0, 200) : undefined,
      patternHelp: field.patternHelp ? asString(field.patternHelp).slice(0, 180) : undefined,
      argKey: argKey && argKey !== key ? argKey : undefined,
      paisa: type === "paisa",
      defaultValue: field.defaultValue === undefined || field.defaultValue === null
        ? undefined
        : typeof field.defaultValue === "object"
          ? undefined
          : (field.defaultValue as string | number | boolean),
    }];
  });

  if (fields.length === 0) return null;
  const title = asString(raw.title, "Please provide the details").trim().slice(0, 160);

  return {
    id,
    title,
    description: raw.description ? asString(raw.description).slice(0, 400) : undefined,
    intent: raw.intent ? asString(raw.intent).slice(0, 240) : undefined,
    submitLabel: raw.submitLabel ? asString(raw.submitLabel).slice(0, 60) : "Continue",
    toolName: raw.toolName ? asString(raw.toolName).trim().slice(0, 120) : undefined,
    fields,
    suggestions: stringList(raw.suggestions).slice(0, 4),
  };
}

function isBlank(value: unknown) {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/** Validate and coerce raw UI values using the form's rules. */
export function validateFormValues(form: FormSchema, values: FormValues) {
  const errors: Record<string, string> = {};
  const clean: FormValues = {};

  for (const field of form.fields) {
    const raw = values?.[field.key];
    const label = field.label;

    if (field.type === "boolean") {
      clean[field.key] = Boolean(raw);
      continue;
    }

    if (isBlank(raw)) {
      if (field.required) errors[field.key] = `${label} is required`;
      clean[field.key] = field.type === "multiselect" ? [] : "";
      continue;
    }

    if (field.type === "multiselect") {
      const selected = Array.isArray(raw) ? stringList(raw) : [asString(raw)];
      if (field.options?.length && selected.some((item) => !field.options!.includes(item))) {
        errors[field.key] = `Choose only the listed options for ${label.toLowerCase()}`;
      }
      if (field.required && selected.length === 0) errors[field.key] = `${label} is required`;
      clean[field.key] = selected;
      continue;
    }

    if (field.type === "select") {
      const value = asString(raw).trim();
      if (field.options?.length && !field.options.includes(value)) {
        errors[field.key] = `Choose a valid option for ${label.toLowerCase()}`;
      }
      clean[field.key] = value;
      continue;
    }

    if (field.type === "date") {
      const value = asString(raw).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(new Date(value).getTime())) {
        errors[field.key] = `Enter a valid date for ${label.toLowerCase()}`;
      }
      clean[field.key] = value;
      continue;
    }

    if (field.type === "number" || field.type === "integer" || field.type === "paisa") {
      const number = Number(raw);
      if (!Number.isFinite(number)) {
        errors[field.key] = `${label} must be a number`;
      } else if (field.type === "integer" && !Number.isInteger(number)) {
        errors[field.key] = `${label} must be a whole number`;
      } else if (field.type === "paisa" && Math.abs(number * 100 - Math.round(number * 100)) > 1e-6) {
        errors[field.key] = `${label} can have at most two decimal places`;
      } else if (field.min !== undefined && number < field.min) {
        errors[field.key] = `${label} must be at least ${field.min}`;
      } else if (field.max !== undefined && number > field.max) {
        errors[field.key] = `${label} must be at most ${field.max}`;
      } else if (field.type === "paisa" && number <= 0) {
        errors[field.key] = `${label} must be greater than zero`;
      }
      clean[field.key] = number;
      continue;
    }

    const value = asString(raw).trim();
    if (field.pattern) {
      try {
        if (!new RegExp(field.pattern).test(value)) {
          errors[field.key] = field.patternHelp ?? `${label} is not in the expected format`;
        }
      } catch {
        // An invalid model-supplied pattern must never block the user.
      }
    }
    clean[field.key] = value;
  }

  return { valid: Object.keys(errors).length === 0, errors, values: clean };
}

/** Set a possibly dotted path (`lines.0.productId`) on a plain object. */
function setPath(target: FormValues, path: string, value: unknown) {
  const parts = path.split(".").filter(Boolean);
  if (parts.length === 0) return;
  let cursor = target as Record<string, unknown>;
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index];
    const next = parts[index + 1];
    if (!cursor[part] || typeof cursor[part] !== "object") {
      cursor[part] = /^\d+$/.test(next) ? [] : {};
    }
    cursor = cursor[part] as Record<string, unknown>;
  }
  cursor[parts[parts.length - 1]] = value;
}

/** Map validated form values onto a tool's argument object. */
export function formValuesToArgs(form: FormSchema, values: FormValues): FormValues {
  const args: FormValues = {};
  for (const field of form.fields) {
    const value = values[field.key];
    if (value === undefined || value === "") continue;
    const argKey = field.argKey ?? field.key;
    if (field.type === "paisa") {
      setPath(args, argKey, Math.round(Number(value) * 100));
    } else if (field.type === "number" || field.type === "integer") {
      setPath(args, argKey, Number(value));
    } else if (field.type === "multiselect") {
      setPath(args, argKey, Array.isArray(value) ? stringList(value) : []);
    } else {
      setPath(args, argKey, value);
    }
  }
  return args;
}

/** Format a value for the review card and for the agent's context message. */
export function formatFormValue(field: FormField, value: unknown): string {
  if (field.type === "boolean") return value ? "Yes" : "No";
  if (isBlank(value)) return "—";
  if (field.type === "paisa") {
    const amount = Number(value);
    if (Number.isFinite(amount)) return `₹${amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (Array.isArray(value)) return stringList(value).join(", ") || "—";
  return asString(value);
}

export function formReviewFields(form: FormSchema, values: FormValues) {
  return form.fields.map((field) => ({
    key: field.key,
    label: field.label,
    value: formatFormValue(field, values[field.key]),
  }));
}

/** Initial UI values, using model defaults where present. */
export function initialFormValues(form: FormSchema, previous?: FormValues): FormValues {
  const values: FormValues = {};
  for (const field of form.fields) {
    values[field.key] = previous?.[field.key] ?? field.defaultValue ?? (field.type === "boolean" ? false : field.type === "multiselect" ? [] : "");
  }
  return values;
}
