import {
  BaseChatModel,
  type BaseChatModelCallOptions,
  type BaseChatModelParams,
  type BindToolsInput,
} from "@langchain/core/language_models/chat_models";
import type { CallbackManagerForLLMRun } from "@langchain/core/callbacks/manager";
import {
  AIMessage,
  AIMessageChunk,
  type BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
  type ToolCall,
} from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";
import { convertToOpenAITool } from "@langchain/core/utils/function_calling";
import { SarvamAIClient, SarvamAIError, type SarvamAI } from "sarvamai";

export type SarvamReasoningEffort = NonNullable<SarvamAI.ChatCompletionsRequest["reasoning_effort"]> | "low" | "medium" | "high";

export interface ChatSarvamInput extends BaseChatModelParams {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: SarvamReasoningEffort;
}

export type ChatSarvamCallOptions = BaseChatModelCallOptions & {
  tools?: ReturnType<typeof convertToOpenAITool>[];
  maxTokens?: number;
  max_tokens?: number;
  temperature?: number;
  reasoningEffort?: SarvamReasoningEffort;
  reasoning_effort?: SarvamReasoningEffort;
};

// Pin `stream: false` so the SDK picks its non-streaming response overload.
type SarvamChatRequest = Omit<SarvamAI.ChatCompletionsRequest, "stream"> & { stream?: false };
type SarvamChatMessage = SarvamChatRequest["messages"][number];

function messageText(content: BaseMessage["content"]): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) {
          return String((part as { text?: unknown }).text ?? "");
        }
        return "";
      })
      .join("");
  }
  return String(content ?? "");
}

/** Convert LangChain messages to the exact message shape expected by `client.chat.completions`. */
function toSarvamMessages(messages: BaseMessage[]): SarvamChatMessage[] {
  const out: SarvamChatMessage[] = [];
  for (const msg of messages) {
    const text = messageText(msg.content);
    if (msg instanceof SystemMessage) {
      out.push({ role: "system", content: text });
      continue;
    }
    if (msg instanceof HumanMessage) {
      out.push({ role: "user", content: text });
      continue;
    }
    if (msg instanceof AIMessage) {
      const calls = msg.tool_calls ?? [];
      if (calls.length > 0) {
        out.push({
          role: "assistant",
          content: text || undefined,
          tool_calls: calls.map((call, index) => ({
            id: call.id ?? `call_${index}`,
            type: "function" as const,
            function: {
              name: call.name,
              arguments: JSON.stringify(call.args ?? {}),
            },
          })),
        });
      } else {
        out.push({ role: "assistant", content: text });
      }
      continue;
    }
    if (msg instanceof ToolMessage) {
      // The SDK's tool message supports only content + tool_call_id; `name` is rejected upstream.
      out.push({ role: "tool", content: text, tool_call_id: String(msg.tool_call_id) });
      continue;
    }
    out.push({ role: "user", content: text });
  }
  return out;
}

/** Normalize SDK errors so the existing retry/fallback logic can inspect status and code. */
function normalizeSarvamError(error: unknown): unknown {
  if (!(error instanceof SarvamAIError)) return error;
  const wrapped = new Error(error.message) as Error & {
    status?: number;
    code?: string;
    error?: unknown;
  };
  wrapped.status = error.statusCode;
  wrapped.error = error.body;

  const body = error.body;
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    const direct = record.code ?? record.error_code;
    if (typeof direct === "string") wrapped.code = direct;
    const nested = record.error;
    if (!wrapped.code && nested && typeof nested === "object") {
      const nestedRecord = nested as Record<string, unknown>;
      if (typeof nestedRecord.code === "string") wrapped.code = nestedRecord.code;
    }
  }
  return wrapped;
}

/**
 * LangChain chat model backed by the official Sarvam AI SDK.
 * Uses `client.chat.completions({ messages, model, temperature, max_tokens, ... })`
 * so tool calling and reasoning follow Sarvam's supported request shape.
 */
export class ChatSarvam extends BaseChatModel<ChatSarvamCallOptions, AIMessageChunk> {
  static lc_name() {
    return "ChatSarvam";
  }

  apiKey: string;
  baseUrl: string;
  model: string;
  temperature: number;
  maxTokens?: number;
  reasoningEffort?: SarvamReasoningEffort;
  private readonly client: SarvamAIClient;

  constructor(fields: ChatSarvamInput) {
    super(fields);
    if (!fields.apiKey) {
      throw new Error("NEXT_SARVAM_API_KEY (or SARVAM_API_KEY) is required to initialize ChatSarvam.");
    }
    this.apiKey = fields.apiKey;
    // The SDK appends `/v1/chat/completions`, so accept legacy /v1 and /v2 config values
    // without producing a doubled path.
    this.baseUrl = (fields.baseUrl || "https://api.sarvam.ai")
      .replace(/\/+$/, "")
      .replace(/\/(v1|v2)$/i, "");
    this.model = fields.model || "sarvam-105b";
    this.temperature = fields.temperature ?? 0.2;
    this.maxTokens = fields.maxTokens;
    this.reasoningEffort = fields.reasoningEffort;
    this.client = new SarvamAIClient({
      apiSubscriptionKey: this.apiKey,
      baseUrl: this.baseUrl,
      maxRetries: 0,
    });
  }

