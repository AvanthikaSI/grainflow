import {
  AIMessage,
  type BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages";
import { Annotation, END, START, StateGraph, messagesStateReducer } from "@langchain/langgraph";
import type { Role } from "@/src/lib/rbac";
import { AppError } from "@/src/lib/apiError";
import {
  bindModelTools,
  buildSystemPrompt,
  getChatModel,
  getMissingKeyMessage,
  getProviderTokenBudget,
} from "@/src/lib/llm";
import {
  describePendingAction,
  getChatTools,
  getCompactModelTools,
  type ChatQuestion,
  type ChatQuestionOption,
  type ChatTool,
  type ToolContext,
} from "@/src/lib/chat-tools";
import { normalizeRenderBlock, sanitizeAssistantContent, type RenderBlock } from "@/src/lib/chat-render";
import { normalizeFormSchema, type FormSchema, type FormReview } from "@/src/lib/chat-form";

export type ToolExecution = {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
  ok: boolean;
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
  | { kind: "question"; question: ChatQuestion; toolCallId: string }
  | { kind: "form"; toolCallId: string; form: FormSchema }
  | { kind: "actions"; actions: PendingAction[] };

export type StoredToolCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
};

export type StoredMessage = {
  role: string;
  content: string;
  toolCalls?: unknown;
  toolCallId?: string | null;
  name?: string | null;
};

const MAX_HISTORY = 16;
const MAX_HISTORY_CHARS = 5500;
const MAX_TOOL_RESULT_CHARS = 2200;

function messageCharCount(message: BaseMessage): number {
  const raw = typeof message.content === "string" ? message.content : JSON.stringify(message.content ?? "");
  const calls = message instanceof AIMessage && message.tool_calls?.length ? JSON.stringify(message.tool_calls) : "";
  return raw.length + calls.length;
}

/** Trim older tool payloads and whole turns while keeping human-first order and tool-call pairs valid. */
export function compactMessagesForBudget(messages: BaseMessage[], maxChars = MAX_HISTORY_CHARS): BaseMessage[] {
  const totalChars = (items: BaseMessage[]) => items.reduce((sum, item) => sum + messageCharCount(item), 0);
  if (totalChars(messages) <= maxChars) return messages;

  const lastHumanIdx = messages.map((m) => m instanceof HumanMessage).lastIndexOf(true);
  let next = messages.map((message, index) => {
    if (lastHumanIdx >= 0 && index >= lastHumanIdx) return message;
    if (message instanceof ToolMessage) {
      return new ToolMessage({
        content: "[earlier tool result omitted]",
        tool_call_id: message.tool_call_id,
        name: message.name,
      });
    }
    if (message instanceof AIMessage && typeof message.content === "string" && message.content.length > 420) {
      return new AIMessage({
        content: `${message.content.slice(0, 420)}…`,
        tool_calls: message.tool_calls,
      });
    }
    return message;
  });

  while (totalChars(next) > maxChars) {
    const nextTurn = next.findIndex((item, idx) => idx > 0 && item instanceof HumanMessage);
    if (nextTurn === -1) break;
    next = next.slice(nextTurn);
  }

  if (totalChars(next) > maxChars) {
    next = next.map((message) => {
      if (message instanceof ToolMessage && typeof message.content === "string" && message.content.length > 700) {
        return new ToolMessage({
          content: `${message.content.slice(0, 700)}\n...[truncated]`,
          tool_call_id: message.tool_call_id,
          name: message.name,
        });
      }
      return message;
    });
  }

  return next;
}

export function isPayloadOrRateLimitError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return /rate_limit_exceeded|request too large|tokens per minute|tpm/i.test(String(error ?? ""));
  }
  const obj = error as { status?: unknown; code?: unknown; message?: unknown; error?: { code?: unknown; error?: { code?: unknown; message?: unknown } } };
  if (obj.status === 413 || obj.status === 429) return true;
  if (obj.code === "rate_limit_exceeded" || obj.error?.code === "rate_limit_exceeded" || obj.error?.error?.code === "rate_limit_exceeded") {
    return true;
  }
  const msg = String(obj.message ?? obj.error?.error?.message ?? "");
  return /rate_limit_exceeded|request too large|tokens per minute|\btpm\b|status:\s*413|status:\s*429/i.test(msg);
}

