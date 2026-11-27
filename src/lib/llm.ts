import type { BaseLanguageModelInput } from "@langchain/core/language_models/base";
import type { BaseChatModelCallOptions, BindToolsInput } from "@langchain/core/language_models/chat_models";
import type { AIMessageChunk } from "@langchain/core/messages";
import type { Runnable } from "@langchain/core/runnables";
import { ChatGroq } from "@langchain/groq";
import type { Role } from "@/src/lib/rbac";
import { ChatSarvam, type SarvamReasoningEffort } from "@/src/lib/sarvam";

export type LLMProvider = "groq" | "sarvam";

export const GROQ_DEFAULT_MODEL = "openai/gpt-oss-120b";
export const GROQ_MAX_CONTEXT_TOKENS = 131_072;
export const GROQ_MAX_COMPLETION_TOKENS = 65_536;

export const SARVAM_DEFAULT_MODEL = "sarvam-105b";
// The official Sarvam SDK appends `/v1/chat/completions` to this base URL.
export const SARVAM_DEFAULT_BASE_URL = "https://api.sarvam.ai";
export const SARVAM_MAX_CONTEXT_TOKENS = 131_072;
export const SARVAM_DEFAULT_MAX_TOKENS = 4096;

export type ChatModelClient = ChatGroq | ChatSarvam;

export type GroqTokenBudget = {
  contextWindow: number;
  maxCompletionTokens: number;
  tpmLimit: number;
  effectiveMaxTokens: number;
  historyCharBudget: number;
  reasoningEffort: "low" | "medium" | "high";
};

export function getLLMProvider(): LLMProvider {
  const raw = process.env.PROVIDER?.trim().toLowerCase();
  if (!raw || raw === "groq") return "groq";
  if (raw === "sarvam") return "sarvam";
  throw new Error(`Unsupported PROVIDER "${process.env.PROVIDER}". Expected "groq" or "sarvam".`);
}

/**
 * Computes effective prompt/completion token limits for Groq (`openai/gpt-oss-120b`):
 * - Honors 131,072 context / 65,536 completion bounds
 * - Enforces `GROQ_TPM_LIMIT` headroom (default 8,000 on-demand tier) so single requests
 *   never exceed org TPM (413) while still giving enough output room (~2,400 tokens)
 *   for complete tool-call JSON without mid-stream truncation (400 tool_use_failed).
 */
export function getGroqTokenBudget(): GroqTokenBudget {
  const rawContext = Number(process.env.GROQ_CONTEXT_WINDOW ?? GROQ_MAX_CONTEXT_TOKENS);
  const contextWindow = Number.isFinite(rawContext) && rawContext > 0
    ? Math.min(rawContext, GROQ_MAX_CONTEXT_TOKENS)
    : GROQ_MAX_CONTEXT_TOKENS;

  const rawMaxTokens = Number(process.env.GROQ_MAX_TOKENS ?? GROQ_MAX_COMPLETION_TOKENS);
  const maxCompletionTokens = Number.isFinite(rawMaxTokens) && rawMaxTokens > 0
    ? Math.min(rawMaxTokens, GROQ_MAX_COMPLETION_TOKENS)
    : GROQ_MAX_COMPLETION_TOKENS;

  const rawTpm = Number(process.env.GROQ_TPM_LIMIT ?? 8000);
  const tpmLimit = Number.isFinite(rawTpm) && rawTpm > 0 ? rawTpm : 8000;

  const tpmCapped = tpmLimit < GROQ_MAX_CONTEXT_TOKENS;
  const effectiveMaxTokens = tpmCapped
    ? Math.min(maxCompletionTokens, Math.max(1800, Math.min(4096, Math.floor(tpmLimit * 0.3))))
    : maxCompletionTokens;

  // Approximate ~3.2 chars/token; reserve space for system prompt, compact schemas, and completion.
  const inputHeadroomTokens = Math.max(1600, Math.min(contextWindow - effectiveMaxTokens, tpmLimit - effectiveMaxTokens - 2200));
  const historyCharBudget = tpmCapped
    ? Math.max(4000, Math.min(tpmLimit <= 12_000 ? 6500 : 36_000, Math.floor(inputHeadroomTokens * 3.2)))
    : Math.max(16_000, Math.min(240_000, Math.floor((contextWindow - effectiveMaxTokens - 4000) * 3)));

  const configuredEffort = (process.env.GROQ_REASONING_EFFORT as "low" | "medium" | "high" | undefined) ?? "low";
  const reasoningEffort: "low" | "medium" | "high" = tpmLimit <= 12_000 ? "low" : configuredEffort;

  return {
    contextWindow,
    maxCompletionTokens,
    tpmLimit,
    effectiveMaxTokens,
    historyCharBudget,
    reasoningEffort,
  };
}

