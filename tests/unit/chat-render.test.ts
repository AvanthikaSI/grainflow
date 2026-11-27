import { describe, expect, it } from "vitest";
import { AIMessage } from "@langchain/core/messages";
import { extractReasoning } from "@/src/lib/chat-agent";
import {
  formatMetaText,
  formatPaisa,
  normalizeRenderBlock,
  sanitizeAssistantContent,
  toolCallLabel,
} from "@/src/lib/chat-render";
import { buildSystemPrompt } from "@/src/lib/llm";
import { getChatTools } from "@/src/lib/chat-tools";

describe("render block normalization", () => {
  it("keeps a supported component and its typed payload", () => {
    const block = normalizeRenderBlock({
      component: "table",
      title: "Today's orders",
      columns: [
        { key: "order", label: "Order" },
        { key: "totalPaisa", label: "Total", paisa: true },
      ],
      rows: [{ order: "SO-12", totalPaisa: 125000 }],
      suggestions: ["Show pending orders", "Export this table"],
    });
    expect(block).toMatchObject({
      component: "table",
      title: "Today's orders",
      columns: [
        { key: "order", label: "Order", paisa: false, date: false },
        { key: "totalPaisa", label: "Total", paisa: true, date: false },
      ],
      rows: [{ order: "SO-12", totalPaisa: 125000 }],
      suggestions: ["Show pending orders", "Export this table"],
    });
  });

  it("falls back to text for an unknown component", () => {
    expect(normalizeRenderBlock({ component: "pie-chart" })?.component).toBe("text");
  });

  it("normalizes items, steps and stats from alternate keys", () => {
    const block = normalizeRenderBlock({
      component: "flow",
      items: [{ label: "Pick items", tone: "bad" }, { title: "Dispatch" }],
      steps: [{ title: "Packed", status: "done" }, { label: "Shipped" }],
      stats: [{ label: "Sales", number: "₹1,250", tone: "good" }],
      followUps: ["What shipped today?"],
    });
    expect(block?.items).toEqual([
      { title: "Pick items", subtitle: undefined, description: undefined, meta: undefined, tone: "bad" },
      { title: "Dispatch", subtitle: undefined, description: undefined, meta: undefined, tone: "neutral" },
    ]);
    expect(block?.steps?.map((step) => step.status)).toEqual(["done", "todo"]);
    expect(block?.stats?.[0]).toMatchObject({ label: "Sales", value: "₹1,250", tone: "good" });
    expect(block?.suggestions).toEqual(["What shipped today?"]);
  });

  it("bounds untrusted payload sizes and drops empty entries", () => {
    const block = normalizeRenderBlock({
      component: "cards",
      items: Array.from({ length: 40 }, (_, index) => ({ title: index === 0 ? "" : `Item ${index}` })),
      suggestions: ["", "  ", "Keep", "Going", "More"],
    });
    expect(block?.items).toHaveLength(23); // 24 sliced, first empty filtered
    expect(block?.suggestions).toEqual(["Keep", "Going", "More"]);
  });

  it("formats paisa values with the rupee symbol", () => {
    expect(formatPaisa(125000)).toContain("1,250.00");
    expect(formatPaisa(125000)).toContain("₹");
    expect(formatPaisa("n/a")).toBe("n/a");
  });

  it("humanises tool names without exposing arguments", () => {
    expect(toolCallLabel("chat_list_orders")).toBe("list orders");
    expect(toolCallLabel("get_dashboard")).toBe("get dashboard");
  });

  it("humanises tool-name metadata but leaves ordinary metadata alone", () => {
    expect(formatMetaText("approve_order, reject_order")).toBe("Approve order, Reject order");
    expect(formatMetaText("7 orders · today")).toBe("7 orders · today");
  });
});

describe("assistant answer sanitization", () => {
  it("drops tool chatter from a stored reply", () => {
    const raw = [
      "list my capabilities",
      "present data",
      "What you can check & manage as Admin",
      "Grainflow Foods — full admin access",
    ].join("\n");
    expect(sanitizeAssistantContent(raw)).toBe(
      "What you can check & manage as Admin\nGrainflow Foods — full admin access",
    );
  });

  it("drops bare tool names and tool-name-only lines", () => {
    expect(sanitizeAssistantContent("approve_order, reject_order\nDone")).toBe("Done");
    expect(sanitizeAssistantContent("get_dashboard\nHere are the totals.")).toBe("Here are the totals.");
  });

  it("keeps the actual answer text", () => {
    const answer = "Orders\nView submitted/rejected orders, approve with stock reservation, or reject with reason.";
    expect(sanitizeAssistantContent(answer)).toBe(answer);
  });
});

describe("reasoning capture", () => {
  it("reads Groq reasoning_content from additional_kwargs", () => {
    const message = new AIMessage({
      content: "Here is the summary.",
      additional_kwargs: { reasoning_content: "Checking stock levels first." },
    });
    expect(extractReasoning(message)).toBe("Checking stock levels first.");
  });

  it("reads reasoning parts from content without leaking normal text", () => {
    const message = new AIMessage({
      content: [
        { type: "reasoning", reasoning: "Need totals" },
        { type: "text", text: "The totals are..." },
        { type: "reasoning", content: "Then format as stats" },
      ],
    });
    expect(extractReasoning(message)).toBe("Need totals\nThen format as stats");
    expect(extractReasoning(message)).not.toContain("The totals are...");
  });

  it("returns an empty string when no reasoning is present", () => {
    expect(extractReasoning(new AIMessage("Plain answer"))).toBe("");
  });
});

describe("present_data tool and prompt", () => {
  const roles = ["salesman", "admin", "production", "accountant", "owner"] as const;

  it("is available to every role", () => {
    for (const role of roles) {
      expect(getChatTools(role).map((tool) => tool.name)).toContain("present_data");
    }
  });

  it("normalizes a presented payload into a bounded block", async () => {
    const tool = getChatTools("admin").find((item) => item.name === "present_data");
    expect(tool).toBeDefined();
    const result = await tool!.execute(
      { component: "stats", stats: [{ label: "Open orders", value: "7" }], suggestions: ["Show them"] },
      { userId: "507f1f77bcf86cd799439011", role: "admin" },
    );
    expect(result).toMatchObject({ ok: true, component: "stats" });
  });

  it("tells the model to pick a component and include follow-ups", () => {
    const prompt = buildSystemPrompt("admin", ["present_data", "get_dashboard"]);
    expect(prompt).toContain("present_data");
    expect(prompt).toContain("suggestions");
    expect(prompt).toContain("carousel");
    expect(prompt).toContain("timeline");
    expect(prompt).toContain("Never put tool names");
  });
});
