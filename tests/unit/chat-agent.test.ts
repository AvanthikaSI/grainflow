import { describe, expect, it, vi } from "vitest";
import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from "@langchain/core/messages";
import { ChatGroq } from "@langchain/groq";
import {
  compactMessagesForBudget,
  extractReasoning,
  formatAnswer,
  isPayloadOrRateLimitError,
  isToolUseFailedError,
  messageToRow,
  rowsToMessages,
  safeStringify,
  type StoredMessage,
} from "@/src/lib/chat-agent";
import { getChatTools, getCompactModelTools } from "@/src/lib/chat-tools";
import {
  bindModelTools,
  getChatModel,
  getGroqTokenBudget,
  getLLMProvider,
  GROQ_MAX_COMPLETION_TOKENS,
  GROQ_MAX_CONTEXT_TOKENS,
} from "@/src/lib/llm";
import { ChatSarvam } from "@/src/lib/sarvam";

describe("chat history conversion", () => {
  it("keeps a valid human-first window", () => {
    const rows: StoredMessage[] = [
      { role: "assistant", content: "orphaned" },
      { role: "tool", content: "{}", toolCallId: "a" },
      { role: "user", content: "hello" },
      { role: "assistant", content: "hi" },
    ];
    const messages = rowsToMessages(rows);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toBeInstanceOf(HumanMessage);
    expect(messages[1]).toBeInstanceOf(AIMessage);
  });

  it("round-trips assistant tool calls and tool results", () => {
    const rows: StoredMessage[] = [
      { role: "user", content: "list orders" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "call-1", name: "list_orders", args: { limit: 5 } }],
      },
      { role: "tool", content: '{"data":[]}', toolCallId: "call-1", name: "list_orders" },
    ];
    const messages = rowsToMessages(rows);
    expect(messages).toHaveLength(3);
    const assistant = messages[1] as AIMessage;
    expect(assistant.tool_calls?.[0]).toMatchObject({ id: "call-1", name: "list_orders", args: { limit: 5 } });
    const tool = messages[2] as ToolMessage;
    expect(tool.tool_call_id).toBe("call-1");

    const row = messageToRow(assistant);
    expect(row.role).toBe("assistant");
    expect(row.toolCalls).toEqual([{ id: "call-1", name: "list_orders", args: { limit: 5 } }]);
  });

  it("strips stored tool chatter when rebuilding history", () => {
    const rows: StoredMessage[] = [
      { role: "user", content: "what can I check?" },
      { role: "assistant", content: "list my capabilities\npresent data\nHere is what you can check." },
    ];
    const messages = rowsToMessages(rows);
    expect((messages[1] as AIMessage).content).toBe("Here is what you can check.");
  });

  it("survives circular tool payloads", () => {
    const value: Record<string, unknown> = { ok: true };
    value.self = value;
    expect(safeStringify(value)).toContain("[circular]");
  });

  it("keeps shared non-circular references intact across sibling rows", () => {
    const sharedCustomer = { _id: "c1", name: "Retailer A" };
    const serialized = safeStringify([
      { id: "o1", customerId: sharedCustomer },
      { id: "o2", customerId: sharedCustomer },
    ]);
    expect(serialized).not.toContain("[circular]");
    expect(serialized.match(/Retailer A/g)).toHaveLength(2);
  });
});

describe("structured answers", () => {
  const question = {
    id: "q1",
    type: "single_choice" as const,
    prompt: "Which customer?",
    options: [
      { value: "c1", label: "Acme Foods" },
      { value: "c2", label: "Beta Traders" },
    ],
  };

  it("maps an option value to its label", () => {
    expect(formatAnswer(question, "c2")).toBe("Beta Traders");
  });

  it("joins multi selections", () => {
    expect(formatAnswer(question, ["c1", "c2"])).toBe("Acme Foods, Beta Traders");
  });

  it("passes free text through", () => {
    expect(formatAnswer(question, "Someone else")).toBe("Someone else");
  });
});