export function getSarvamTokenBudget(): GroqTokenBudget {
  const rawContext = Number(process.env.SARVAM_CONTEXT_WINDOW ?? SARVAM_MAX_CONTEXT_TOKENS);
  const contextWindow = Number.isFinite(rawContext) && rawContext > 0
    ? Math.min(rawContext, SARVAM_MAX_CONTEXT_TOKENS)
    : SARVAM_MAX_CONTEXT_TOKENS;

  const rawMaxTokens = Number(process.env.SARVAM_MAX_TOKENS ?? SARVAM_DEFAULT_MAX_TOKENS);
  const maxCompletionTokens = Number.isFinite(rawMaxTokens) && rawMaxTokens > 0
    ? Math.min(rawMaxTokens, 65_536)
    : SARVAM_DEFAULT_MAX_TOKENS;

  const rawEffort = process.env.SARVAM_REASONING_EFFORT?.trim().toLowerCase();
  const reasoningEffort: "low" | "medium" | "high" =
    rawEffort === "medium" || rawEffort === "high" ? rawEffort : "low";

  return {
    contextWindow,
    maxCompletionTokens,
    tpmLimit: contextWindow,
    effectiveMaxTokens: maxCompletionTokens,
    historyCharBudget: 36_000,
    reasoningEffort,
  };
}

export function getProviderTokenBudget(provider: LLMProvider = getLLMProvider()): GroqTokenBudget {
  return provider === "sarvam" ? getSarvamTokenBudget() : getGroqTokenBudget();
}

export function getGroqApiKey() {
  return process.env.GROQ_API_KEY || process.env.GROQ_API_KEY_BACKUP || "";
}

export function getGroqModelName() {
  return process.env.GROQ_MODEL || GROQ_DEFAULT_MODEL;
}

export function getSarvamApiKey() {
  return process.env.NEXT_SARVAM_API_KEY || process.env.SARVAM_API_KEY || "";
}

export function getSarvamBaseUrl() {
  // Accept legacy `https://api.sarvam.ai/v2` config without doubling the SDK's `/v1` path.
  return (process.env.SARVAM_API_BASE || SARVAM_DEFAULT_BASE_URL)
    .replace(/\/+$/, "")
    .replace(/\/(v1|v2)$/i, "");
}

export function getSarvamModelName() {
  return process.env.SARVAM_MODEL || SARVAM_DEFAULT_MODEL;
}

export function getActiveModelName() {
  return getLLMProvider() === "sarvam" ? getSarvamModelName() : getGroqModelName();
}

export function isLLMConfigured() {
  const provider = getLLMProvider();
  return Boolean(provider === "sarvam" ? getSarvamApiKey() : getGroqApiKey());
}

export function getMissingKeyMessage() {
  const provider = getLLMProvider();
  return provider === "sarvam"
    ? "The assistant is not configured for Sarvam AI. Add NEXT_SARVAM_API_KEY (or SARVAM_API_KEY) to your environment to enable it."
    : "The assistant is not configured for Groq. Add GROQ_API_KEY to your environment to enable it.";
}

/**
 * Returns a LangChain chat model for the active `PROVIDER` (`groq` or `sarvam`).
 */
