import { NextRequest } from "next/server";
import { Types } from "mongoose";
import { AppError, jsonBody, ok, withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { withActor } from "@/src/lib/audit";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { modelMap } from "@/src/models";
import { schemas } from "@/src/lib/validation";
import { createPurchase } from "@/src/services/purchase.service";
import { createProductionRun } from "@/src/services/production.service";
import { createOrder, dispatchInvoice, recordPayment } from "@/src/services/sales.service";
import { createOverhead } from "@/src/services/costing.service";
import { createVisit } from "@/src/services/visit.service";
import { hashPassword } from "@/src/lib/password";
import type { Role } from "@/src/lib/rbac";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Resource = keyof typeof modelMap;
type Actor = { id: string; role?: Role };

const idKeys = ["customerId", "supplierId", "productId", "itemId", "invoiceId", "orderId", "salesmanId", "productionRunId"];
const sortable = new Set(["createdAt", "updatedAt", "requestedAt", "runDate", "invoiceDate", "purchaseDate", "paidAt", "dispatchedAt", "capturedAt", "receivedAt", "at", "name"]);
const searchableFields: Partial<Record<Resource, string[]>> = {
  products: ["name", "sku", "hsnCode", "packSize.unit"],
  customers: ["name", "gstin", "state", "phone"],
  suppliers: ["name", "gstin", "state", "contact"],
  "inventory-items": ["name", "category", "baseUnit"],
  bom: ["version"],
  "price-list": [],
  purchases: ["invoiceRefNumber", "status"],
  "production-runs": ["status"],
  orders: ["status"],
  invoices: ["invoiceNumber", "status"],
  dispatches: ["status"],
  payments: ["method", "reference"],
  overheads: ["type", "period"],
  visits: [],
  "audit-logs": ["collectionName", "documentId", "action"],
  users: ["name", "email", "username", "role", "territory"],
};
const searchableReferences: Partial<Record<Resource, Array<{ field: string; resource: Resource; fields: string[] }>>> = {
  bom: [{ field: "productId", resource: "products", fields: ["name", "sku"] }],
  "price-list": [
    { field: "customerId", resource: "customers", fields: ["name", "phone"] },
    { field: "productId", resource: "products", fields: ["name", "sku"] },
  ],
  purchases: [{ field: "supplierId", resource: "suppliers", fields: ["name", "gstin"] }],
  "production-runs": [{ field: "productId", resource: "products", fields: ["name", "sku"] }],
  orders: [
    { field: "customerId", resource: "customers", fields: ["name", "phone"] },
    { field: "salesmanId", resource: "users", fields: ["name", "email"] },
  ],
  invoices: [{ field: "customerId", resource: "customers", fields: ["name", "phone"] }],
  dispatches: [{ field: "invoiceId", resource: "invoices", fields: ["invoiceNumber"] }],
  payments: [
    { field: "invoiceId", resource: "invoices", fields: ["invoiceNumber"] },
    { field: "customerId", resource: "customers", fields: ["name", "phone"] },
  ],
  overheads: [{ field: "productionRunId", resource: "production-runs", fields: ["status"] }],
  visits: [
    { field: "salesmanId", resource: "users", fields: ["name", "email"] },
    { field: "customerId", resource: "customers", fields: ["name", "phone"] },
  ],
};

const populatePaths: Partial<Record<Resource, string[]>> = {
  products: [],
  customers: ["priceListId"],
  suppliers: [],
  "inventory-items": [],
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
  "stock-batches": ["itemId"],
};

function resolve(resource: string): Resource {
  if (!(resource in modelMap)) throw new AppError(404, `Unknown resource: ${resource}`);
  return resource as Resource;
}

async function buildFilter(resource: Resource, request: NextRequest, actor: Actor) {
  const url = new URL(request.url);
  const filter: Record<string, any> = {};

  if (url.searchParams.get("active") === "true") filter.isActive = true;
  if (url.searchParams.get("active") === "false") filter.isActive = false;

  const status = url.searchParams.get("status");
  if (status) filter.status = status;
  const sourceType = url.searchParams.get("sourceType");
  if (sourceType) filter.sourceType = sourceType;
  if (resource === "production-runs" && url.searchParams.get("flagged") === "true") {
    filter["varianceFlags.0"] = { $exists: true };
    filter.status = "posted";
  }

  for (const key of idKeys) {
    const value = url.searchParams.get(key);
    if (!value) continue;
    if (!Types.ObjectId.isValid(value)) throw new AppError(400, `Invalid ${key}`);
    filter[key] = new Types.ObjectId(value);
  }

  const recordId = url.searchParams.get("recordId");
  if (recordId) {
    if (!Types.ObjectId.isValid(recordId)) throw new AppError(400, "Invalid recordId");
    filter._id = new Types.ObjectId(recordId);
  }

  if (actor.role === "salesman" && Types.ObjectId.isValid(actor.id)) {
    const salesmanId = new Types.ObjectId(actor.id);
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
      const user = await modelMap.users.findById(actor.id).select("assignedCustomers").lean() as { assignedCustomers?: Types.ObjectId[] } | null;
      const assigned = user?.assignedCustomers ?? [];
      if (assigned.length) filter._id = { $in: assigned };
    }
    if (resource === "price-list") {
      const user = await modelMap.users.findById(actor.id).select("assignedCustomers").lean() as { assignedCustomers?: Types.ObjectId[] } | null;
      const assigned = user?.assignedCustomers ?? [];
      if (assigned.length) {
        filter.$or = [{ customerId: null }, { customerId: { $exists: false } }, { customerId: { $in: assigned } }];
      }
    }
  }

  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = new Date(from);
    if (to) filter.createdAt.$lte = new Date(to);
  }

  const query = url.searchParams.get("q");
  if (query) {
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const fields = searchableFields[resource] ?? [];
    const searchConditions: Record<string, unknown>[] = fields.map((field) => ({ [field]: pattern }));
    for (const reference of searchableReferences[resource] ?? []) {
      const relatedIds = await modelMap[reference.resource]
        .find({ $or: reference.fields.map((field) => ({ [field]: pattern })) })
        .distinct("_id");
      if (relatedIds.length) searchConditions.push({ [reference.field]: { $in: relatedIds } });
    }
    if (searchConditions.length) {
      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, { $or: searchConditions }];
        delete filter.$or;
      } else {
        filter.$or = searchConditions;
      }
    }
  }

  if (resource === "audit-logs") {
    const collectionName = url.searchParams.get("collectionName");
    const userId = url.searchParams.get("userId");
    if (collectionName) filter.collectionName = collectionName;
    if (userId) {
      if (!Types.ObjectId.isValid(userId)) throw new AppError(400, "Invalid userId");
      filter.userId = new Types.ObjectId(userId);
    }
  }

  return filter;
}

