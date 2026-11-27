import { NextRequest } from "next/server";
import { AppError, jsonBody, ok, withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { ChatSession, ChatMessage } from "@/src/models";
import {
  getChatTools,
  getCompactModelTools,
  describePendingAction,
  type FormReview,
  type ToolContext,
} from "@/src/lib/chat-tools";
import { formReviewFields, formValuesToArgs, validateFormValues } from "@/src/lib/chat-form";
import { sanitizeAssistantContent } from "@/src/lib/chat-render";
import {
  LLMNotConfiguredError,
  formatAnswer,
  messageToRow,
  rowsToMessages,
  runChatTurn,
  safeStringify,
  type PendingInteraction,
  type StoredMessage,
} from "@/src/lib/chat-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Interaction =
  | { kind: "answer"; value: string | string[] | boolean }
  | { kind: "decision"; decision: "confirm" | "cancel" }
  | { kind: "form_submit"; values: Record<string, unknown> }
  | { kind: "form_edit"; values: Record<string, unknown> };

type ChatRequestBody = {
  sessionId?: string;
  message?: string;
  interaction?: Interaction;
};

type ChatMessageRow = StoredMessage & {
  _id: unknown;
  meta?: unknown;
  createdAt?: Date;
};

async function loadRows(sessionId: string): Promise<ChatMessageRow[]> {
  return ChatMessage.find({ sessionId }).sort({ createdAt: 1, _id: 1 }).lean() as unknown as Promise<ChatMessageRow[]>;
}

function metaToolNames(meta: unknown): string[] {
  if (!meta || typeof meta !== "object") return [];
  const names = (meta as Record<string, unknown>).toolCalls;
  return Array.isArray(names) ? names.map((name) => String(name)) : [];
}

async function uiMessages(sessionId: string) {
  const rows = await ChatMessage.find({ sessionId, role: { $in: ["user", "assistant"] } })
    .sort({ createdAt: 1, _id: 1 })
    .lean();
  return rows.map((row) => ({
    id: String(row._id),
    role: row.role,
    content: row.role === "assistant"
      ? sanitizeAssistantContent(row.content ?? "", metaToolNames(row.meta))
      : row.content ?? "",
    meta: row.meta ?? null,
    createdAt: row.createdAt,
  }));
}

/** Attach render / reasoning / trace metadata to the newest assistant reply. */
async function annotateLastAssistant(sessionId: string, meta: Record<string, unknown>) {
  if (Object.keys(meta).length === 0) return;
  const last = await ChatMessage.findOne({ sessionId, role: "assistant" })
    .sort({ createdAt: -1, _id: -1 })
    .lean();
  if (!last) return;
  await ChatMessage.updateOne(
    { _id: last._id },
    { $set: { meta: { ...((last.meta as Record<string, unknown>) ?? {}), ...meta } } },
  );
}

/** Mark every unresolved tool call in a pending interaction as abandoned. */
async function abandonPending(sessionId: string, pending: PendingInteraction) {
  const ids = pending.kind === "question" || pending.kind === "form"
    ? [pending.toolCallId]
    : pending.actions.map((action) => action.toolCallId);
  for (const toolCallId of ids) {
    await ChatMessage.updateOne(
      { sessionId, role: "tool", toolCallId },
      { $set: { content: safeStringify({ status: "cancelled", reason: "The user moved on without answering." }), meta: { status: "cancelled" } } },
    );
  }
}

export async function POST(request: NextRequest) {
  return withErrorHandling(async () => {
    await connectDB();
    const actor = await requireApiAccess("chat.write");
    const ctx: ToolContext = { userId: actor.id, role: actor.role as ToolContext["role"] };
    const body = (await jsonBody(request)) as ChatRequestBody;

    if (!body.message && !body.interaction) {
      throw new AppError(400, "Provide a message or an interaction");
    }

    let session = body.sessionId
      ? await ChatSession.findOne({ _id: body.sessionId, userId: actor.id, role: actor.role })
      : null;
    if (body.sessionId && !session) throw new AppError(404, "Chat session not found");

    if (!session) {
      const title = (body.message ?? "New chat").trim().slice(0, 60) || "New chat";
      session = await ChatSession.create({ userId: actor.id, role: actor.role, title });
    }
    const sessionId = String(session._id);

    const pending = (session.pending ?? null) as PendingInteraction | null;
    const tools = [...getChatTools(ctx.role), ...getCompactModelTools(ctx.role)];
    const executed: Array<{ name: string; args: Record<string, unknown>; result: unknown; ok: boolean }> = [];
    const resolvedToolCalls: string[] = [];

    // Resolve a pending form / question / review before continuing the conversation.
    let resolvedPending = false;
    let skipGraph = false;
    let reply = "";
    let nextPending: PendingInteraction | null = null;

    if (pending && body.interaction) {
      resolvedPending = true;
      if (pending.kind === "form" && body.interaction.kind === "form_submit") {
        const validation = validateFormValues(pending.form, body.interaction.values ?? {});
        if (!validation.valid) {
          throw new AppError(400, Object.values(validation.errors)[0] ?? "Please check the form values");
        }
        const args = formValuesToArgs(pending.form, validation.values);
        const tool = pending.form.toolName ? tools.find((candidate) => candidate.name === pending.form!.toolName) : undefined;

        // The answers stay in the transcript so the agent has the full context
        // when it produces the final answer after confirmation.
        await ChatMessage.updateOne(
          { sessionId, role: "tool", toolCallId: pending.toolCallId },
          {
            $set: {
              name: "collect_form",
              content: safeStringify({ status: "submitted", title: pending.form.title, values: validation.values, toolArgs: args }),
              meta: { status: "form_submitted", values: validation.values },
            },
          },
          { upsert: true },
        );

        if (tool && tool.kind === "write") {
          const review: FormReview = {
            form: pending.form,
            values: validation.values,
            fields: formReviewFields(pending.form, validation.values),
          };
          nextPending = {
            kind: "actions",
            actions: [{
              id: pending.toolCallId,
              toolName: tool.name,
              toolCallId: pending.toolCallId,
              args,
              summary: describePendingAction(tool.name, args),
              review,
            }],
          };
          reply = `I've filled in the ${pending.form.title.toLowerCase()}. Please review the details below before I proceed.`;
          await ChatMessage.create({ sessionId, role: "assistant", content: reply });
          skipGraph = true;
        } else if (tool) {
          // A form for a read/query tool executes immediately and the agent answers.
          const payload = await tool.execute(args, ctx);
          await ChatMessage.updateOne(
            { sessionId, role: "tool", toolCallId: pending.toolCallId },
            { $set: { name: tool.name, content: safeStringify(payload), meta: { status: "executed" } } },
            { upsert: true },
          );
          resolvedToolCalls.push(tool.name);
        }
      } else if (pending.kind === "actions" && body.interaction.kind === "form_edit") {
        const action = pending.actions[0];
        const form = action?.review?.form;
        if (!form) throw new AppError(400, "This action has no editable form");
        const validation = validateFormValues(form, body.interaction.values ?? {});
        if (!validation.valid) {
          throw new AppError(400, Object.values(validation.errors)[0] ?? "Please check the form values");
        }
        const args = formValuesToArgs(form, validation.values);
        nextPending = {
          kind: "actions",
          actions: pending.actions.map((item) => ({
            ...item,
            args,
            summary: describePendingAction(item.toolName, args),
            review: { form, values: validation.values, fields: formReviewFields(form, validation.values) },
          })),
        };
        skipGraph = true;
      } else if (pending.kind === "question" && body.interaction.kind === "answer") {
        const answer = formatAnswer(pending.question, body.interaction.value);
        await ChatMessage.updateOne(
          { sessionId, role: "tool", toolCallId: pending.toolCallId },
          { $set: { content: safeStringify({ status: "answered", question: pending.question.prompt, answer }), meta: { status: "answered", answer } } },
        );
      } else if (pending.kind === "actions" && body.interaction.kind === "decision") {
        for (const action of pending.actions) {
          if (body.interaction.decision === "confirm") {
            const tool = tools.find((candidate) => candidate.name === action.toolName);
            let payload: unknown;
            let okFlag = true;
            try {
              if (!tool) throw new Error(`Tool ${action.toolName} is no longer available`);
              payload = await tool.execute(action.args, ctx);
              resolvedToolCalls.push(action.toolName);
            } catch (error) {
              okFlag = false;
              payload = { error: error instanceof Error ? error.message : String(error) };
            }
            executed.push({ name: action.toolName, args: action.args, result: payload, ok: okFlag });
            await ChatMessage.updateOne(
              { sessionId, role: "tool", toolCallId: action.toolCallId },
              {
                $set: {
                  content: safeStringify(okFlag ? { status: "confirmed", result: payload } : payload),
                  meta: { status: okFlag ? "confirmed" : "failed" },
                },
              },
            );
          } else {
            await ChatMessage.updateOne(
              { sessionId, role: "tool", toolCallId: action.toolCallId },
              { $set: { content: safeStringify({ status: "cancelled", reason: "The user declined this action." }), meta: { status: "cancelled" } } },
            );
          }
        }
      } else {
        throw new AppError(400, "This interaction does not match the pending request");
      }
      if (!skipGraph) await ChatSession.updateOne({ _id: sessionId }, { $unset: { pending: 1 } });
    } else if (pending) {
      // A brand-new message supersedes an unanswered form, question or confirmation.
      await abandonPending(sessionId, pending);
      await ChatSession.updateOne({ _id: sessionId }, { $unset: { pending: 1 } });
    }

    // Append the user's new message, if any.
    const hasNewMessage = Boolean(body.message && body.message.trim());
    if (hasNewMessage) {
      const text = body.message!.trim();
      await ChatMessage.create({ sessionId, role: "user", content: text });
      if (!session.title || session.title === "New chat") {
        await ChatSession.updateOne({ _id: sessionId }, { $set: { title: text.slice(0, 60) } });
      }
    }

    if (!hasNewMessage && !resolvedPending) {
      throw new AppError(400, "There is no pending question or confirmation to resolve");
    }

    let graphExecuted: typeof executed = [];

    if (!skipGraph) {
      const rows = await loadRows(sessionId);
      const history = rowsToMessages(rows);

      try {
        const result = await runChatTurn({ ctx, history, priorToolCalls: resolvedToolCalls });
        reply = result.reply;
        nextPending = result.pending;
        graphExecuted = result.executed;

        for (const message of result.newMessages) {
          const row = messageToRow(message);
          if (row.role === "tool") {
            await ChatMessage.create({
              sessionId,
              role: "tool",
              content: row.content,
              toolCallId: row.toolCallId,
              name: row.name,
            });
          } else {
            await ChatMessage.create({
              sessionId,
              role: row.role,
              content: row.content,
              toolCalls: row.toolCalls,
            });
          }
        }
        if (!reply && nextPending?.kind === "question") reply = nextPending.question.prompt;
        await annotateLastAssistant(sessionId, {
          ...(result.render ? { render: result.render } : {}),
          ...(result.reasoning ? { reasoning: result.reasoning } : {}),
          ...(result.toolCalls.length ? { toolCalls: result.toolCalls } : {}),
        });
      } catch (error) {
        if (error instanceof LLMNotConfiguredError) {
          reply = error.message;
          await ChatMessage.create({ sessionId, role: "assistant", content: reply });
        } else {
          throw error;
        }
      }
    }

    await ChatSession.updateOne(
      { _id: sessionId },
      nextPending ? { $set: { pending: nextPending, lastToolAt: new Date() } } : { $unset: { pending: 1 }, $set: { lastToolAt: new Date() } },
    );

    return ok({
      sessionId,
      reply,
      pending: nextPending,
      executed: [...executed, ...graphExecuted].map((item) => ({ name: item.name, ok: item.ok })),
      messages: await uiMessages(sessionId),
    });
  });
}