export function isToolUseFailedError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return /tool_use_failed|failed to parse tool call arguments|tool call validation failed/i.test(String(error ?? ""));
  }
  const obj = error as { status?: unknown; code?: unknown; message?: unknown; error?: { code?: unknown; error?: { code?: unknown; message?: unknown } } };
  if (obj.code === "tool_use_failed" || obj.error?.code === "tool_use_failed" || obj.error?.error?.code === "tool_use_failed") {
    return true;
  }
  const msg = String(obj.message ?? obj.error?.error?.message ?? "");
  if (obj.status === 400 && /tool|json|arguments|function/i.test(msg)) return true;
  return /tool_use_failed|failed to parse tool call arguments|tool call validation failed/i.test(msg);
}

function toPlainTextMessages(messages: BaseMessage[]): BaseMessage[] {
  const plain: BaseMessage[] = [];
  for (const msg of messages) {
    if (msg instanceof HumanMessage) {
      plain.push(msg);
    } else if (msg instanceof AIMessage) {
      const text = textOf(msg).trim();
      if (text) plain.push(new AIMessage(text));
    } else if (msg instanceof ToolMessage) {
      const raw = typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content ?? "");
      const clipped = raw.length > 1600 ? `${raw.slice(0, 1600)}…` : raw;
      plain.push(new HumanMessage(`[Tool result from ${msg.name ?? "tool"}]: ${clipped}`));
    }
  }
  return plain.length ? plain : messages.slice(-1);
}

export class LLMNotConfiguredError extends Error {
  constructor() {
    super(getMissingKeyMessage());
    this.name = "LLMNotConfiguredError";
  }
}

/** A JSON stringifier that survives Mongoose documents, ObjectIds, shared refs and cycles. */
export function safeStringify(value: unknown, maxChars = MAX_TOOL_RESULT_CHARS) {
  const stack: object[] = [];
  let json: string;
  try {
    json = JSON.stringify(value, function (key, item) {
      if (typeof item === "bigint") return item.toString();
      if (!item || typeof item !== "object") return item;
      if (key === "") {
        stack.length = 0;
      } else {
        const parentPos = stack.indexOf(this as object);
        if (parentPos !== -1) stack.length = parentPos + 1;
      }
      if (stack.includes(item as object)) return "[circular]";
      stack.push(item as object);
      return item;
    });
  } catch {
    json = String(value);
  }
  if (json === undefined) json = "null";
  return json.length > maxChars ? `${json.slice(0, maxChars)}…[truncated]` : json;
}

function textOf(message: BaseMessage) {
  if (typeof message.content === "string") return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) return String((part as { text?: unknown }).text ?? "");
        return "";
      })
      .join("");
  }
  return "";
}

function toStoredToolCalls(message: AIMessage): StoredToolCall[] {
  return (message.tool_calls ?? []).map((call, index) => ({
    id: call.id ?? `${call.name}-${index}`,
    name: call.name,
    args: (call.args ?? {}) as Record<string, unknown>,
  }));
}

/** Convert persisted chat rows into LangChain messages, trimming to a safe window. */
export function rowsToMessages(rows: StoredMessage[]): BaseMessage[] {
  const budget = getProviderTokenBudget();
  const maxRows = budget.tpmLimit >= 131_072 ? 60 : MAX_HISTORY;
  const window = rows.length > maxRows ? rows.slice(-maxRows) : rows;
  const firstHuman = window.findIndex((row) => row.role === "user");
  if (firstHuman === -1) return [];
  const messages: BaseMessage[] = [];
  for (const row of window.slice(firstHuman)) {
    if (row.role === "user") {
      messages.push(new HumanMessage(row.content ?? ""));
      continue;
    }
    if (row.role === "assistant") {
      const toolCalls = Array.isArray(row.toolCalls) ? (row.toolCalls as StoredToolCall[]) : [];
      messages.push(
        new AIMessage({
          content: sanitizeAssistantContent(row.content ?? "", toolCalls.map((call) => call.name)),
          tool_calls: toolCalls.length
            ? toolCalls.map((call) => ({ id: call.id, name: call.name, args: call.args ?? {}, type: "tool_call" as const }))
            : undefined,
        }),
      );
      continue;
    }
    if (row.role === "tool") {
      if (!row.toolCallId) continue;
      messages.push(
        new ToolMessage({
          content: row.content ?? "",
          tool_call_id: row.toolCallId,
          name: row.name ?? undefined,
        }),
      );
      continue;
    }
    if (row.role === "system") messages.push(new SystemMessage(row.content ?? ""));
  }
  return compactMessagesForBudget(messages, budget.historyCharBudget);
}

