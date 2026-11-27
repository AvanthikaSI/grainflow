import { describe, expect, it } from "vitest";
import { buildSystemPrompt } from "@/src/lib/llm";
import { getChatTools } from "@/src/lib/chat-tools";
import {
  formReviewFields,
  formValuesToArgs,
  formatFormValue,
  initialFormValues,
  normalizeFormSchema,
  validateFormValues,
  type FormSchema,
} from "@/src/lib/chat-form";

const orderFormArgs = {
  title: "Create an order",
  description: "Tell me what needs to be ordered.",
  intent: "I will prepare an order for your review before creating it.",
  submitLabel: "Review order",
  toolName: "chat_create_orders",
  fields: [
    {
      key: "customer",
      label: "Customer",
      type: "select",
      required: true,
      options: ["Acme Foods", "Blue Mills"],
      argKey: "customerId",
      help: "Choose an active customer",
    },
    {
      key: "product",
      label: "Product",
      type: "select",
      required: true,
      options: ["Atta 5kg", "Rice 10kg"],
      argKey: "lines.0.productId",
    },
    { key: "qty", label: "Quantity", type: "integer", required: true, min: 1, argKey: "lines.0.qty" },
    { key: "rate", label: "Rate", type: "paisa", required: true, help: "Enter rupees per unit" },
    { key: "notes", label: "Notes", type: "textarea", required: false },
    { key: "expedited", label: "Expedite delivery", type: "boolean", required: false },
  ],
  suggestions: ["Show my recent orders", "What can I do next?"],
};

function makeForm(): FormSchema {
  const form = normalizeFormSchema(orderFormArgs, "call-1");
  if (!form) throw new Error("test fixture did not normalize");
  return form;
}

describe("form schema normalization", () => {
  it("keeps field metadata and marks paisa fields", () => {
    const form = makeForm();
    expect(form.title).toBe("Create an order");
    expect(form.toolName).toBe("chat_create_orders");
    expect(form.fields).toHaveLength(6);
    expect(form.fields[0]).toMatchObject({ key: "customer", argKey: "customerId", type: "select", required: true });
    expect(form.fields[3]).toMatchObject({ type: "paisa", paisa: true });
    expect(form.suggestions).toEqual(["Show my recent orders", "What can I do next?"]);
  });

  it("drops unsafe field keys and rejects schemas without fields", () => {
    const form = normalizeFormSchema({
      title: "Bad",
      fields: [
        { key: "ok_field", label: "Fine", type: "text" },
        { key: "$where", label: "Injection", type: "text" },
        { key: "bad key", label: "Space", type: "text" },
      ],
    }, "call-2");
    expect(form?.fields.map((field) => field.key)).toEqual(["ok_field"]);
    expect(normalizeFormSchema({ title: "Empty", fields: [] }, "call-3")).toBeNull();
    expect(normalizeFormSchema(null, "call-4")).toBeNull();
  });

  it("coerces unknown field types and bounds untrusted values", () => {
    const form = normalizeFormSchema({
      title: "Bounded",
      fields: Array.from({ length: 30 }, (_, index) => ({
        key: `field_${index}`,
        label: "x".repeat(500),
        type: "chart",
        options: Array.from({ length: 80 }, (_, option) => `o${option}`),
      })),
    }, "call-5");
    expect(form?.fields).toHaveLength(12);
    expect(form?.fields[0].type).toBe("text");
    expect(form?.fields[0].label.length).toBe(120);
    expect(form?.fields[0].options).toBeUndefined();
  });
});