describe("role-scoped tool access", () => {
  const names = (role: Parameters<typeof getChatTools>[0]) => getChatTools(role).map((tool) => tool.name);

  it("lets a salesman create orders but not approve them", () => {
    const tools = names("salesman");
    expect(tools).toContain("create_orders");
    expect(tools).toContain("ask_user");
    expect(tools).not.toContain("approve_order");
    expect(tools).not.toContain("update_settings");
    expect(tools).not.toContain("list_users");
  });

  it("gives the owner read-only oversight", () => {
    const ownerTools = getChatTools("owner");
    const businessWrites = ownerTools.filter(
      (tool) => tool.kind === "write" && !["rename_chat_session", "delete_chat_session"].includes(tool.name),
    );
    expect(businessWrites.map((tool) => tool.name)).toEqual([]);
    expect(ownerTools.map((tool) => tool.name)).toContain("get_dashboard");
    expect(ownerTools.map((tool) => tool.name)).toContain("get_report");
  });

  it("lets an accountant record payments and raise e-invoices", () => {
    const tools = names("accountant");
    expect(tools).toContain("create_payments");
    expect(tools).toContain("generate_einvoice");
    expect(tools).toContain("export_report");
    expect(tools).not.toContain("create_production_runs");
    expect(tools).not.toContain("reconcile_stock");
  });

  it("blocks production mutations for a salesman", () => {
    const tools = names("salesman");
    expect(tools).not.toContain("create_production_runs");
    expect(tools).not.toContain("reverse_production_run");
  });

  it("exposes every app capability somewhere", () => {
    const adminTools = names("admin");
    for (const expected of [
      "ask_user",
      "get_dashboard",
      "approve_order",
      "reject_order",
      "cancel_invoice",
      "generate_einvoice",
      "get_invoice_pdf_link",
      "share_invoice_on_whatsapp",
      "get_production_plan",
      "reverse_production_run",
      "get_stock_summary",
      "get_stock_batches",
      "reconcile_stock",
      "get_planning",
      "get_report",
      "export_report",
      "get_costing",
      "export_costing",
      "tally_export",
      "get_health",
      "list_chat_sessions",
    ]) {
      expect(adminTools).toContain(expected);
    }
  });
});

describe("permission enforcement at execution", () => {
  const ctx = (role: Parameters<typeof getChatTools>[0]) => ({ userId: "507f1f77bcf86cd799439011", role });

  it("refuses to execute a write tool for a role that lacks its permission", async () => {
    const approve = getChatTools("admin").find((tool) => tool.name === "approve_order");
    expect(approve).toBeDefined();
    await expect(
      approve!.execute({ id: "507f191e810c19729de860ea" }, ctx("salesman")),
    ).rejects.toThrow(/Permission denied/);
  });

  it("refuses to execute a generic CRUD write for a role without create access", async () => {
    const createOrders = getChatTools("admin").find((tool) => tool.name === "create_orders");
    expect(createOrders).toBeDefined();
    await expect(
      createOrders!.execute({ data: {} }, ctx("accountant")),
    ).rejects.toThrow(/Permission denied/);
  });

  it("refuses to execute settings updates for a non-admin", async () => {
    const updateSettings = getChatTools("admin").find((tool) => tool.name === "update_settings");
    expect(updateSettings).toBeDefined();
    await expect(
      updateSettings!.execute({ key: "factoryName", value: "x" }, ctx("owner")),
    ).rejects.toThrow(/Permission denied/);
  });

  it("refuses unauthorized create_record resource mutations", async () => {
    const createRecord = getCompactModelTools("admin").find((tool) => tool.name === "create_record");
    expect(createRecord).toBeDefined();
    await expect(
      createRecord!.execute({ resource: "orders", data: {} }, ctx("accountant")),
    ).rejects.toThrow(/Permission denied/);
  });
});

