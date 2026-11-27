import { NextRequest } from "next/server";
import { jsonBody, ok, withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { ChatSession } from "@/src/models";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return withErrorHandling(async () => {
    await connectDB();
    const actor = await requireApiAccess("chat.read");
    // Sessions are scoped by both user and role so a role switch never leaks history.
    const sessions = await ChatSession.find({ userId: actor.id, role: actor.role })
      .select("title role pending updatedAt createdAt")
      .sort({ updatedAt: -1 })
      .lean();
    return ok({ sessions, role: actor.role });
  });
}

export async function POST(request: NextRequest) {
  return withErrorHandling(async () => {
    await connectDB();
    const actor = await requireApiAccess("chat.write");
    const body = (await jsonBody(request).catch(() => ({}))) as { title?: string };
    const session = await ChatSession.create({
      userId: actor.id,
      role: actor.role,
      title: (body.title || "New chat").slice(0, 120),
    });
    return ok(session.toObject(), 201);
  });
}