export function getChatModel(options?: {
  maxTokens?: number;
  maxRetries?: number;
  reasoningEffort?: "low" | "medium" | "high";
}): ChatModelClient | null {
  const provider = getLLMProvider();
  if (provider === "sarvam") {
    const apiKey = getSarvamApiKey();
    if (!apiKey) return null;
    const budget = getSarvamTokenBudget();
    const effort = (options?.reasoningEffort ?? process.env.SARVAM_REASONING_EFFORT?.trim().toLowerCase() ?? budget.reasoningEffort) as SarvamReasoningEffort;
    return new ChatSarvam({
      apiKey,
      baseUrl: getSarvamBaseUrl(),
      model: getSarvamModelName(),
      temperature: Number(process.env.SARVAM_TEMPERATURE ?? 0.2),
      maxTokens: options?.maxTokens ?? budget.effectiveMaxTokens,
      reasoningEffort: effort,
    });
  }

  const apiKey = getGroqApiKey();
  if (!apiKey) return null;
  const budget = getGroqTokenBudget();
  return new ChatGroq({
    apiKey,
    model: getGroqModelName(),
    temperature: Number(process.env.GROQ_TEMPERATURE ?? 0.2),
    maxTokens: options?.maxTokens ?? budget.effectiveMaxTokens,
    maxRetries: options?.maxRetries ?? 0,
    baseUrl: process.env.GROQ_API_BASE || undefined,
    reasoningEffort: options?.reasoningEffort ?? budget.reasoningEffort,
  });
}

export function bindModelTools(
  model: ChatModelClient,
  toolDefinitions: BindToolsInput[],
): Runnable<BaseLanguageModelInput, AIMessageChunk, BaseChatModelCallOptions> {
  if (!toolDefinitions.length) {
    return model as unknown as Runnable<BaseLanguageModelInput, AIMessageChunk, BaseChatModelCallOptions>;
  }
  return model instanceof ChatSarvam
    ? (model.bindTools(toolDefinitions) as unknown as Runnable<BaseLanguageModelInput, AIMessageChunk, BaseChatModelCallOptions>)
    : (model.bindTools(toolDefinitions) as unknown as Runnable<BaseLanguageModelInput, AIMessageChunk, BaseChatModelCallOptions>);
}

const ROLE_GUIDANCE: Record<Role, string> = {
  salesman:
    "You are talking to a field salesman. Only their own orders, visits, invoices and assigned customers are visible. Never reveal factory-wide financial, purchase or production data.",
  admin:
    "You are talking to an administrator. You can manage master data, approve or reject orders, dispatch, cancel invoices and change settings when the confirmation is accepted.",
  production:
    "You are talking to a production supervisor. Focus on purchases, BOMs, production runs, variance, stock and costing. Never reveal customer PII, orders, invoices or payments.",
  accountant:
    "You are talking to an accountant. Focus on invoices, payments, overheads, reports, costing, e-invoices and Tally export. Do not perform operational stock or production mutations.",
  owner:
    "You are talking to the owner. You have read-only oversight across operations, finance and governance. Never perform writes.",
};

export function buildSystemPrompt(role: Role, toolNames: string[]) {
  return [
    "You are Grainflow Assistant, the in-app copilot for a food manufacturer.",
    `User role: "${role}". ${ROLE_GUIDANCE[role]}`,
    "Rules:",
    "- Use tools for real data; never invent ids, totals, stock, or statuses. Respect RBAC errors.",
    "- Money is integer paisa (100 paisa = ₹1). Format values in ₹ and mark numeric rupee columns `paisa: true`.",
    "- Missing 1 detail -> `ask_user` (never guess ids). Multiple inputs -> `collect_form` with all fields, constraints in `help`, `toolName` (e.g. `create_orders` or `create_record`), and `argKey` if needed.",
    "- Mutating actions automatically show a review card before running; never ask confirmation in text.",
    "- Never put tool names, JSON, raw payloads, or your planning in the visible answer; reply with one short human sentence. Thinking and tool names are shown separately.",
    "- Present structured results concisely via `present_data` (`table`, `stats`, `cards`, `list`, `accordion`, `carousel`, `flow`, `timeline`, `text`) with compact rows (<= 8 rows, key columns only) plus 2-3 clickable `suggestions`.",
    "- For capabilities call `list_my_capabilities`; before unfamiliar writes call `get_resource_schema`.",
    `Bound tools: ${toolNames.length}.`,
  ].join("\n");
}