/** Turn a stored AIMessage / ToolMessage back into a database row. */
export function messageToRow(message: BaseMessage): StoredMessage {
  if (message instanceof AIMessage) {
    const toolCalls = toStoredToolCalls(message);
    return {
      role: "assistant",
      content: textOf(message),
      toolCalls: toolCalls.length ? toolCalls : undefined,
    };
  }
  if (message instanceof ToolMessage) {
    return {
      role: "tool",
      content: textOf(message),
      toolCallId: message.tool_call_id,
      name: typeof message.name === "string" ? message.name : undefined,
    };
  }
  if (message instanceof HumanMessage) return { role: "user", content: textOf(message) };
  return { role: "system", content: textOf(message) };
}

function normalizeOptions(value: unknown): ChatQuestionOption[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const options = value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item) => ({
      value: String(item.value ?? ""),
      label: String(item.label ?? item.value ?? ""),
      description: item.description ? String(item.description) : undefined,
    }))
    .filter((option) => option.value.length > 0);
  return options.length ? options : undefined;
}

function normalizeQuestion(args: Record<string, unknown>, toolCallId: string): ChatQuestion {
  const type = ["text", "single_choice", "multi_choice", "confirm"].includes(String(args.type))
    ? (args.type as ChatQuestion["type"])
    : "text";
  const fallbackConfirm: ChatQuestionOption[] = [
    { value: "yes", label: "Yes, proceed" },
    { value: "no", label: "No, cancel" },
  ];
  const options = normalizeOptions(args.options) ?? (type === "confirm" ? fallbackConfirm : undefined);
  return {
    id: toolCallId,
    type,
    prompt: String(args.question ?? "Could you provide more detail?"),
    options,
    allowOther: Boolean(args.allowOther),
    placeholder: args.placeholder ? String(args.placeholder) : undefined,
  };
}

