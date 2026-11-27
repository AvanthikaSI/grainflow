import { Types } from "mongoose";
import * as z from "zod";
import { connectDB } from "@/src/lib/db";
import { canAccess, type Role } from "@/src/lib/rbac";
import { modelMap } from "@/src/models";
import { schemas, patchSchemas, approveOrderSchema } from "@/src/lib/validation";
import { withActor } from "@/src/lib/audit";
import { hashPassword } from "@/src/lib/password";
import { getSettings, upsertSettings } from "@/src/lib/settings";
import { roleNavigation } from "@/src/lib/navigation";
import { resourceConfigs } from "@/src/lib/resource-config";
import { reportDefinitions, reportKeys, type ReportKey } from "@/src/lib/reports";
import { buildTallyExport } from "@/src/lib/tally";
import { getDashboardSnapshot, getOwnerDashboardSnapshot } from "@/src/services/dashboard.service";
import {
  getProductionPlan,
  createProductionRun,
  getProductionRunDetail,
  reverseProductionRun,
} from "@/src/services/production.service";
import { createPurchase } from "@/src/services/purchase.service";
import {
  createOrder,
  approveOrder,
  rejectOrder,
  getOrderDetail,
  dispatchInvoice,
  recordPayment,
  cancelInvoice,
  getInvoiceDetail,
} from "@/src/services/sales.service";
import { createOverhead, getCostingReport, updateOverhead } from "@/src/services/costing.service";
import { createVisit } from "@/src/services/visit.service";
import { getReportPayload } from "@/src/services/reports.service";
import { getPlanningSnapshot } from "@/src/services/planning.service";
import {
  getStockSummary,
  getLedger,
  rebuildStockBalances,
  verifyStockReconciliation,
  getBatchStock,
  getInventoryValuationPaisa,
} from "@/src/lib/ledger";
import { generateEInvoice } from "@/src/services/einvoice.service";
import { ChatSession, ChatMessage, User } from "@/src/models";
import { normalizeRenderBlock, RENDER_COMPONENTS } from "@/src/lib/chat-render";
import { normalizeFormSchema, type FormSchema, type FormReview } from "@/src/lib/chat-form";

export type { FormReview } from "@/src/lib/chat-form";

export type ToolContext = { userId: string; role: Role };

export type ChatTool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  permission: string;
  /** `write` tools are intercepted by the assistant and require an explicit user confirmation. */
  kind: "read" | "write" | "meta";
  execute: (args: any, ctx: ToolContext) => Promise<unknown>;
};

export type ChatQuestionOption = { value: string; label: string; description?: string };

export type ChatQuestion = {
  id: string;
  type: "text" | "single_choice" | "multi_choice" | "confirm";
  prompt: string;
  options?: ChatQuestionOption[];
  allowOther?: boolean;
  placeholder?: string;
};

export type PendingAction = {
  id: string;
  toolName: string;
  toolCallId: string;
  args: Record<string, unknown>;
  summary: string;
  review?: FormReview;
};

export type PendingInteraction =
  | { kind: "question"; question: ChatQuestion }
  | { kind: "form"; toolCallId: string; form: FormSchema }
  | { kind: "actions"; actions: PendingAction[] };

const RESOURCES = [
  "users",
  "products",
  "customers",
  "suppliers",
  "inventory-items",
  "bom",
  "price-list",
  "purchases",
  "production-runs",
  "orders",
  "invoices",
  "dispatches",
  "payments",
  "overheads",
  "visits",
  "audit-logs",
  "credit-notes",
  "reversal-entries",
] as const;

type Resource = (typeof RESOURCES)[number];

const SOFT_DELETABLE = new Set<Resource>(["users", "customers", "suppliers", "inventory-items", "products", "bom"]);

const SEARCHABLE: Partial<Record<Resource, string[]>> = {
  users: ["name", "email", "username", "role", "territory"],
  products: ["name", "sku", "hsnCode"],
  customers: ["name", "gstin", "state", "phone"],
  suppliers: ["name", "gstin", "state", "contact"],
  "inventory-items": ["name", "category", "baseUnit"],
  bom: ["version"],
  purchases: ["invoiceRefNumber", "status"],
  "production-runs": ["status"],
  orders: ["status"],
  invoices: ["invoiceNumber", "status"],
  dispatches: ["status"],
  payments: ["method", "reference"],
  overheads: ["type", "period"],
  visits: ["notes"],
  "audit-logs": ["collectionName", "documentId", "action"],
};

const POPULATE: Partial<Record<Resource, string[]>> = {
  customers: ["priceListId"],
  bom: ["productId", "lines.itemId"],
  "price-list": ["customerId", "productId"],
  purchases: ["supplierId", "lines.itemId"],
  "production-runs": ["productId", "issuedLines.itemId"],
  orders: ["customerId", "salesmanId", "lines.productId"],
  invoices: ["customerId", "orderId", "lines.productId"],
  dispatches: ["invoiceId", "lines.productId"],
  payments: ["invoiceId", "customerId"],
  overheads: ["productionRunId"],
  visits: ["salesmanId", "customerId"],
};

function toolName(resource: string, action: string) {
  return `${action}_${resource.replace(/-/g, "_")}`;
}

/** Compare populated Mongoose refs by id, not by their stringified object. */
function refId(value: unknown): string {
  if (!value) return "";
  if (typeof value === "object") {
    const withId = value as { _id?: unknown };
    return withId._id ? String(withId._id) : "";
  }
  return String(value);
}

function asObjectId(value: unknown, label: string) {
  if (typeof value !== "string" || !Types.ObjectId.isValid(value)) {
    throw new Error(`${label} must be a valid MongoDB id`);
  }
  return new Types.ObjectId(value);
}

function idOrUndefined(value: unknown) {
  return typeof value === "string" && Types.ObjectId.isValid(value) ? new Types.ObjectId(value) : undefined;
}

