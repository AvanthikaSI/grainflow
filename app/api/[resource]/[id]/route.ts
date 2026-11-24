import { NextRequest } from "next/server";
import { Types } from "mongoose";
import { AppError, jsonBody, ok, withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { withActor } from "@/src/lib/audit";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { modelMap } from "@/src/models";
import { patchSchemas } from "@/src/lib/validation";
import { hashPassword } from "@/src/lib/password";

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
    await requireApiAccess(`${resource}.read`);
    validId(params.id);
    const data = await modelMap[resource].findById(params.id).lean();
    if (!data) throw new AppError(404, "Document not found");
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
    const data = await withActor(actor.id, () => modelMap[resource].findByIdAndUpdate(
      params.id,
      body,
      { new: true, runValidators: true },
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
      { new: true },
    ).lean());
    if (!data) throw new AppError(404, "Document not found");
    return ok(sanitize(resource, data));
  });
}
