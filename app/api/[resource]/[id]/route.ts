import { NextRequest } from "next/server";
import { Types } from "mongoose";
import { AppError, jsonBody, ok, withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { withActor } from "@/src/lib/audit";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { modelMap } from "@/src/models";
import { patchSchemas } from "@/src/lib/validation";
import { hashPassword } from "@/src/lib/password";
import { updateOverhead } from "@/src/services/costing.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const softDeletable = new Set(["users", "customers", "suppliers", "inventory-items", "products", "bom"]);

function resolve(resource: string) {
  if (!(resource in modelMap)) throw new AppError(404, `Unknown resource: ${resource}`);
  return resource as keyof typeof modelMap;
}

function validId(id: string) {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, "Invalid document id");
}

function sanitize(resource: string, data: unknown) {
  const view = data as Record<string, unknown>;
  if (resource === "users") delete view.passwordHash;
  return view;
}

export async function GET(_: NextRequest, { params }: { params: { resource: string; id: string } }) {
  return withErrorHandling(async () => {
    await connectDB();
    const resource = resolve(params.resource);
    const actor = await requireApiAccess(`${resource}.read`);
    validId(params.id);
    const data = await modelMap[resource].findById(params.id).lean();
    if (!data) throw new AppError(404, "Document not found");

    if (actor.role === "salesman") {
      if (resource === "orders" && String((data as { salesmanId?: unknown }).salesmanId) !== actor.id) {
        throw new AppError(403, "You can only view your own orders");
      }
      if (resource === "visits" && String((data as { salesmanId?: unknown }).salesmanId) !== actor.id) {
        throw new AppError(403, "You can only view your own visits");
      }
      if (resource === "invoices") {
        const orderId = (data as { orderId?: unknown }).orderId;
        const order = orderId
          ? await modelMap.orders.findById(String(orderId)).select("salesmanId").lean() as { salesmanId?: unknown } | null
          : null;
        if (!order || String(order.salesmanId) !== actor.id) throw new AppError(403, "You can only view your own invoices");
      }
      if (resource === "dispatches") {
        const invoiceId = (data as { invoiceId?: unknown }).invoiceId;
        const invoice = invoiceId
          ? await modelMap.invoices.findById(String(invoiceId)).select("orderId").lean() as { orderId?: unknown } | null
          : null;
        const order = invoice?.orderId
          ? await modelMap.orders.findById(String(invoice.orderId)).select("salesmanId").lean() as { salesmanId?: unknown } | null
          : null;
        if (!order || String(order.salesmanId) !== actor.id) throw new AppError(403, "You can only view your own dispatches");
      }
      if (resource === "customers" || resource === "price-list") {
        const user = await modelMap.users.findById(actor.id).select("assignedCustomers").lean() as { assignedCustomers?: unknown[] } | null;
        const assigned = (user?.assignedCustomers ?? []).map(String);
        const customerId = resource === "customers"
          ? String((data as { _id?: unknown })._id)
          : (data as { customerId?: unknown }).customerId
            ? String((data as { customerId?: unknown }).customerId)
            : "";
        if (assigned.length && customerId && !assigned.includes(customerId)) {
          throw new AppError(403, "This customer is not assigned to you");
        }
      }
    }

    return ok(sanitize(resource, data));
  });
}

export async function PUT(request: NextRequest, { params }: { params: { resource: string; id: string } }) {
  return withErrorHandling(async () => {
    await connectDB();
    const resource = resolve(params.resource);
    const actor = await requireApiAccess(`${resource}.update`);
    validId(params.id);
    const schema = patchSchemas[resource as keyof typeof patchSchemas];
    if (!schema) throw new AppError(405, `Update is not enabled for ${resource}`);
    const raw = await jsonBody(request);
    const parsed = schema.parse(raw);
    let body = parsed as Record<string, unknown>;
    if (resource === "users" && typeof body.password === "string") {
      const { password, ...profile } = body;
      body = { ...profile, passwordHash: await hashPassword(password) };
    }
    const data = resource === "overheads"
      ? await withActor(actor.id, () => updateOverhead(params.id, body as never, actor.id))
      : await withActor(actor.id, () => modelMap[resource].findByIdAndUpdate(
        params.id,
        body,
        { returnDocument: "after", runValidators: true },
      ).lean());
    if (!data) throw new AppError(404, "Document not found");
    return ok(sanitize(resource, data));
  });
}

export async function DELETE(request: NextRequest, { params }: { params: { resource: string; id: string } }) {
  return withErrorHandling(async () => {
    await connectDB();
    const resource = resolve(params.resource);
    const actor = await requireApiAccess(`${resource}.delete`);
    validId(params.id);
    if (!softDeletable.has(resource)) {
      throw new AppError(405, `${resource} cannot be deleted; cancel it instead`);
    }
    const data = await withActor(actor.id, () => modelMap[resource].findByIdAndUpdate(
      params.id,
      { $set: { isActive: false } },
      { returnDocument: "after" },
    ).lean());
    if (!data) throw new AppError(404, "Document not found");
    return ok(sanitize(resource, data));
  });
}