/** Human readable answer used when the user replies to a structured question. */
export function formatAnswer(question: ChatQuestion, value: unknown) {
  if (Array.isArray(value)) {
    const chosen = value.map((item) => {
      const match = question.options?.find((option) => option.value === item);
      return match?.label ?? String(item);
    });
    return chosen.length ? chosen.join(", ") : "(no selection)";
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (value === null || value === undefined || value === "") return "(no answer)";
  const text = String(value);
  const match = question.options?.find((option) => option.value === text);
  return match?.label ?? text;
}

export type ChatTurnInput = {
  ctx: ToolContext;
  history: BaseMessage[];
  tools?: ChatTool[];
  /** Tool names executed before this turn (e.g. a confirmed action from a resumed turn). */
  priorToolCalls?: string[];
};

export type ChatTurnResult = {
  reply: string;
  newMessages: BaseMessage[];
  pending: PendingInteraction | null;
  executed: ToolExecution[];
  render: RenderBlock | null;
  form: FormSchema | null;
  reasoning: string;
  toolCalls: string[];
};

const ChatState = Annotation.Root({
  messages: Annotation<BaseMessage[]>({ reducer: messagesStateReducer, default: () => [] }),
  pendingActions: Annotation<PendingAction[]>({ reducer: (_left, right) => right, default: () => [] }),
  pendingQuestion: Annotation<ChatQuestion | null>({ reducer: (_left, right) => right, default: () => null }),
  reply: Annotation<string>({ reducer: (_left, right) => right, default: () => "" }),
  executed: Annotation<ToolExecution[]>({ reducer: (left, right) => left.concat(right), default: () => [] }),
  render: Annotation<RenderBlock | null>({ reducer: (left, right) => right ?? left, default: () => null }),
  pendingForm: Annotation<FormSchema | null>({ reducer: (left, right) => right ?? left, default: () => null }),
  reasoning: Annotation<string>({
    reducer: (left, right) => (right ? (left ? `${left}\n${right}` : right) : left),
    default: () => "",
  }),
  toolCalls: Annotation<string[]>({ reducer: (left, right) => left.concat(right), default: () => [] }),
});

function stringValue(value: unknown) {
  return typeof value === "string" ? value : value === null || value === undefined ? "" : String(value);
}

/** Groq's reasoning models expose chain-of-thought outside the visible answer. */
export function extractReasoning(message: AIMessage) {
  const extra = message.additional_kwargs as Record<string, unknown> | undefined;
  const direct = extra?.reasoning_content ?? extra?.reasoning ?? extra?.reasoningContent;
  if (stringValue(direct).trim()) return stringValue(direct).trim();
  const parts = Array.isArray(message.content) ? message.content : [];
  return parts
    .map((part) => {
      if (!part || typeof part !== "object") return "";
      const record = part as Record<string, unknown>;
      return record.type === "reasoning" ? stringValue(record.reasoning ?? record.content ?? record.text) : "";
    })
    .filter((part) => part.trim())
    .join("\n")
    .trim();
}

/**
 * Runs one assistant turn through a LangGraph agent ⇄ tools loop.
 *
 * Read tools execute inline. Write tools are never executed here: they are
 * surfaced as `pendingActions` so the UI can ask the user to confirm. The same
 * applies to `ask_user`, which is surfaced as `pendingQuestion`.
 */
export async function runChatTurn({ ctx, history, tools, priorToolCalls = [] }: ChatTurnInput): Promise<ChatTurnResult> {
  const model = getChatModel();
  if (!model) throw new LLMNotConfiguredError();

  const lastHuman = [...history].reverse().find((message) => message instanceof HumanMessage);
  const intentText = lastHuman ? textOf(lastHuman) : "";
  const modelTools = tools ?? getCompactModelTools(ctx.role, intentText);
  const execTools = tools ?? [...getChatTools(ctx.role), ...modelTools];
  const toolByName = new Map(execTools.map((item) => [item.name, item]));
  const toolDefinitions = modelTools.map((item) => ({
    type: "function" as const,
    function: {
      name: item.name,
      description: item.description,
      parameters: item.parameters,
    },
  }));
  const systemPrompt = buildSystemPrompt(ctx.role as Role, modelTools.map((item) => item.name));

  const invokeModel = async (
    llm: ReturnType<typeof getChatModel>,
    msgs: BaseMessage[],
    extraSystem = "",
    withTools = true,
  ) => {
    if (!llm) throw new LLMNotConfiguredError();
    const runnable = bindModelTools(llm, withTools ? toolDefinitions : []);
    const prompt = extraSystem ? `${systemPrompt}\n${extraSystem}` : systemPrompt;
    return runnable.invoke([new SystemMessage(prompt), ...msgs]);
  };

  const budget = getProviderTokenBudget();

  const agentNode = async (state: typeof ChatState.State) => {
    const budgetMessages = compactMessagesForBudget(state.messages, budget.historyCharBudget);
    const recoverToolUseFailure = async (msgs: BaseMessage[]) => {
      try {
        const retryToolsModel = getChatModel({
          maxTokens: Math.min(2800, budget.maxCompletionTokens),
          maxRetries: 0,
          reasoningEffort: "low",
        });
        return await invokeModel(
          retryToolsModel,
          msgs,
          "Previous tool call failed JSON parsing (likely too large). Keep any `present_data` call under 6 compact rows, or respond concisely in plain markdown without calling a tool.",
          true,
        );
      } catch (innerError) {
        if (isPayloadOrRateLimitError(innerError)) {
          throw new AppError(429, "The assistant hit the provider's per-minute token limit. Wait a few seconds and try again.");
        }
        const plainModel = getChatModel({
          maxTokens: Math.min(1800, budget.maxCompletionTokens),
          maxRetries: 0,
          reasoningEffort: "low",
        });
        return invokeModel(
          plainModel,
          toPlainTextMessages(msgs),
          "Respond directly in concise markdown using the verified tool data provided above. Do not call tools.",
          false,
        );
      }
    };

    let response: AIMessage;
    try {
      response = await invokeModel(model, budgetMessages);
    } catch (error) {
      if (isToolUseFailedError(error)) {
        try {
          response = await recoverToolUseFailure(budgetMessages);
        } catch (fallbackError) {
          if (fallbackError instanceof AppError || fallbackError instanceof LLMNotConfiguredError) throw fallbackError;
          if (isPayloadOrRateLimitError(fallbackError)) {
            throw new AppError(429, "The assistant hit the provider's per-minute token limit. Wait a few seconds and try again.");
          }
          console.error("[chat-agent] tool-use fallback failed:", fallbackError);
          throw new AppError(502, "The assistant could not format its tool response. Please try asking again.");
        }
      } else if (isPayloadOrRateLimitError(error)) {
        const lastHumanIdx = state.messages.map((message) => message instanceof HumanMessage).lastIndexOf(true);
        const minimalBase = lastHumanIdx >= 0 ? state.messages.slice(lastHumanIdx) : state.messages.slice(-1);
        const minimal = compactMessagesForBudget(minimalBase, 2400);
        try {
          const retryModel = getChatModel({
            maxTokens: Math.min(1200, budget.effectiveMaxTokens),
            maxRetries: 0,
            reasoningEffort: "low",
          });
          response = await invokeModel(retryModel, minimal);
        } catch (retryError) {
          if (isToolUseFailedError(retryError)) {
            response = await recoverToolUseFailure(minimal);
          } else if (isPayloadOrRateLimitError(retryError)) {
            throw new AppError(429, "The assistant hit the provider's per-minute token limit. Wait a few seconds and try again.");
          } else {
            console.error("[chat-agent] rate-limit retry failed:", retryError);
            throw new AppError(502, "The assistant provider returned an error while retrying. Please try again.");
          }
        }
      } else {
        if (error instanceof AppError || error instanceof LLMNotConfiguredError) throw error;
        const upstream = error as { status?: unknown; code?: unknown; error?: { error?: { code?: unknown; message?: unknown } } };
        const status = typeof upstream?.status === "number" ? upstream.status : undefined;
        const code = String(upstream?.code ?? upstream?.error?.error?.code ?? "");
        if (status === 402 || code === "insufficient_quota_error") {
          throw new AppError(402, "The active AI provider has no remaining credits. Add credits or switch PROVIDER in .env.local.");
        }
        if (status === 401 || status === 403) {
          throw new AppError(502, "Authentication failed for the active AI provider. Check the API key in .env.local.");
        }
        console.error("[chat-agent] upstream LLM error:", error);
        throw new AppError(502, "The assistant provider returned an error. Wait a moment and try again.");
      }
    }
    // A tool-calling turn's text is often the model's plan, not the user answer.
    // Keep it out of the visible reply and persisted history; the trace panel still
    // shows reasoning and tool names from the metadata captured below.
    const reasoning = extractReasoning(response);
    const hasToolCalls = Boolean(response.tool_calls?.length);
    const reply = hasToolCalls
      ? ""
      : sanitizeAssistantContent(textOf(response), response.tool_calls?.map((call) => call.name));
    if (hasToolCalls) response.content = "";
    return { messages: [response], reply, reasoning };
  };

  const toolsNode = async (state: typeof ChatState.State) => {
    const last = state.messages[state.messages.length - 1];
    if (!(last instanceof AIMessage) || !last.tool_calls?.length) return {};

    const toolMessages: BaseMessage[] = [];
    const pendingActions: PendingAction[] = [];
    const executed: ToolExecution[] = [];
    const toolCalls: string[] = [];
    let pendingQuestion: ChatQuestion | null = null;
    let renderBlock: RenderBlock | null = null;
    let form: FormSchema | null = null;

    for (const [index, call] of last.tool_calls.entries()) {
      const toolCallId = call.id ?? `${call.name}-${index}`;
      const args = (call.args ?? {}) as Record<string, unknown>;
      toolCalls.push(call.name);

      if (call.name === "present_data") {
        renderBlock = normalizeRenderBlock(args);
        toolMessages.push(
          new ToolMessage({
            content: safeStringify({ status: "presented", component: renderBlock?.component ?? "text" }),
            tool_call_id: toolCallId,
            name: call.name,
          }),
        );
        continue;
      }

      if (call.name === "collect_form") {
        form = normalizeFormSchema(args, toolCallId);
        toolMessages.push(
          new ToolMessage({
            content: safeStringify({ status: "awaiting_form", title: form?.title ?? "" }),
            tool_call_id: toolCallId,
            name: call.name,
          }),
        );
        continue;
      }

      if (call.name === "ask_user") {
        const question = normalizeQuestion(args, toolCallId);
        pendingQuestion = question;
        toolMessages.push(
          new ToolMessage({
            content: safeStringify({ status: "awaiting_answer", question }),
            tool_call_id: toolCallId,
            name: call.name,
          }),
        );
        continue;
      }

      const definition = toolByName.get(call.name);
      if (!definition) {
        toolMessages.push(
          new ToolMessage({
            content: safeStringify({ error: `Unknown tool: ${call.name}` }),
            tool_call_id: toolCallId,
            name: call.name,
          }),
        );
        continue;
      }

      if (definition.kind === "write") {
        pendingActions.push({
          id: toolCallId,
          toolName: call.name,
          toolCallId,
          args,
          summary: describePendingAction(call.name, args),
        });
        toolMessages.push(
          new ToolMessage({
            content: safeStringify({
              status: "awaiting_confirmation",
              actionId: toolCallId,
              summary: describePendingAction(call.name, args),
            }),
            tool_call_id: toolCallId,
            name: call.name,
          }),
        );
        continue;
      }

      try {
        const result = await definition.execute(args, ctx);
        executed.push({ name: call.name, args, result, ok: true });
        toolMessages.push(
          new ToolMessage({ content: safeStringify(result), tool_call_id: toolCallId, name: call.name }),
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        executed.push({ name: call.name, args, result: { error: message }, ok: false });
        toolMessages.push(
          new ToolMessage({
            content: safeStringify({ error: message }),
            tool_call_id: toolCallId,
            name: call.name,
          }),
        );
      }
    }

    let reply = state.reply;
    if (form && !reply.trim()) reply = form.description ?? `Please fill in the ${form.title.toLowerCase()}.`;
    if (pendingQuestion && !reply.trim()) reply = (pendingQuestion as ChatQuestion).prompt;
    if (pendingActions.length && !reply.trim()) {
      reply = `I've prepared ${pendingActions.length} change${pendingActions.length === 1 ? "" : "s"}. Please review and confirm.`;
    }
    if (renderBlock && !reply.trim()) {
      reply = renderBlock.subtitle?.trim() || renderBlock.title?.trim() || "Here are the details.";
    }

    return {
      messages: toolMessages,
      pendingActions,
      pendingQuestion,
      reply,
      executed,
      render: renderBlock,
      pendingForm: form,
      toolCalls,
    };
  };

  const graph = new StateGraph(ChatState)
    .addNode("agent", agentNode)
    .addNode("tools", toolsNode)
    .addEdge(START, "agent")
    .addConditionalEdges("agent", (state) => {
      const last = state.messages[state.messages.length - 1];
      if (last instanceof AIMessage && last.tool_calls?.length) return "tools";
      return END;
    }, ["tools", END])
    .addConditionalEdges("tools", (state) => {
      if (state.pendingActions.length || state.pendingQuestion || state.pendingForm) return END;
      const lastAi = [...state.messages].reverse().find((message) => message instanceof AIMessage);
      if (state.render && lastAi instanceof AIMessage && lastAi.tool_calls?.every((call) => call.name === "present_data")) {
        return END;
      }
      return "agent";
    }, ["agent", END])
    .compile();

  const result = await graph.invoke(
    { messages: history, toolCalls: [...priorToolCalls] },
    { recursionLimit: 14 },
  );
  const newMessages = result.messages.slice(history.length);
  const pending: PendingInteraction | null = result.pendingForm
    ? { kind: "form", toolCallId: result.pendingForm.id, form: result.pendingForm }
    : result.pendingQuestion
      ? { kind: "question", question: result.pendingQuestion, toolCallId: result.pendingQuestion.id }
      : result.pendingActions.length
        ? { kind: "actions", actions: result.pendingActions }
        : null;

  return {
    reply: result.reply || "",
    newMessages,
    pending,
    executed: result.executed,
    render: result.render,
    form: result.pendingForm,
    reasoning: result.reasoning,
    toolCalls: [...priorToolCalls, ...result.toolCalls],
  };
}