describe("form validation", () => {
  const form = makeForm();

  it("accepts a complete valid submission", () => {
    const result = validateFormValues(form, {
      customer: "Acme Foods",
      product: "Atta 5kg",
      qty: "12",
      rate: "1250.50",
      notes: "Deliver before noon",
      expedited: true,
    });
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual({});
    expect(result.values).toMatchObject({ qty: 12, rate: 1250.5, expedited: true });
  });

  it("reports every missing required field", () => {
    const result = validateFormValues(form, { customer: "", qty: "" });
    expect(result.valid).toBe(false);
    expect(result.errors.customer).toContain("required");
    expect(result.errors.product).toContain("required");
    expect(result.errors.qty).toContain("required");
    expect(result.errors.rate).toContain("required");
  });

  it("enforces select options, integer rules, paisa decimals and minimums", () => {
    const result = validateFormValues(form, {
      customer: "Unknown Corp",
      product: "Rice 10kg",
      qty: "1.5",
      rate: "12.345",
    });
    expect(result.errors.customer).toContain("valid option");
    expect(result.errors.qty).toContain("whole number");
    expect(result.errors.rate).toContain("two decimal places");
  });

  it("rejects a non-positive paisa value and an out-of-range quantity", () => {
    const result = validateFormValues(form, {
      customer: "Acme Foods",
      product: "Atta 5kg",
      qty: "0",
      rate: "0",
    });
    expect(result.errors.qty).toContain("at least 1");
    expect(result.errors.rate).toContain("greater than zero");
  });

  it("validates dates, patterns and multiselect values", () => {
    const extra = normalizeFormSchema({
      title: "Details",
      fields: [
        { key: "date", label: "Date", type: "date", required: true },
        { key: "gstin", label: "GSTIN", type: "text", pattern: "^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]$", patternHelp: "Enter a valid GSTIN" },
        { key: "tags", label: "Tags", type: "multiselect", required: true, options: ["urgent", "gift"] },
      ],
    }, "call-6")!;
    const bad = validateFormValues(extra, { date: "yesterday", gstin: "nope", tags: ["urgent", "unknown"] });
    expect(bad.errors.date).toContain("valid date");
    expect(bad.errors.gstin).toBe("Enter a valid GSTIN");
    expect(bad.errors.tags).toContain("listed options");

    const good = validateFormValues(extra, { date: "2026-11-26", gstin: "27AAPFU0939Z", tags: ["urgent"] });
    expect(good.valid).toBe(true);
    expect(good.values.tags).toEqual(["urgent"]);
  });
});

describe("form argument mapping and review", () => {
  it("maps values to tool arguments, converting rupees to paisa", () => {
    const form = makeForm();
    const validated = validateFormValues(form, {
      customer: "Acme Foods",
      product: "Atta 5kg",
      qty: "12",
      rate: "1250.50",
    });
    expect(validated.valid).toBe(true);
    const args = formValuesToArgs(form, validated.values);
    expect(args).toEqual({
      customerId: "Acme Foods",
      lines: [{ productId: "Atta 5kg", qty: 12 }],
      rate: 125050,
      expedited: false,
    });
  });

  it("formats review values with rupees and human-readable booleans", () => {
    const form = makeForm();
    expect(formatFormValue(form.fields[3], 1250.5)).toBe("₹1,250.50");
    expect(formatFormValue(form.fields[5], true)).toBe("Yes");
    expect(formatFormValue(form.fields[4], "")).toBe("—");
    const review = formReviewFields(form, { customer: "Acme Foods", rate: 1250.5, expedited: true });
    expect(review[0]).toEqual({ key: "customer", label: "Customer", value: "Acme Foods" });
    expect(review[3].value).toBe("₹1,250.50");
  });

  it("pre-fills an edit form from previous values and model defaults", () => {
    const form = makeForm();
    expect(initialFormValues(form, { customer: "Blue Mills" })).toMatchObject({
      customer: "Blue Mills",
      qty: "",
      expedited: false,
    });
    expect(initialFormValues(form)).toMatchObject({ customer: "", expedited: false });
  });
});

describe("collect_form tool and prompt", () => {
  const roles = ["salesman", "admin", "production", "accountant", "owner"] as const;

  it("is available to every role and normalizes the schema", async () => {
    for (const role of roles) {
      const tool = getChatTools(role).find((item) => item.name === "collect_form");
      expect(tool, `collect_form for ${role}`).toBeDefined();
      expect(tool!.kind).toBe("meta");
    }
    const tool = getChatTools("admin").find((item) => item.name === "collect_form")!;
    const result = await tool.execute(orderFormArgs, { userId: "507f1f77bcf86cd799439011", role: "admin" });
    expect(result).toMatchObject({ ok: true, title: "Create an order", fields: 6 });
  });

  it("instructs the model to collect forms and show a review before writing", () => {
    const prompt = buildSystemPrompt("admin", ["collect_form", "present_data"]);
    expect(prompt).toContain("collect_form");
    expect(prompt).toContain("review card");
    expect(prompt).toContain("toolName");
    expect(prompt).toContain("ask_user");
  });
});