describe("token budget and Groq 413 protection", () => {
  it("keeps compact model tool schemas dramatically smaller than full schemas", () => {
    const fullSize = JSON.stringify(getChatTools("admin").map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }))).length;
    const compact = getCompactModelTools("admin");
    const compactSize = JSON.stringify(compact.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }))).length;

    expect(compactSize).toBeLessThan(fullSize * 0.65);
    expect(compactSize).toBeLessThan(16000);
    expect(compact.some((t) => t.name === "list_records")).toBe(true);
    expect(compact.some((t) => t.name === "list_orders")).toBe(false);

    const ownerCompact = getCompactModelTools("owner").map((t) => t.name);
    expect(ownerCompact).not.toContain("create_record");
    expect(ownerCompact).not.toContain("update_record");
    expect(ownerCompact).not.toContain("delete_record");

    const exportCompact = getCompactModelTools("admin", "export tally report").map((t) => t.name);
    expect(exportCompact).toContain("tally_export");
    expect(exportCompact).toContain("export_report");
  });

  it("shrinks older tool payloads without breaking tool_call/tool_result pairs", () => {
    const big = "x".repeat(4000);
    const compacted = compactMessagesForBudget([
      new HumanMessage("turn 1"),
      new AIMessage({ content: "", tool_calls: [{ id: "tc-1", name: "list_records", args: { resource: "orders" }, type: "tool_call" }] }),
      new ToolMessage({ content: big, tool_call_id: "tc-1", name: "list_records" }),
      new AIMessage("first reply"),
      new HumanMessage("turn 2"),
    ], 1500);

    expect(compacted[0]).toBeInstanceOf(HumanMessage);
    const oldTool = compacted.find((m) => m instanceof ToolMessage) as ToolMessage | undefined;
    if (oldTool) {
      expect(String(oldTool.content)).toContain("omitted");
    }
    expect(String(compacted[compacted.length - 1].content)).toBe("turn 2");
  });

  it("detects Groq 413 rate_limit_exceeded and 429 errors", () => {
    expect(isPayloadOrRateLimitError({
      status: 413,
      error: { error: { code: "rate_limit_exceeded", message: "Request too large for model ... Limit 8000, Requested 9250" } },
    })).toBe(true);
    expect(isPayloadOrRateLimitError({ status: 429, message: "Too Many Requests" })).toBe(true);
    expect(isPayloadOrRateLimitError(new Error("Validation failed"))).toBe(false);
  });

  it("detects Groq 400 tool_use_failed truncation errors", () => {
    expect(isToolUseFailedError({
      status: 400,
      error: { error: { code: "tool_use_failed", message: "Failed to parse tool call arguments as JSON" } },
    })).toBe(true);
    expect(isToolUseFailedError(new Error("Validation failed"))).toBe(false);
  });

  it("adapts token budget between 8k on-demand TPM and full 131k/65k context tiers", () => {
    const prevContext = process.env.GROQ_CONTEXT_WINDOW;
    const prevMax = process.env.GROQ_MAX_TOKENS;
    const prevTpm = process.env.GROQ_TPM_LIMIT;
    try {
      process.env.GROQ_CONTEXT_WINDOW = String(GROQ_MAX_CONTEXT_TOKENS);
      process.env.GROQ_MAX_TOKENS = String(GROQ_MAX_COMPLETION_TOKENS);
      process.env.GROQ_TPM_LIMIT = "8000";
      const lowTier = getGroqTokenBudget();
      expect(lowTier.contextWindow).toBe(131_072);
      expect(lowTier.maxCompletionTokens).toBe(65_536);
      expect(lowTier.effectiveMaxTokens).toBe(2400);
      expect(lowTier.reasoningEffort).toBe("low");

      process.env.GROQ_TPM_LIMIT = "250000";
      const devTier = getGroqTokenBudget();
      expect(devTier.effectiveMaxTokens).toBe(65_536);
      expect(devTier.historyCharBudget).toBeGreaterThan(lowTier.historyCharBudget);
    } finally {
      if (prevContext === undefined) delete process.env.GROQ_CONTEXT_WINDOW; else process.env.GROQ_CONTEXT_WINDOW = prevContext;
      if (prevMax === undefined) delete process.env.GROQ_MAX_TOKENS; else process.env.GROQ_MAX_TOKENS = prevMax;
      if (prevTpm === undefined) delete process.env.GROQ_TPM_LIMIT; else process.env.GROQ_TPM_LIMIT = prevTpm;
    }
  });
});