  _llmType(): string {
    return "sarvam";
  }

  get callKeys(): string[] {
    return [
      ...super.callKeys,
      "tools",
      "tool_choice",
      "maxTokens",
      "max_tokens",
      "temperature",
      "reasoningEffort",
      "reasoning_effort",
    ];
  }

  bindTools(tools: BindToolsInput[], kwargs?: Partial<ChatSarvamCallOptions>) {
    return this.withConfig({
      tools: tools.map((tool) => convertToOpenAITool(tool)) as ChatSarvamCallOptions["tools"],
      ...(kwargs ?? {}),
    } as Partial<ChatSarvamCallOptions>);
  }

  invocationParams(options?: this["ParsedCallOptions"]): Omit<SarvamChatRequest, "messages"> {
    const tools = options?.tools;
    const maxTokens = options?.max_tokens ?? options?.maxTokens ?? this.maxTokens;
    const temperature = options?.temperature ?? this.temperature;
    const reasoningEffort = options?.reasoning_effort ?? options?.reasoningEffort ?? this.reasoningEffort;
    const toolChoice = options?.tool_choice;

    return {
      model: this.model as SarvamAI.SarvamModelIds,
      temperature,
      ...(typeof maxTokens === "number" && Number.isFinite(maxTokens) ? { max_tokens: maxTokens } : {}),
      ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
      ...(tools?.length
        ? {
            tools: tools as unknown as SarvamAI.ChatCompletionTool[],
            tool_choice: (toolChoice as SarvamAI.ToolChoiceOption | undefined) ?? "auto",
          }
        : {}),
    };
  }

  async _generate(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
    _runManager?: CallbackManagerForLLMRun,
  ): Promise<ChatResult> {
    const request: SarvamChatRequest = {
      ...this.invocationParams(options),
      messages: toSarvamMessages(messages),
      stream: false,
    };

    let response: SarvamAI.CreateChatCompletionResponse;
    try {
      response = await this.client.chat.completions(request, {
        abortSignal: options?.signal,
      });
    } catch (error) {
      throw normalizeSarvamError(error);
    }

    const choice = response.choices?.[0];
    const message = choice?.message;
    const content = typeof message?.content === "string" ? message.content : "";

    const parsedToolCalls: ToolCall[] = [];
    for (const [index, rawCall] of (message?.tool_calls ?? []).entries()) {
      const fnName = rawCall?.function?.name;
      if (!fnName) continue;
      const rawArgs = rawCall.function.arguments;
      let args: Record<string, unknown> = {};
      if (typeof rawArgs === "string" && rawArgs.trim()) {
        try {
          args = JSON.parse(rawArgs) as Record<string, unknown>;
        } catch {
          const parseError = new Error("Failed to parse tool call arguments as JSON") as Error & {
            status?: number;
            code?: string;
            error?: unknown;
          };
          parseError.status = 400;
          parseError.code = "tool_use_failed";
          parseError.error = { error: { code: "tool_use_failed", message: parseError.message } };
          throw parseError;
        }
      }
      parsedToolCalls.push({
        id: rawCall.id ?? `${fnName}-${index}`,
        name: fnName,
        args,
        type: "tool_call",
      });
    }

    const reasoning = message?.reasoning_content ?? "";
    const usage = response.usage;
    const usageMetadata = usage
      ? {
          input_tokens: usage.prompt_tokens ?? 0,
          output_tokens: usage.completion_tokens ?? 0,
          total_tokens: usage.total_tokens ?? (usage.prompt_tokens ?? 0) + (usage.completion_tokens ?? 0),
        }
      : undefined;

    const aiChunk = new AIMessageChunk({
      content,
      tool_calls: parsedToolCalls.length ? parsedToolCalls : undefined,
      additional_kwargs: reasoning ? { reasoning_content: reasoning } : {},
      usage_metadata: usageMetadata,
    });

    return {
      generations: [
        {
          text: content,
          message: aiChunk,
          generationInfo: {
            finish_reason: choice?.finish_reason ?? null,
            model_name: response.model ?? this.model,
          },
        },
      ],
      llmOutput: usage
        ? {
            tokenUsage: {
              promptTokens: usage.prompt_tokens ?? 0,
              completionTokens: usage.completion_tokens ?? 0,
              totalTokens: usage.total_tokens ?? 0,
            },
          }
        : undefined,
    };
  }
}