export async function GET(request: NextRequest, { params }: { params: { resource: string } }) {
  return withErrorHandling(async () => {
    await connectDB();
    const resource = resolve(params.resource);
    const actor = await requireApiAccess(`${resource}.read`);
    const url = new URL(request.url);
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50), 1), 200);
    const page = Math.max(Number(url.searchParams.get("page") ?? 1), 1);
    const sortParam = url.searchParams.get("sort") ?? "createdAt:desc";
    const [sortField, direction] = sortParam.split(":");
    const sort: Record<string, 1 | -1> = sortable.has(sortField)
      ? { [sortField]: direction === "asc" ? 1 : -1 }
      : { createdAt: -1 };
    const filter = await buildFilter(resource, request, actor);
    const Model = modelMap[resource];
    const query = Model.find(filter).sort(sort).skip((page - 1) * limit).limit(limit);
    if (resource === "users") query.select("-passwordHash");
    for (const path of populatePaths[resource] ?? []) query.populate(path, "name invoiceNumber email sku packSize");
    const [rows, total] = await Promise.all([query.lean(), Model.countDocuments(filter)]);
    return ok({ data: rows, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  });
}

export async function POST(request: NextRequest, { params }: { params: { resource: string } }) {
  return withErrorHandling(async () => {
    await connectDB();
    const resource = resolve(params.resource);
    const actor = await requireApiAccess(`${resource}.create`);
    const raw = await jsonBody(request);
    const schema = schemas[resource as keyof typeof schemas];
    if (!schema) throw new AppError(405, `Create is not enabled for ${resource}`);
    const input = resource === "orders" && typeof raw === "object" && raw !== null
      ? { ...raw, salesmanId: actor.id }
      : raw;
    const body = schema.parse(input) as Record<string, unknown>;
    if ("createdBy" in body) body.createdBy = actor.id;
    if (resource === "orders" || resource === "visits") body.salesmanId = actor.id;

    return withActor(actor.id, async () => {
      switch (resource) {
        case "purchases":
          return ok(await createPurchase(body as never, actor.id), 201);
        case "production-runs":
          return ok(await createProductionRun(body as never, actor.id), 201);
        case "orders":
          return ok(await createOrder(body as never, actor.id, actor.role), 201);
        case "visits":
          return ok(await createVisit(body as never, actor.id, actor.role), 201);
        case "dispatches":
          return ok(await dispatchInvoice(body as never, actor.id), 201);
        case "payments":
          return ok(await recordPayment(body as never, actor.id), 201);
        case "overheads":
          return ok(await createOverhead(body as never, actor.id), 201);
        case "invoices":
        case "audit-logs":
        case "stock-ledger":
        case "stock-balances":
        case "settings":
          throw new AppError(405, `${resource} are managed by their dedicated endpoints`);
        case "users": {
          const { password, ...profile } = body as { password: string };
          const created = await modelMap.users.create({ ...profile, passwordHash: await hashPassword(password) });
          const view = created.toObject() as Record<string, unknown>;
          delete view.passwordHash;
          return ok(view, 201);
        }
        default:
          return ok(await modelMap[resource].create(body), 201);
      }
    });
  });
}