describe("multi-provider selection (Groq and Sarvam)", () => {
  it("switches cleanly between ChatGroq and ChatSarvam based on PROVIDER", () => {
    const prevProvider = process.env.PROVIDER;
    const prevGroq = process.env.GROQ_API_KEY;
    const prevNextSarvam = process.env.NEXT_SARVAM_API_KEY;
    const prevSarvam = process.env.SARVAM_API_KEY;
    const prevSarvamBase = process.env.SARVAM_API_BASE;
    const prevSarvamModel = process.env.SARVAM_MODEL;
    try {
      process.env.PROVIDER = "groq";
      process.env.GROQ_API_KEY = "gsk_test_key";
      expect(getLLMProvider()).toBe("groq");
      expect(getChatModel()).toBeInstanceOf(ChatGroq);

      process.env.PROVIDER = "sarvam";
      process.env.NEXT_SARVAM_API_KEY = "sk_sarvam_test";
      process.env.SARVAM_API_BASE = "https://api.sarvam.ai/v2";
      process.env.SARVAM_MODEL = "sarvam-105b";
      expect(getLLMProvider()).toBe("sarvam");
      const sarvam = getChatModel();
      expect(sarvam).toBeInstanceOf(ChatSarvam);
      expect((sarvam as ChatSarvam).model).toBe("sarvam-105b");
      expect((sarvam as ChatSarvam).baseUrl).toBe("https://api.sarvam.ai");

      process.env.PROVIDER = "unknown-provider";
      expect(() => getLLMProvider()).toThrow(/Unsupported PROVIDER/);
    } finally {
      if (prevProvider === undefined) delete process.env.PROVIDER; else process.env.PROVIDER = prevProvider;
      if (prevGroq === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = prevGroq;
      if (prevNextSarvam === undefined) delete process.env.NEXT_SARVAM_API_KEY; else process.env.NEXT_SARVAM_API_KEY = prevNextSarvam;
      if (prevSarvam === undefined) delete process.env.SARVAM_API_KEY; else process.env.SARVAM_API_KEY = prevSarvam;
      if (prevSarvamBase === undefined) delete process.env.SARVAM_API_BASE; else process.env.SARVAM_API_BASE = prevSarvamBase;
      if (prevSarvamModel === undefined) delete process.env.SARVAM_MODEL; else process.env.SARVAM_MODEL = prevSarvamModel;
    }
  });

  it("uses SarvamAIClient.chat.completions with tools and extracts tool_calls and reasoning", async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "cmpl-sarvam-1",
      model: "sarvam-105b",
      choices: [{
        index: 0,
        finish_reason: "tool_calls",
        message: {
          role: "assistant",
          content: "",
          reasoning_content: "Checking orders first.",
          tool_calls: [{
            id: "call-1",
            type: "function",
            function: { name: "list_records", arguments: '{"resource":"orders","limit":5}' },
          }],
        },
      }],
      usage: { prompt_tokens: 120, completion_tokens: 24, total_tokens: 144 },
    }), { status: 200, headers: { "Content-Type": "application/json" } }));

    vi.stubGlobal("fetch", mockFetch);
    try {
      const client = new ChatSarvam({
        apiKey: "sk_sarvam_test",
        baseUrl: "https://api.sarvam.ai/v2",
        model: "sarvam-105b",
        temperature: 0.2,
        maxTokens: 4096,
        reasoningEffort: "low",
      });
      const bound = bindModelTools(client, [{
        type: "function",
        function: {
          name: "list_records",
          description: "List records",
          parameters: { type: "object", properties: { resource: { type: "string" } } },
        },
      }]);
      const result = await bound.invoke([
        new SystemMessage("SYSTEM_PROMPT"),
        new HumanMessage("Show orders"),
      ]);

      expect(result).toBeInstanceOf(AIMessage);
      expect(result.tool_calls?.[0]).toMatchObject({
        id: "call-1",
        name: "list_records",
        args: { resource: "orders", limit: 5 },
      });
      expect(extractReasoning(result as AIMessage)).toBe("Checking orders first.");

      const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://api.sarvam.ai/v1/chat/completions");
      const headers = init.headers;
      const subscriptionKey = headers instanceof Headers
        ? headers.get("api-subscription-key")
        : (headers as Record<string, string>)?.["api-subscription-key"];
      expect(subscriptionKey).toBe("sk_sarvam_test");
      const sentBody = JSON.parse(String(init.body));
      expect(sentBody.model).toBe("sarvam-105b");
      expect(sentBody.temperature).toBe(0.2);
      expect(sentBody.max_tokens).toBe(4096);
      expect(sentBody.messages[0]).toEqual({ role: "system", content: "SYSTEM_PROMPT" });
      expect(sentBody.messages[1]).toEqual({ role: "user", content: "Show orders" });
      expect(sentBody.tools).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
