import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError, normalizeError } from "@/src/lib/apiError";

export { AppError } from "@/src/lib/apiError";

export const ok = (data: unknown, status = 200) => NextResponse.json({ ok: true, data }, { status });

export function fail(error: unknown) {
  const normalized = normalizeError(error);
  if (normalized instanceof ZodError) {
    return NextResponse.json({ ok: false, error: "Validation failed", details: normalized.flatten() }, { status: 400 });
  }
  if (normalized instanceof AppError) {
    return NextResponse.json({ ok: false, error: normalized.message, details: normalized.details }, { status: normalized.status });
  }
  console.error(error);
  return NextResponse.json({ ok: false, error: "Internal server error" }, { status: 500 });
}

export async function withErrorHandling(handler: () => Promise<Response>) {
  try {
    return await handler();
  } catch (error) {
    return fail(error);
  }
}

export async function jsonBody(request: Request) {
  try {
    return await request.json();
  } catch {
    throw new AppError(400, "Request body must be valid JSON");
  }
}

export function actorFromRequest(request: Request, body: unknown) {
  const header = request.headers.get("x-user-id");
  const fromBody = typeof body === "object" && body !== null && "createdBy" in body
    ? (body as { createdBy?: unknown }).createdBy
    : undefined;
  const candidate = header ?? fromBody;
  return typeof candidate === "string" && /^[a-f\d]{24}$/i.test(candidate) ? candidate : undefined;
}