function dateOrUndefined(value: unknown) {
  if (!value) return undefined;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid date: ${value}`);
  return date;
}

function requirePermission(ctx: ToolContext, permission: string) {
  if (!canAccess(ctx.role, permission)) {
    throw new Error(`Permission denied: the ${ctx.role} role is not allowed to perform this action`);
  }
}

function fieldGuide(resource: Resource) {
  const config = resourceConfigs[resource];
  if (!config) return undefined;
  return {
    resource,
    title: config.title,
    description: config.description,
    readOnly: Boolean(config.readOnly),
    fields: config.fields.map((field) => ({
      key: field.key,
      label: field.label,
      type: field.type,
      required: Boolean(field.required),
      options: field.options,
      optionsResource: field.optionsResource,
      nullable: field.nullable,
      paisa: field.paisa,
      helper: field.helper,
      lineMode: field.lineMode,
    })),
  };
}

async function scopeForSalesman(resource: Resource, filter: Record<string, unknown>, ctx: ToolContext) {
  if (ctx.role !== "salesman" || !Types.ObjectId.isValid(ctx.userId)) return;
  const salesmanId = new Types.ObjectId(ctx.userId);
  if (resource === "orders" || resource === "visits") filter.salesmanId = salesmanId;
  if (resource === "invoices") {
    const orderIds = await modelMap.orders.find({ salesmanId }).distinct("_id");
    filter.orderId = { $in: orderIds };
  }
  if (resource === "dispatches") {
    const orderIds = await modelMap.orders.find({ salesmanId }).distinct("_id");
    const invoiceIds = await modelMap.invoices.find({ orderId: { $in: orderIds } }).distinct("_id");
    filter.invoiceId = { $in: invoiceIds };
  }
  if (resource === "customers") {
    const user = await User.findById(ctx.userId).select("assignedCustomers").lean() as { assignedCustomers?: Types.ObjectId[] } | null;
    const assigned = user?.assignedCustomers ?? [];
    if (assigned.length) filter._id = { $in: assigned };
  }
  if (resource === "price-list") {
    const user = await User.findById(ctx.userId).select("assignedCustomers").lean() as { assignedCustomers?: Types.ObjectId[] } | null;
    const assigned = user?.assignedCustomers ?? [];
    if (assigned.length) {
      const assignedOr = [{ customerId: null }, { customerId: { $exists: false } }, { customerId: { $in: assigned } }];
      // Combine with a caller's search clause instead of replacing it.
      if (filter.$or) {
        filter.$and = [...(Array.isArray(filter.$and) ? filter.$and : []), { $or: filter.$or }, { $or: assignedOr }];
        delete filter.$or;
      } else {
        filter.$or = assignedOr;
      }
    }
  }
}

async function listResource(resource: Resource, args: any, ctx: ToolContext) {
  await connectDB();
  requirePermission(ctx, `${resource}.read`);
  const Model = modelMap[resource] as any;
  if (!Model) throw new Error(`Unknown resource: ${resource}`);

  const limit = Math.min(Math.max(Number(args?.limit ?? 20), 1), 100);
  const page = Math.max(Number(args?.page ?? 1), 1);
  const filter: Record<string, any> = {};

  // Caller filters are applied first; role scoping must be applied last so a
  // crafted `salesmanId` / `orderId` / `invoiceId` / `q` cannot replace it.
  if (args?.status) filter.status = args.status;
  const activatable = new Set<Resource>([
    "users",
    "customers",
    "suppliers",
    "inventory-items",
    "products",
    "bom",
    "price-list",
  ]);
  if (activatable.has(resource)) {
    if (args?.active === true) filter.isActive = true;
    if (args?.active === false) filter.isActive = false;
  }
  if (args?.sourceType) filter.sourceType = args.sourceType;
  if (args?.itemKind) filter.itemKind = args.itemKind;
  if (args?.direction) filter.direction = args.direction;
  if (args?.flagged === true && resource === "production-runs") {
    filter["varianceFlags.0"] = { $exists: true };
    filter.status = "posted";
  }
  for (const key of ["customerId", "supplierId", "productId", "itemId", "invoiceId", "orderId", "salesmanId", "productionRunId", "batchId"]) {
    const value = args?.[key];
    if (value) filter[key] = asObjectId(value, key);
  }
  const from = dateOrUndefined(args?.from);
  const to = dateOrUndefined(args?.to);
  if (from || to) {
    filter.createdAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
  }

  if (args?.q && typeof args.q === "string") {
    const escaped = args.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(escaped, "i");
    const fields = SEARCHABLE[resource] ?? ["name"];
    filter.$or = fields.map((field) => ({ [field]: pattern }));
  }

  await scopeForSalesman(resource, filter, ctx);

  const sort = { createdAt: -1 } as const;

  let query = Model.find(filter).sort(sort).skip((page - 1) * limit).limit(limit);
  if (resource === "users") query = query.select("-passwordHash");
  for (const path of POPULATE[resource] ?? []) query = query.populate(path, "name invoiceNumber email sku packSize");

  const [rows, total] = await Promise.all([query.lean(), Model.countDocuments(filter)]);
  return {
    resource,
    data: rows,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  };
}

async function getResource(resource: Resource, args: any, ctx: ToolContext) {
  await connectDB();
  requirePermission(ctx, `${resource}.read`);
  const Model = modelMap[resource] as any;
  if (!Model) throw new Error(`Unknown resource: ${resource}`);
  const id = asObjectId(args?.id, "id");
  let query = Model.findById(id);
  if (resource === "users") query = query.select("-passwordHash");
  for (const path of POPULATE[resource] ?? []) query = query.populate(path, "name invoiceNumber email sku packSize");
  const doc = await query.lean();
  if (!doc) throw new Error(`${resource} record not found`);

  if (ctx.role === "salesman") {
    if ((resource === "orders" || resource === "visits") && refId((doc as any).salesmanId) !== ctx.userId) {
      throw new Error("Permission denied: you can only view your own records");
    }
    if (resource === "invoices") {
      const orderId = refId((doc as any).orderId);
      const order = orderId ? await modelMap.orders.findById(orderId).select("salesmanId").lean() as { salesmanId?: unknown } | null : null;
      if (!order || refId(order.salesmanId) !== ctx.userId) throw new Error("Permission denied: you can only view your own invoices");
    }
    if (resource === "dispatches") {
      const invoiceId = refId((doc as any).invoiceId);
      const invoice = invoiceId
        ? await modelMap.invoices.findById(invoiceId).select("orderId").lean() as { orderId?: unknown } | null
        : null;
      const orderId = refId(invoice?.orderId);
      const order = orderId
        ? await modelMap.orders.findById(orderId).select("salesmanId").lean() as { salesmanId?: unknown } | null
        : null;
      if (!order || refId(order.salesmanId) !== ctx.userId) {
        throw new Error("Permission denied: you can only view your own dispatches");
      }
    }
    if (resource === "customers" || resource === "price-list") {
      const user = await modelMap.users.findById(ctx.userId).select("assignedCustomers").lean() as { assignedCustomers?: unknown[] } | null;
      const assigned = (user?.assignedCustomers ?? []).map(String);
      const customerId = resource === "customers"
        ? String((doc as any)._id)
        : (doc as any).customerId
          ? String((doc as any).customerId?._id ?? (doc as any).customerId)
          : "";
      if (assigned.length && customerId && !assigned.includes(customerId)) {
        throw new Error("Permission denied: this customer is not assigned to you");
      }
    }
  }
  return { resource, data: doc };
}

async function createResource(resource: Resource, args: any, ctx: ToolContext) {
  await connectDB();
  requirePermission(ctx, `${resource}.create`);
  const schema = (schemas as Record<string, z.ZodTypeAny | undefined>)[resource];
  if (!schema) throw new Error(`Creating ${resource} is not enabled through the assistant`);
  const raw = args?.data ?? args ?? {};
  let body: any = raw;
  // Orders require salesmanId in their schema; visits strip it, so set it after parsing.
  if (resource === "orders") body = { ...body, salesmanId: ctx.userId };
  body = schema.parse(body);
  if (resource === "visits") body = { ...body, salesmanId: ctx.userId };
  if (body && typeof body === "object" && "createdBy" in body) body.createdBy = ctx.userId;

  return withActor(ctx.userId, async () => {
    switch (resource) {
      case "purchases":
        return createPurchase(body, ctx.userId);
      case "production-runs":
        return createProductionRun(body, ctx.userId);
      case "orders":
        return createOrder(body, ctx.userId, ctx.role);
      case "visits":
        return createVisit(body, ctx.userId, ctx.role);
      case "dispatches":
        return dispatchInvoice(body, ctx.userId);
      case "payments":
        return recordPayment(body, ctx.userId);
      case "overheads":
        return createOverhead(body, ctx.userId);
      case "users": {
        const { password, ...profile } = body as { password: string };
        const created = await modelMap.users.create({ ...profile, passwordHash: await hashPassword(password) });
        const view = created.toObject() as Record<string, unknown>;
        delete view.passwordHash;
        return view;
      }
      default:
        return (modelMap[resource] as any).create(body);
    }
  });
}

async function updateResource(resource: Resource, args: any, ctx: ToolContext) {
  await connectDB();
  requirePermission(ctx, `${resource}.update`);
  const schema = (patchSchemas as Record<string, z.ZodTypeAny | undefined>)[resource];
  if (!schema) throw new Error(`Updating ${resource} is not enabled through the assistant`);
  const id = asObjectId(args?.id, "id");
  let data = schema.parse(args?.data ?? {}) as Record<string, unknown>;
  if (resource === "users" && typeof data.password === "string") {
    const { password, ...profile } = data;
    data = { ...profile, passwordHash: await hashPassword(password) };
  }
  const updated = await withActor(ctx.userId, () =>
    resource === "overheads"
      ? updateOverhead(String(id), data as never, ctx.userId)
      : (modelMap[resource] as any).findByIdAndUpdate(
        id,
        { $set: data },
        { new: true, runValidators: true },
      ).lean(),
  );
  if (!updated) throw new Error(`${resource} record not found`);
  if (resource === "users") delete (updated as Record<string, unknown>).passwordHash;
  return updated;
}

async function deleteResource(resource: Resource, args: any, ctx: ToolContext) {
  await connectDB();
  requirePermission(ctx, `${resource}.delete`);
  if (!SOFT_DELETABLE.has(resource)) {
    throw new Error(`${resource} cannot be deleted; cancel it instead`);
  }
  const id = asObjectId(args?.id, "id");
  const Model = modelMap[resource] as any;
  const doc = await Model.findById(id);
  if (!doc) throw new Error(`${resource} record not found`);
  if (typeof doc.isActive === "boolean") {
    doc.isActive = false;
    await withActor(ctx.userId, () => doc.save());
    return { ok: true, resource, id: String(id), softDeleted: true };
  }
  await withActor(ctx.userId, () => Model.findByIdAndDelete(id));
  return { ok: true, resource, id: String(id), deleted: true };
}

function describeAction(name: string, args: Record<string, unknown>) {
  const id = typeof args.id === "string" ? args.id : undefined;
  switch (name) {
    case "update_settings":
      return `Update factory settings${args.key ? `: ${args.key}` : ""}`;
    case "approve_order":
      return `Approve order ${id ?? ""} and generate a GST invoice`;
    case "reject_order":
      return `Reject order ${id ?? ""}`;
    case "cancel_invoice":
      return `Cancel invoice ${id ?? ""} and post a credit note / reversal`;
    case "generate_einvoice":
      return `Generate the mock e-invoice and e-way bill for invoice ${id ?? ""}`;
    case "reverse_production_run":
      return `Reverse production run ${id ?? ""}`;
    case "reconcile_stock":
      return "Rebuild the stock balance read model from the ledger";
    case "rename_chat_session":
      return `Rename chat session${id ? ` ${id}` : ""}`;
    case "delete_chat_session":
      return `Delete chat session${id ? ` ${id}` : ""}`;
    case "create_record":
      return `Create a new ${String(args.resource ?? "record").replaceAll("-", " ")} record`;
    case "update_record":
      return `Update ${String(args.resource ?? "record").replaceAll("-", " ")}${id ? ` ${id}` : ""}`;
    case "delete_record":
      return `Disable/delete ${String(args.resource ?? "record").replaceAll("-", " ")}${id ? ` ${id}` : ""}`;
    default:
      if (name.startsWith("create_")) return `Create a new ${name.replace("create_", "").replaceAll("_", " ")} record`;
      if (name.startsWith("update_")) return `Update ${name.replace("update_", "").replaceAll("_", " ")} ${id ?? ""}`;
      if (name.startsWith("delete_")) return `Disable/delete ${name.replace("delete_", "").replaceAll("_", " ")} ${id ?? ""}`;
      return name.replaceAll("_", " ");
  }
}

function tool(
  name: string,
  description: string,
  permission: string,
  kind: ChatTool["kind"],
  parameters: Record<string, unknown>,
  execute: ChatTool["execute"],
): ChatTool {
  return {
    name,
    description,
    permission,
    kind,
    parameters,
    // Defence in depth: even if a caller bypasses the role-filtered tool list,
    // execution re-checks the permission attached to the definition.
    execute: async (args, ctx) => {
      requirePermission(ctx, permission);
      return execute(args, ctx);
    },
  };
}

const emptyParams = { type: "object", properties: {}, additionalProperties: false };

export function getChatTools(role: Role): ChatTool[] {
  const tools: ChatTool[] = [];
  const add = (candidate: ChatTool) => {
    if (canAccess(role, candidate.permission)) tools.push(candidate);
  };

  // ---------------------------------------------------------------------------
  // Meta / conversation tools (available to every signed-in role)
  // ---------------------------------------------------------------------------
  add(tool(
    "ask_user",
    "Ask the user a structured clarifying question. Use text for free input, single_choice for radio buttons, multi_choice for checkboxes, and confirm for a yes/no decision. Use this whenever required information is missing or ambiguous.",
    "chat.read",
    "meta",
    {
      type: "object",
      properties: {
        question: { type: "string", description: "The question to show the user" },
        type: { type: "string", enum: ["text", "single_choice", "multi_choice", "confirm"], description: "Question style" },
        options: {
          type: "array",
          description: "Options for single_choice / multi_choice / confirm",
          items: {
            type: "object",
            properties: {
              value: { type: "string" },
              label: { type: "string" },
              description: { type: "string" },
            },
            required: ["value", "label"],
            additionalProperties: false,
          },
        },
        allowOther: { type: "boolean", description: "Allow a free-text answer in addition to the options" },
        placeholder: { type: "string" },
      },
      required: ["question", "type"],
      additionalProperties: false,
    },
    async (args) => ({
      __askUser: true,
      question: args.question,
      type: args.type ?? "text",
      options: args.options ?? (args.type === "confirm" ? [
        { value: "yes", label: "Yes, proceed" },
        { value: "no", label: "No, cancel" },
      ] : undefined),
      allowOther: Boolean(args.allowOther),
      placeholder: args.placeholder,
    }),
  ));

  add(tool(
    "present_data",
    "Render the answer as an in-app component instead of plain text. Choose: `table` for row/column data (supply columns + rows), `stats` for KPI tiles, `cards` for a small set of records, `list` for simple bullet records, `accordion` for expandable details, `carousel` for many visual items, `flow` for a sequence of steps, `timeline` for ordered events, `text` for a plain summary. Always pass 2-4 short `suggestions` for what the user can ask next.",
    "dashboard.read",
    "meta",
    {
      type: "object",
      properties: {
        component: { type: "string", enum: [...RENDER_COMPONENTS], description: "The component that best fits the answer" },
        title: { type: "string", description: "Short heading for the block" },
        subtitle: { type: "string", description: "One-line context below the heading" },
        columns: {
          type: "array",
          description: "Table columns: { key, label, paisa?, date? }",
          items: {
            type: "object",
            properties: {
              key: { type: "string" },
              label: { type: "string" },
              paisa: { type: "boolean" },
              date: { type: "boolean" },
            },
            required: ["key"],
            additionalProperties: false,
          },
        },
        rows: { type: "array", description: "Table rows as objects keyed by column.key", items: { type: "object", additionalProperties: true } },
        items: {
          type: "array",
          description: "Cards / list / carousel / accordion items: { title, subtitle?, description?, meta?, tone? }",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              subtitle: { type: "string" },
              description: { type: "string" },
              meta: { type: "string" },
              tone: { type: "string", enum: ["neutral", "good", "warn", "bad", "accent"] },
            },
            required: ["title"],
            additionalProperties: false,
          },
        },
        steps: {
          type: "array",
          description: "Flow / timeline steps: { label, description?, status? }",
          items: {
            type: "object",
            properties: {
              label: { type: "string" },
              description: { type: "string" },
              status: { type: "string", enum: ["done", "active", "todo"] },
            },
            required: ["label"],
            additionalProperties: false,
          },
        },
        stats: {
          type: "array",
          description: "KPI tiles: { label, value, note?, tone? }",
          items: {
            type: "object",
            properties: {
              label: { type: "string" },
              value: { type: "string" },
              note: { type: "string" },
              tone: { type: "string", enum: ["neutral", "good", "warn", "bad", "accent"] },
            },
            required: ["label", "value"],
            additionalProperties: false,
          },
        },
        suggestions: { type: "array", description: "2-4 follow-up questions shown as clickable pills", items: { type: "string" } },
      },
      required: ["component"],
      additionalProperties: false,
    },
    async (args) => {
      const block = normalizeRenderBlock(args);
      return { ok: true, component: block?.component ?? "text" };
    },
  ));

  add(tool(
    "collect_form",
    "Collect several related inputs in ONE validated form. Use this whenever a request needs more than one value (create an order, create a product, record a payment, raise a purchase, plan a production run, set a date range, etc.). Never ask those values one by one with ask_user. Provide every field with its key, label, type, required flag and constraints in `help`; include the exact `toolName` you intend to call so the answers are checked in a review card before anything is written. Field types: text, textarea, number, integer, paisa (enter rupees, stored as paisa), date (YYYY-MM-DD), select, multiselect, boolean. Use `argKey` when a field maps to a differently named tool argument (for example key `customer` with argKey `customerId`).",
    "chat.read",
    "meta",
    {
      type: "object",
      properties: {
        title: { type: "string", description: "Short heading for the form" },
        description: { type: "string", description: "One-line explanation of why these details are needed" },
        intent: { type: "string", description: "What the assistant will do with the answers" },
        submitLabel: { type: "string", description: "Button label, e.g. 'Review details'" },
        toolName: { type: "string", description: "The tool that will be called with the mapped answers" },
        fields: {
          type: "array",
          description: "The fields to collect, in display order (max 12)",
          items: {
            type: "object",
            properties: {
              key: { type: "string", description: "Unique snake_case key used to identify the answer" },
              label: { type: "string", description: "Human-readable label" },
              type: { type: "string", enum: ["text", "textarea", "number", "integer", "paisa", "date", "select", "multiselect", "boolean"] },
              required: { type: "boolean" },
              placeholder: { type: "string" },
              help: { type: "string", description: "Allowed values, format and conditions. Always state the constraints explicitly." },
              options: { type: "array", description: "Allowed values for select / multiselect", items: { type: "string" } },
              min: { type: "number" },
              max: { type: "number" },
              pattern: { type: "string", description: "Regex source for text validation" },
              patternHelp: { type: "string", description: "Plain-language message when the pattern fails" },
              argKey: { type: "string", description: "Tool argument key if different from key" },
              defaultValue: { description: "Pre-filled value" },
            },
            required: ["key", "label", "type"],
            additionalProperties: false,
          },
        },
        suggestions: { type: "array", description: "Optional follow-up questions", items: { type: "string" } },
      },
      required: ["title", "fields"],
      additionalProperties: false,
    },
    async (args) => {
      const form = normalizeFormSchema(args, "preview");
      return { ok: true, title: form?.title ?? "", fields: form?.fields.length ?? 0 };
    },
  ));

  add(tool(
    "list_my_capabilities",
    "List the tools and permissions available to the signed-in role. Use this when the user asks what they can do.",
    "dashboard.read",
    "read",
    emptyParams,
    async (_args, ctx) => ({
      role: ctx.role,
      toolCount: tools.length,
      tools: tools.map((item) => ({ name: item.name, description: item.description, kind: item.kind })),
    }),
  ));

  add(tool(
    "get_current_user",
    "Get the signed-in user's profile (name, email, role, territory).",
    "dashboard.read",
    "read",
    emptyParams,
    async (_args, ctx) => {
      await connectDB();
      const user = await User.findById(ctx.userId).select("name email username role territory assignedCustomers isActive").lean();
      if (!user) throw new Error("Signed-in user not found");
      return user;
    },
  ));

  add(tool(
    "get_resource_schema",
    "Get the field guide for a resource before creating or updating it. Returns labels, types, required flags and allowed options.",
    "dashboard.read",
    "read",
    {
      type: "object",
      properties: { resource: { type: "string", enum: [...RESOURCES] } },
      required: ["resource"],
      additionalProperties: false,
    },
    async (args) => {
      const guide = fieldGuide(args.resource as Resource);
      if (!guide) throw new Error(`No field guide for ${args.resource}`);
      return guide;
    },
  ));

  add(tool(
    "navigate_to",
    "Return the in-app URL for a page so the user can open it. This does not change data.",
    "dashboard.read",
    "read",
    {
      type: "object",
      properties: { path: { type: "string", description: "In-app path such as /records/orders" } },
      required: ["path"],
      additionalProperties: false,
    },
    async (args) => {
      const path = String(args.path ?? "");
      if (!path.startsWith("/") || path.startsWith("//")) throw new Error("Path must be an in-app path");
      const known = new Set<string>([
        ...roleNavigation[role].groups.flatMap((group) => group.items.map((item) => item.href)),
        "/", "/stock", "/costing", "/planning", "/settings", "/accountant/reports",
      ]);
      return { href: path, known: known.has(path) };
    },
  ));

  // ---------------------------------------------------------------------------
  // Generic CRUD for every resource
  // ---------------------------------------------------------------------------
  for (const resource of RESOURCES) {
    const rname = resource.replace(/-/g, "_");
    const guide = fieldGuide(resource);
    const fieldHint = guide
      ? ` Fields: ${guide.fields.map((field) => `${field.key}${field.required ? "*" : ""}`).join(", ")}.`
      : "";

    add(tool(
      toolName(resource, "list"),
      `List ${resource} records with optional search, filters and pagination.${fieldHint}`,
      `${resource}.read`,
      "read",
      {
        type: "object",
        properties: {
          q: { type: "string", description: "Search text" },
          limit: { type: "number", description: "1-100, default 20" },
          page: { type: "number", description: "1-based page" },
          status: { type: "string" },
          active: { type: "boolean" },
          sourceType: { type: "string" },
          itemKind: { type: "string" },
          direction: { type: "string" },
          flagged: { type: "boolean" },
          customerId: { type: "string" },
          supplierId: { type: "string" },
          productId: { type: "string" },
          itemId: { type: "string" },
          invoiceId: { type: "string" },
          orderId: { type: "string" },
          salesmanId: { type: "string" },
          productionRunId: { type: "string" },
          batchId: { type: "string" },
          from: { type: "string", description: "ISO date lower bound" },
          to: { type: "string", description: "ISO date upper bound" },
        },
        additionalProperties: false,
      },
      async (args, ctx) => listResource(resource, args, ctx),
    ));

    add(tool(
      toolName(resource, "get"),
      `Get a single ${resource} record by id.`,
      `${resource}.read`,
      "read",
      {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
        additionalProperties: false,
      },
      async (args, ctx) => getResource(resource, args, ctx),
    ));

    if ((schemas as Record<string, unknown>)[resource] && canAccess(role, `${resource}.create`)) {
      add(tool(
        toolName(resource, "create"),
        `Create a new ${resource} record.${fieldHint}`,
        `${resource}.create`,
        "write",
        {
          type: "object",
          properties: { data: { type: "object", description: `Fields for the new ${resource} record` } },
          required: ["data"],
          additionalProperties: false,
        },
        async (args, ctx) => createResource(resource, args, ctx),
      ));
    }

    if ((patchSchemas as Record<string, unknown>)[resource] && canAccess(role, `${resource}.update`)) {
      add(tool(
        toolName(resource, "update"),
        `Update an existing ${resource} record by id.${fieldHint}`,
        `${resource}.update`,
        "write",
        {
          type: "object",
          properties: { id: { type: "string" }, data: { type: "object" } },
          required: ["id", "data"],
          additionalProperties: false,
        },
        async (args, ctx) => updateResource(resource, args, ctx),
      ));
    }

    if (SOFT_DELETABLE.has(resource) && canAccess(role, `${resource}.delete`)) {
      add(tool(
        toolName(resource, "delete"),
        `Disable/delete a ${resource} record by id (soft delete where supported).`,
        `${resource}.delete`,
        "write",
        {
          type: "object",
          properties: { id: { type: "string" } },
          required: ["id"],
          additionalProperties: false,
        },
        async (args, ctx) => deleteResource(resource, args, ctx),
      ));
    }
  }

  // ---------------------------------------------------------------------------
  // Settings, dashboard, profile
  // ---------------------------------------------------------------------------
  add(tool(
    "get_settings",
    "Get factory settings such as factory name, owner name, home state, GSTIN and low-stock threshold.",
    "settings.read",
    "read",
    emptyParams,
    async () => getSettings(),
  ));

  add(tool(
    "update_settings",
    "Update one or more factory settings. Provide either key/value or a values object.",
    "settings.update",
    "write",
    {
      type: "object",
      properties: {
        key: { type: "string" },
        value: { description: "The setting value (string, number or boolean)" },
        values: { type: "object", description: "Map of setting keys to values" },
      },
      additionalProperties: false,
    },
    async (args) => {
      if (args.values && typeof args.values === "object") return upsertSettings(args.values);
      if (!args.key) throw new Error("Provide key/value or values");
      return upsertSettings({ [args.key]: args.value });
    },
  ));

  add(tool(
    "get_dashboard",
    "Get the role-appropriate dashboard snapshot with metrics, recent orders, stock, production, costs and audits.",
    "dashboard.read",
    "read",
    emptyParams,
    async (_args, ctx) => {
      if (ctx.role === "owner") return getOwnerDashboardSnapshot();
      return getDashboardSnapshot({ id: ctx.userId, role: ctx.role });
    },
  ));

  // ---------------------------------------------------------------------------
  // Orders
  // ---------------------------------------------------------------------------
  add(tool(
    "get_order_detail",
    "Get an order with customer, salesman, lines and live stock coverage.",
    "orders.read",
    "read",
    {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
    async (args, ctx) => getOrderDetail(args.id, { id: ctx.userId, role: ctx.role }),
  ));

  add(tool(
    "approve_order",
    "Approve a submitted order, optionally overriding line quantities/prices, reserve stock and generate a GST invoice.",
    "orders.approve",
    "write",
    {
      type: "object",
      properties: {
        id: { type: "string" },
        lines: {
          type: "array",
          description: "Optional line overrides",
          items: {
            type: "object",
            properties: {
              productId: { type: "string" },
              qty: { type: "number" },
              unitPricePaisa: { type: "number" },
            },
            required: ["productId"],
            additionalProperties: false,
          },
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const body = approveOrderSchema.parse({ lines: args.lines });
      return withActor(ctx.userId, () => approveOrder(args.id, ctx.userId, body));
    },
  ));

  add(tool(
    "reject_order",
    "Reject a submitted order with an optional reason.",
    "orders.reject",
    "write",
    {
      type: "object",
      properties: { id: { type: "string" }, reason: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
    async (args, ctx) => withActor(ctx.userId, () => rejectOrder(args.id, ctx.userId, args.reason)),
  ));

  // ---------------------------------------------------------------------------
  // Invoices
  // ---------------------------------------------------------------------------
  add(tool(
    "get_invoice_detail",
    "Get an invoice with dispatches, payments and outstanding balance.",
    "invoices.read",
    "read",
    {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
    async (args, ctx) => getInvoiceDetail(args.id, { id: ctx.userId, role: ctx.role }),
  ));

  add(tool(
    "cancel_invoice",
    "Cancel an active invoice, return dispatched goods to stock and create a credit note plus reversal entry.",
    "invoices.cancel",
    "write",
    {
      type: "object",
      properties: { id: { type: "string" }, reason: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
    async (args, ctx) => withActor(ctx.userId, () => cancelInvoice(args.id, ctx.userId, args.reason)),
  ));

  add(tool(
    "generate_einvoice",
    "Generate (or fetch) the mock e-Invoice IRN, acknowledgement number and e-Way bill for an active invoice.",
    "invoices.einvoice",
    "write",
    {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
    async (args, ctx) => generateEInvoice(args.id, ctx.userId),
  ));

  add(tool(
    "get_invoice_pdf_link",
    "Get the GST invoice PDF download URL for an invoice.",
    "invoices.read",
    "read",
    {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
    async (args, ctx) => {
      await getInvoiceDetail(args.id, { id: ctx.userId, role: ctx.role });
      return { url: `/api/invoices/${args.id}/pdf`, download: true };
    },
  ));

  add(tool(
    "share_invoice_on_whatsapp",
    "Build a WhatsApp share link for an invoice PDF and a short payment message.",
    "invoices.read",
    "read",
    {
      type: "object",
      properties: { id: { type: "string" }, phone: { type: "string", description: "Optional recipient phone with country code" } },
      required: ["id"],
      additionalProperties: false,
    },
    async (args, ctx) => {
      const detail = await getInvoiceDetail(args.id, { id: ctx.userId, role: ctx.role });
      const invoice = detail.invoice as any;
      const base = process.env.NEXTAUTH_URL || "";
      const text = `Invoice ${invoice.invoiceNumber} — ₹${(Number(invoice.totalPaisa ?? 0) / 100).toFixed(2)}. Download: ${base}/api/invoices/${args.id}/pdf`;
      const phone = typeof args.phone === "string" ? args.phone.replace(/[^\d]/g, "") : "";
      return { url: `https://wa.me/${phone}?text=${encodeURIComponent(text)}`, invoiceNumber: invoice.invoiceNumber, text };
    },
  ));

  // ---------------------------------------------------------------------------
  // Production
  // ---------------------------------------------------------------------------
  add(tool(
    "get_production_plan",
    "Get the active BOM plan (planned components and output) for a product before creating a production run.",
    "production-runs.read",
    "read",
    {
      type: "object",
      properties: { productId: { type: "string" } },
      required: ["productId"],
      additionalProperties: false,
    },
    async (args) => getProductionPlan(args.productId),
  ));

  add(tool(
    "get_production_run_detail",
    "Get a production run with its BOM snapshot, ledger entries, overheads and reversal.",
    "production-runs.read",
    "read",
    {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
    async (args) => getProductionRunDetail(args.id),
  ));

  add(tool(
    "reverse_production_run",
    "Reverse a posted production run by posting offsetting stock movements and marking it cancelled.",
    "production-runs.reverse",
    "write",
    {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
    async (args, ctx) => withActor(ctx.userId, () => reverseProductionRun(args.id, ctx.userId)),
  ));

  // ---------------------------------------------------------------------------
  // Stock
  // ---------------------------------------------------------------------------
  add(tool(
    "get_stock_summary",
    "Get stock balances by item with opening, incoming, outgoing and closing quantities, reorder flags and valuation.",
    "stock.read",
    "read",
    emptyParams,
    async () => {
      const [summary, valuationPaisa] = await Promise.all([getStockSummary(), getInventoryValuationPaisa()]);
      return { summary, valuationPaisa };
    },
  ));

  add(tool(
    "get_stock_ledger",
    "Get immutable stock ledger entries, optionally filtered by item, source type and date range.",
    "stock-ledger.read",
    "read",
    {
      type: "object",
      properties: {
        itemId: { type: "string" },
        sourceType: { type: "string" },
        from: { type: "string" },
        to: { type: "string" },
        limit: { type: "number" },
      },
      additionalProperties: false,
    },
    async (args) => getLedger({
      itemId: args?.itemId,
      sourceType: args?.sourceType,
      from: dateOrUndefined(args?.from),
      to: dateOrUndefined(args?.to),
      limit: args?.limit,
    }),
  ));

  add(tool(
    "get_stock_batches",
    "Get stock batch availability with expiry dates for FEFO dispatch decisions. Optionally filter by item.",
    "stock-batches.read",
    "read",
    {
      type: "object",
      properties: {
        itemId: { type: "string", description: "Optional inventory item id" },
      },
      additionalProperties: false,
    },
    async (args) => {
      const batches = await getBatchStock();
      if (!args?.itemId) return batches;
      return (batches as Array<{ itemId?: unknown }>).filter((batch) => String(batch.itemId ?? "") === String(args.itemId));
    },
  ));

  add(tool(
    "reconcile_stock",
    "Rebuild the stock balance read model from the immutable ledger and verify reconciliation.",
    "stock.reconcile",
    "write",
    emptyParams,
    async () => {
      const rebuilt = await rebuildStockBalances();
      const verification = await verifyStockReconciliation();
      return { rebuilt, verification };
    },
  ));

  // ---------------------------------------------------------------------------
  // Planning
  // ---------------------------------------------------------------------------
  add(tool(
    "get_planning",
    "Get production planning from approved/invoiced but undispatched demand, with shortfalls, suggested batches and low-stock alerts.",
    "planning.read",
    "read",
    emptyParams,
    async () => getPlanningSnapshot(),
  ));

  // ---------------------------------------------------------------------------
  // Reports, costing, exports
  // ---------------------------------------------------------------------------
  add(tool(
    "list_reports",
    "List the available accounting reports.",
    "reports.read",
    "read",
    emptyParams,
    async () => reportKeys.map((key) => reportDefinitions[key]),
  ));

  add(tool(
    "get_report",
    "Get a full report payload: sales, gst, purchases, stock, production or payments.",
    "reports.read",
    "read",
    {
      type: "object",
      properties: {
        report: { type: "string", enum: [...reportKeys] },
        from: { type: "string", description: "ISO date" },
        to: { type: "string", description: "ISO date" },
      },
      required: ["report"],
      additionalProperties: false,
    },
    async (args) => getReportPayload(args.report as ReportKey, {
      from: dateOrUndefined(args?.from),
      to: dateOrUndefined(args?.to),
    }),
  ));

  add(tool(
    "export_report",
    "Get a download URL for a report as CSV, Excel or PDF.",
    "reports.export",
    "read",
    {
      type: "object",
      properties: {
        report: { type: "string", enum: [...reportKeys] },
        format: { type: "string", enum: ["csv", "xlsx", "pdf"] },
        from: { type: "string" },
        to: { type: "string" },
      },
      required: ["report"],
      additionalProperties: false,
    },
    async (args) => {
      const format = args.format ?? "csv";
      const params = new URLSearchParams({ format });
      if (args.from) params.set("from", args.from);
      if (args.to) params.set("to", args.to);
      return {
        report: args.report,
        format,
        url: `/api/reports/${args.report}/export?${params.toString()}`,
        download: true,
      };
    },
  ));

  add(tool(
    "get_costing",
    "Get the costing report: material, packaging, overheads, cost per packet, margin and the stated valuation method.",
    "costing.read",
    "read",
    {
      type: "object",
      properties: {
        from: { type: "string" },
        to: { type: "string" },
        productId: { type: "string" },
      },
      additionalProperties: false,
    },
    async (args) => getCostingReport({
      from: dateOrUndefined(args?.from),
      to: dateOrUndefined(args?.to),
      productId: args?.productId,
    }),
  ));

  add(tool(
    "export_costing",
    "Get a download URL for the costing report as CSV, Excel or PDF.",
    "costing.read",
    "read",
    {
      type: "object",
      properties: {
        format: { type: "string", enum: ["csv", "xlsx", "pdf"] },
        from: { type: "string" },
        to: { type: "string" },
        productId: { type: "string" },
      },
      additionalProperties: false,
    },
    async (args) => {
      const params = new URLSearchParams({ format: args.format ?? "csv" });
      if (args.from) params.set("from", args.from);
      if (args.to) params.set("to", args.to);
      if (args.productId) params.set("productId", args.productId);
      return { format: args.format ?? "csv", url: `/api/costing/export?${params.toString()}`, download: true };
    },
  ));

  add(tool(
    "tally_export",
    "Export Tally-compatible sales and purchase vouchers as XML for a date range.",
    "tally.export",
    "read",
    {
      type: "object",
      properties: { from: { type: "string" }, to: { type: "string" } },
      additionalProperties: false,
    },
    async (args) => {
      const now = new Date();
      const from = dateOrUndefined(args?.from) ?? new Date(now.getFullYear(), now.getMonth(), 1);
      const to = dateOrUndefined(args?.to) ?? now;
      const xml = await buildTallyExport(from, to);
      const params = new URLSearchParams({ from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) });
      return {
        url: `/api/tally/export?${params.toString()}`,
        length: xml.length,
        preview: xml.slice(0, 1500),
        download: true,
      };
    },
  ));

  // ---------------------------------------------------------------------------
  // Audit & health
  // ---------------------------------------------------------------------------
  add(tool(
    "get_audit_meta",
    "Get the audit-log collection names and users available for filters.",
    "audit-logs.read",
    "read",
    emptyParams,
    async () => {
      await connectDB();
      const [collections, users] = await Promise.all([
        modelMap["audit-logs"].distinct("collectionName"),
        User.find().select("name role").lean(),
      ]);
      return { collections, users };
    },
  ));

  add(tool(
    "get_health",
    "Check that the API and database are reachable.",
    "health.read",
    "read",
    emptyParams,
    async () => {
      await connectDB();
      return { service: "grainflow-api", database: "connected", timestamp: new Date().toISOString() };
    },
  ));

  // ---------------------------------------------------------------------------
  // Chat session management (the assistant can manage its own conversations)
  // ---------------------------------------------------------------------------
  add(tool(
    "list_chat_sessions",
    "List the signed-in user's chat sessions for the current role.",
    "chat.read",
    "read",
    emptyParams,
    async (_args, ctx) => {
      await connectDB();
      return ChatSession.find({ userId: ctx.userId, role: ctx.role }).sort({ updatedAt: -1 }).lean();
    },
  ));

  add(tool(
    "rename_chat_session",
    "Rename one of the signed-in user's chat sessions.",
    "chat.write",
    "write",
    {
      type: "object",
      properties: { id: { type: "string" }, title: { type: "string" } },
      required: ["id", "title"],
      additionalProperties: false,
    },
    async (args, ctx) => {
      await connectDB();
      const updated = await ChatSession.findOneAndUpdate(
        { _id: asObjectId(args.id, "id"), userId: ctx.userId, role: ctx.role },
        { $set: { title: String(args.title).slice(0, 120) } },
        { new: true },
      ).lean();
      if (!updated) throw new Error("Chat session not found");
      return updated;
    },
  ));

  add(tool(
    "delete_chat_session",
    "Delete one of the signed-in user's chat sessions and its messages.",
    "chat.write",
    "write",
    {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
    async (args, ctx) => {
      await connectDB();
      const id = asObjectId(args.id, "id");
      const session = await ChatSession.findOne({ _id: id, userId: ctx.userId, role: ctx.role });
      if (!session) throw new Error("Chat session not found");
      await ChatMessage.deleteMany({ sessionId: id });
      await ChatSession.deleteOne({ _id: id });
      return { ok: true, deleted: String(id) };
    },
  ));

  add(tool(
    "export_chat_session",
    "Export the transcript of one of the signed-in user's chat sessions as JSON.",
    "chat.read",
    "read",
    {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
    async (args, ctx) => {
      await connectDB();
      const session = await ChatSession.findOne({ _id: asObjectId(args.id, "id"), userId: ctx.userId, role: ctx.role }).lean();
      if (!session) throw new Error("Chat session not found");
      const messages = await ChatMessage.find({ sessionId: session._id }).sort({ createdAt: 1 }).lean();
      return { session, messages };
    },
  ));

  return tools;
}

const ALWAYS_DOMAIN_TOOLS = new Set([
  "get_current_user",
  "get_resource_schema",
  "navigate_to",
  "get_settings",
  "update_settings",
  "get_dashboard",
  "get_order_detail",
  "approve_order",
  "reject_order",
  "get_invoice_detail",
  "cancel_invoice",
  "generate_einvoice",
  "get_invoice_pdf_link",
  "share_invoice_on_whatsapp",
  "get_production_plan",
  "get_production_run_detail",
  "reverse_production_run",
  "get_stock_summary",
  "get_stock_ledger",
  "get_stock_batches",
  "reconcile_stock",
  "get_planning",
  "list_reports",
  "get_report",
  "get_costing",
]);

function trimDescription(text: string, max = 96) {
  const clean = text.replace(/\s+/g, " ").trim();
  const sentence = clean.split(/(?<=[.!?])\s+/)[0] ?? clean;
  return sentence.length <= max ? sentence : `${sentence.slice(0, max - 1).trimEnd()}…`;
}

function compactSchema(node: unknown, depth = 0): any {
  if (!node || typeof node !== "object" || Array.isArray(node)) return node;
  const obj = node as Record<string, unknown>;
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (key === "description" && depth >= 2) continue;
    if (key === "description" && typeof value === "string") {
      next[key] = trimDescription(value, 60);
      continue;
    }
    if (key === "properties" && value && typeof value === "object") {
      const props: Record<string, unknown> = {};
      for (const [propKey, propVal] of Object.entries(value as Record<string, unknown>)) {
        props[propKey] = compactSchema(propVal, depth + 2);
      }
      next[key] = props;
      continue;
    }
    if (key === "items" && value && typeof value === "object") {
      next[key] = compactSchema(value, depth + 1);
      continue;
    }
    next[key] = value;
  }
  return next;
}

function assertAllowedResource(raw: unknown, allowed: readonly Resource[], action: string): Resource {
  const value = String(raw ?? "") as Resource;
  if (!allowed.includes(value)) {
    throw new Error(`Permission denied or invalid resource "${value}" for ${action}`);
  }
  return value;
}

/**
 * Compact role-scoped toolset for LLM binding. Replaces ~68 verbose per-resource CRUD schemas
 * with 5 role-filtered generic CRUD tools + compact domain schemas so requests stay well within
 * Groq's 8,000 TPM on-demand limit while preserving full backend execution capability.
 */
export function getCompactModelTools(role: Role, intentText = ""): ChatTool[] {
  const fullTools = getChatTools(role);
  const fullByName = new Map(fullTools.map((item) => [item.name, item]));
  const readable = RESOURCES.filter((res) => canAccess(role, `${res}.read`));
  const creatable = RESOURCES.filter((res) => (schemas as Record<string, unknown>)[res] && canAccess(role, `${res}.create`));
  const updatable = RESOURCES.filter((res) => (patchSchemas as Record<string, unknown>)[res] && canAccess(role, `${res}.update`));
  const deletable = RESOURCES.filter((res) => SOFT_DELETABLE.has(res) && canAccess(role, `${res}.delete`));

  const compact: ChatTool[] = [];
  const pushCompact = (item: ChatTool | undefined, shortDesc?: string) => {
    if (!item) return;
    compact.push({
      ...item,
      description: shortDesc ?? trimDescription(item.description, 110),
      parameters: compactSchema(item.parameters),
    });
  };

  pushCompact(fullByName.get("ask_user"), "Ask user 1 clarifying question (`text`, `single_choice`, `multi_choice`, or `confirm`).");
  pushCompact(fullByName.get("present_data"), "Render structured answer (`table`, `stats`, `cards`, `list`, `accordion`, `flow`, `timeline`, `text`) with 2-4 `suggestions`.");
  pushCompact(fullByName.get("collect_form"), "Collect multiple inputs in one form before writing; set `toolName` and `fields` with constraints.");

  if (canAccess(role, "dashboard.read")) {
    compact.push({
      name: "list_my_capabilities",
      description: "Summarize resources and actions permitted for the signed-in role.",
      permission: "dashboard.read",
      kind: "read",
      parameters: emptyParams,
      execute: async (_args, ctx) => ({
        role: ctx.role,
        readableResources: readable,
        creatableResources: creatable,
        updatableResources: updatable,
        deletableResources: deletable,
        actions: fullTools
          .filter((item) => !/^(list|get|create|update|delete)_[a-z_]+$/.test(item.name) && item.kind !== "meta")
          .map((item) => item.name),
      }),
    });
  }

  if (readable.length > 0) {
    compact.push({
      name: "list_records",
      description: `List records for a permitted resource. Readable: ${readable.join(", ")}.`,
      permission: "dashboard.read",
      kind: "read",
      parameters: {
        type: "object",
        properties: {
          resource: { type: "string", enum: readable },
          q: { type: "string" },
          limit: { type: "number" },
          page: { type: "number" },
          status: { type: "string" },
          active: { type: "boolean" },
          flagged: { type: "boolean" },
          customerId: { type: "string" },
          productId: { type: "string" },
          orderId: { type: "string" },
          invoiceId: { type: "string" },
          from: { type: "string" },
          to: { type: "string" },
        },
        required: ["resource"],
        additionalProperties: true,
      },
      execute: async (args, ctx) => {
        const res = assertAllowedResource(args?.resource, readable, "read");
        const safeArgs = { ...args, limit: Math.min(Math.max(Number(args?.limit ?? 10), 1), 25) };
        return listResource(res, safeArgs, ctx);
      },
    });

    compact.push({
      name: "get_record",
      description: "Fetch one record by resource name and id.",
      permission: "dashboard.read",
      kind: "read",
      parameters: {
        type: "object",
        properties: {
          resource: { type: "string", enum: readable },
          id: { type: "string" },
        },
        required: ["resource", "id"],
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const res = assertAllowedResource(args?.resource, readable, "read");
        return getResource(res, args, ctx);
      },
    });
  }

  if (creatable.length > 0) {
    compact.push({
      name: "create_record",
      description: `Create a record. Allowed: ${creatable.join(", ")}.`,
      permission: "dashboard.read",
      kind: "write",
      parameters: {
        type: "object",
        properties: {
          resource: { type: "string", enum: creatable },
          data: { type: "object" },
        },
        required: ["resource", "data"],
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const res = assertAllowedResource(args?.resource, creatable, "create");
        let data = args?.data;
        if (!data && args && typeof args === "object") {
          const { resource: _r, ...rest } = args;
          data = rest;
        }
        return createResource(res, { data }, ctx);
      },
    });
  }

  if (updatable.length > 0) {
    compact.push({
      name: "update_record",
      description: `Update a record by resource and id. Allowed: ${updatable.join(", ")}.`,
      permission: "dashboard.read",
      kind: "write",
      parameters: {
        type: "object",
        properties: {
          resource: { type: "string", enum: updatable },
          id: { type: "string" },
          data: { type: "object" },
        },
        required: ["resource", "id", "data"],
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const res = assertAllowedResource(args?.resource, updatable, "update");
        let data = args?.data;
        if (!data && args && typeof args === "object") {
          const { resource: _r, id: _id, ...rest } = args;
          data = rest;
        }
        return updateResource(res, { id: args?.id, data }, ctx);
      },
    });
  }

  if (deletable.length > 0) {
    compact.push({
      name: "delete_record",
      description: `Disable or delete a record. Allowed: ${deletable.join(", ")}.`,
      permission: "dashboard.read",
      kind: "write",
      parameters: {
        type: "object",
        properties: {
          resource: { type: "string", enum: deletable },
          id: { type: "string" },
        },
        required: ["resource", "id"],
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const res = assertAllowedResource(args?.resource, deletable, "delete");
        return deleteResource(res, { id: args?.id }, ctx);
      },
    });
  }

  const intent = intentText.toLowerCase();
  const extraTools = new Set<string>();
  if (/(export|csv|xlsx|tally|download)/.test(intent)) {
    extraTools.add("export_report");
    extraTools.add("export_costing");
    extraTools.add("tally_export");
  }
  if (/(audit|log|trail)/.test(intent)) extraTools.add("get_audit_meta");
  if (/(health|uptime|status|database)/.test(intent)) extraTools.add("get_health");
  if (/(session|conversation|chat history|rename chat|delete chat)/.test(intent)) {
    extraTools.add("list_chat_sessions");
    extraTools.add("rename_chat_session");
    extraTools.add("delete_chat_session");
    extraTools.add("export_chat_session");
  }

  for (const item of fullTools) {
    if (ALWAYS_DOMAIN_TOOLS.has(item.name) || extraTools.has(item.name)) {
      pushCompact(item);
    }
  }

  return compact;
}

export function describePendingAction(toolNameValue: string, args: Record<string, unknown>) {
  return describeAction(toolNameValue, args);
}
