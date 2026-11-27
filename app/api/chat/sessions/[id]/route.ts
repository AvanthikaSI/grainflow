import { NextRequest } from "next/server";
import { AppError, jsonBody, ok, withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { ChatSession, ChatMessage } from "@/src/models";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_: NextRequest, { params }: { params: { id: string } }) {
  return withErrorHandling(async () => {
    await connectDB();
    const actor = await requireApiAccess("chat.read");
    const session = await ChatSession.findOne({ _id: params.id, userId: actor.id, role: actor.role }).lean();
    if (!session) throw new AppError(404, "Chat session not found");
    const messages = await ChatMessage.find({ sessionId: params.id, role: { $in: ["user", "assistant"] } })
      .sort({ createdAt: 1, _id: 1 })
      .lean();
    return ok({
      session,
      pending: session.pending ?? null,
      messages: messages.map((row) => ({
        id: String(row._id),
        role: row.role,
        content: row.content ?? "",
        meta: row.meta ?? null,
        createdAt: row.createdAt,
      })),
    });
  });
}

export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  return withErrorHandling(async () => {
    await connectDB();
    const actor = await requireApiAccess("chat.write");
    const body = (await jsonBody(request)) as { title?: string };
    if (!body.title || typeof body.title !== "string") throw new AppError(400, "A title is required");
    const session = await ChatSession.findOneAndUpdate(
      { _id: params.id, userId: actor.id, role: actor.role },
      { $set: { title: body.title.slice(0, 120) } },
      { new: true },
    ).lean();
    if (!session) throw new AppError(404, "Chat session not found");
    return ok(session);
  });
}

export async function DELETE(_: NextRequest, { params }: { params: { id: string } }) {
  return withErrorHandling(async () => {
    await connectDB();
    const actor = await requireApiAccess("chat.write");
    const session = await ChatSession.findOneAndDelete({ _id: params.id, userId: actor.id, role: actor.role });
    if (!session) throw new AppError(404, "Chat session not found");
    await ChatMessage.deleteMany({ sessionId: params.id });
    return ok({ deleted: true });
  });
}
