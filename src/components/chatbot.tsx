"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import {
  Bot, ChevronLeft, ClipboardList, Factory, FileText, History, LayoutDashboard,
  Maximize2, MessageCircle, Minimize2, PackageSearch, Pencil, Plus, Search, Send, ShieldCheck, Sparkles, Trash2, WalletCards, X,
} from "lucide-react";
import { ChatResponseView, ReasoningToggle, SuggestionPills } from "@/src/components/chat-response";
import { FormCard, ReviewCard } from "@/src/components/chat-form";
import { sanitizeAssistantContent, type RenderBlock } from "@/src/lib/chat-render";
import type { FormReview, FormSchema, FormValues } from "@/src/lib/chat-form";

type MessageMeta = {
  render?: RenderBlock;
  reasoning?: string;
  toolCalls?: string[];
  status?: string;
  answer?: string;
};

type ChatMessageView = {
  id?: string;
  role: string;
  content: string;
  createdAt?: string;
  meta?: MessageMeta | null;
};

type QuestionOption = { value: string; label: string; description?: string };

type Question = {
  id: string;
  type: "text" | "single_choice" | "multi_choice" | "confirm";
  prompt: string;
  options?: QuestionOption[];
  allowOther?: boolean;
  placeholder?: string;
};

type PendingAction = { id: string; toolName: string; summary: string; review?: FormReview };

type Pending =
  | { kind: "question"; question: Question; toolCallId: string }
  | { kind: "form"; toolCallId: string; form: FormSchema }
  | { kind: "actions"; actions: PendingAction[] };

type Session = { _id: string; title?: string; updatedAt?: string };

type Interaction =
  | { kind: "answer"; value: string | string[] | boolean }
  | { kind: "decision"; decision: "confirm" | "cancel" }
  | { kind: "form_submit"; values: FormValues }
  | { kind: "form_edit"; values: FormValues };

const ROTATING_PROMPTS = [
  "Which orders need approval today?",
  "Show items below their reorder level",
  "Summarise this month's GST report",
  "What changed in stock since yesterday?",
  "Which invoices are still outstanding?",
];

const FALLBACK_FOLLOWUPS = ["Tell me more", "What should I do next?", "What else can I check?"];

/** Contextual nudges: the assistant notices which page the operator is on. */
const COACH_NUDGES: Array<{ key: string; match: RegExp; text: string }> = [
  { key: "orders", match: /\/records\/orders|\/salesman|\/(admin|owner)\/?$/, text: "Raising an order? I can collect every detail in one form." },
  { key: "production", match: /\/production|\/records\/production-runs|\/planning|\/costing/, text: "Planning a run? I can check stock and BOM first." },
  { key: "finance", match: /\/records\/(invoices|payments)|\/accountant|\/reports/, text: "Chasing payments or a GST report? Ask me right here." },
  { key: "stock", match: /\/stock|\/records\/(products|inventory-items|bom|customers)/, text: "Wondering what's running low? I can check in seconds." },
];

const COACH_PROMPT_BY_ROLE: Record<string, string> = {
  admin: "Create a new order",
  salesman: "Create a new order",
  production: "Plan a production run",
  accountant: "Which invoices are still outstanding?",
  owner: "What needs my attention?",
};

const COACH_STORAGE_KEY = "gf-chat-coach-seen";
// Version the stored size so an older oversized local resize cannot override
// the shipped default popup dimensions.
const CHAT_SIZE_STORAGE_KEY = "gf-chat-size-v2";

const STARTERS: Record<string, Array<{ title: string; prompt: string; icon: ReactNode }>> = {
  admin: [
    { title: "Today at a glance", prompt: "Show today's dashboard", icon: <LayoutDashboard size={17} /> },
    { title: "Needs approval", prompt: "Which orders are waiting for approval?", icon: <ClipboardList size={17} /> },
    { title: "Stock alerts", prompt: "List items below reorder level", icon: <PackageSearch size={17} /> },
    { title: "What can I do?", prompt: "What can I do here?", icon: <ShieldCheck size={17} /> },
    { title: "Create with guidance", prompt: "Create a new order", icon: <ClipboardList size={17} /> },
  ],
  salesman: [
    { title: "My day", prompt: "Show today's dashboard", icon: <LayoutDashboard size={17} /> },
    { title: "My orders", prompt: "List my recent orders", icon: <ClipboardList size={17} /> },
    { title: "Customer list", prompt: "Show my assigned customers", icon: <PackageSearch size={17} /> },
    { title: "What can I do?", prompt: "What can I do here?", icon: <ShieldCheck size={17} /> },
    { title: "Create with guidance", prompt: "Create a new order", icon: <ClipboardList size={17} /> },
  ],
  production: [
    { title: "Production today", prompt: "Show today's dashboard", icon: <Factory size={17} /> },
    { title: "BOM shortfalls", prompt: "Show low stock items for production", icon: <PackageSearch size={17} /> },
    { title: "Variance flags", prompt: "List production runs with variance flags", icon: <ClipboardList size={17} /> },
    { title: "What can I do?", prompt: "What can I do here?", icon: <ShieldCheck size={17} /> },
    { title: "Create with guidance", prompt: "Plan a production run", icon: <Factory size={17} /> },
  ],
  accountant: [
    { title: "Finance snapshot", prompt: "Show today's dashboard", icon: <LayoutDashboard size={17} /> },
    { title: "Outstanding", prompt: "Which invoices are still outstanding?", icon: <FileText size={17} /> },
    { title: "GST report", prompt: "Summarise this month's GST report", icon: <WalletCards size={17} /> },
    { title: "What can I do?", prompt: "What can I do here?", icon: <ShieldCheck size={17} /> },
    { title: "Create with guidance", prompt: "Record a payment against an invoice", icon: <WalletCards size={17} /> },
  ],
  owner: [
    { title: "Factory overview", prompt: "Show today's dashboard", icon: <LayoutDashboard size={17} /> },
    { title: "Margins", prompt: "Summarise the costing report", icon: <WalletCards size={17} /> },
    { title: "Governance", prompt: "What needs my attention?", icon: <ShieldCheck size={17} /> },
    { title: "What can I do?", prompt: "What can I do here?", icon: <Bot size={17} /> },
    { title: "Ask with guidance", prompt: "Summarise this month's GST report", icon: <WalletCards size={17} /> },
  ],
};

function formatTime(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function splitRow(line: string) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

function Inline({ text }: { text: string }) {
  const nodes: React.ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith("**")) {
      nodes.push(<strong key={`b${match.index}`}>{token.slice(2, -2)}</strong>);
    } else {
      nodes.push(<code key={`c${match.index}`}>{token.slice(1, -1)}</code>);
    }
    last = match.index + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return <>{nodes}</>;
}

/** Small, dependency-free markdown renderer for assistant replies. */
function RichText({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[index + 1] ?? "")) {
      const header = splitRow(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && /^\s*\|.*\|\s*$/.test(lines[index])) {
        rows.push(splitRow(lines[index]));
        index += 1;
      }
      blocks.push(
        <div className="gf-chat-table-wrap" key={`t${index}`}>
          <table>
            <thead>
              <tr>{header.map((cell, i) => <th key={i}><Inline text={cell} /></th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>{row.map((cell, c) => (
                  <td key={c} className={/^[\d₹.,%-]+$/.test(cell) ? "tabular-nums" : undefined}><Inline text={cell} /></td>
                ))}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      blocks.push(<p className="gf-chat-heading" key={`h${index}`}><Inline text={heading[2]} /></p>);
      index += 1;
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^\s*[-*]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*[-*]\s+/, ""));
        index += 1;
      }
      blocks.push(<ul key={`u${index}`}>{items.map((item, i) => <li key={i}><Inline text={item} /></li>)}</ul>);
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*\d+\.\s+/, ""));
        index += 1;
      }
      blocks.push(<ol key={`o${index}`}>{items.map((item, i) => <li key={i}><Inline text={item} /></li>)}</ol>);
      continue;
    }

    if (!line.trim()) {
      index += 1;
      continue;
    }

    const paragraph: string[] = [];
    while (index < lines.length && lines[index].trim() && !/^(\s*[-*]\s+|\s*\d+\.\s+|#{1,4}\s+|\s*\|)/.test(lines[index])) {
      paragraph.push(lines[index]);
      index += 1;
    }
    blocks.push(<p key={`p${index}`}><Inline text={paragraph.join(" ")} /></p>);
  }

  return <div className="gf-chat-rich">{blocks}</div>;
}

function QuestionCard({
  question,
  disabled,
  onAnswer,
}: {
  question: Question;
  disabled: boolean;
  onAnswer: (value: string | string[] | boolean) => void;
}) {
  const [text, setText] = useState("");
  const [selected, setSelected] = useState<string[]>([]);

  const options = question.options ?? (question.type === "confirm" ? [
    { value: "yes", label: "Yes, proceed" },
    { value: "no", label: "No, cancel" },
  ] : []);

  if (question.type === "text") {
    return (
      <form
        className="gf-chat-card gf-chat-question"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim()) onAnswer(text.trim());
        }}
      >
        <p className="gf-chat-card-title">{question.prompt}</p>
        <div className="gf-chat-answer-row">
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={question.placeholder ?? "Type your answer…"}
            aria-label={question.prompt}
            disabled={disabled}
            autoFocus
          />
          <button type="submit" className="gf-chat-btn gf-chat-btn-primary" disabled={disabled || !text.trim()}>
            Send
          </button>
        </div>
      </form>
    );
  }

  if (question.type === "multi_choice") {
    return (
      <div className="gf-chat-card gf-chat-question">
        <p className="gf-chat-card-title">{question.prompt}</p>
        <div className="gf-chat-options">
          {options.map((option) => {
            const checked = selected.includes(option.value);
            return (
              <label key={option.value} className={`gf-chat-option${checked ? " is-selected" : ""}`}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled}
                  onChange={() =>
                    setSelected((prev) =>
                      prev.includes(option.value) ? prev.filter((value) => value !== option.value) : [...prev, option.value],
                    )
                  }
                />
                <span>
                  <span className="gf-chat-option-label">{option.label}</span>
                  {option.description ? <span className="gf-chat-option-desc">{option.description}</span> : null}
                </span>
              </label>
            );
          })}
        </div>
        <div className="gf-chat-card-actions">
          <button
            type="button"
            className="gf-chat-btn gf-chat-btn-primary"
            disabled={disabled || selected.length === 0}
            onClick={() => onAnswer(selected)}
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  const isConfirm = question.type === "confirm";
  return (
    <div className="gf-chat-card gf-chat-question">
      <p className="gf-chat-card-title">{question.prompt}</p>
      <div className={`gf-chat-options${isConfirm ? " is-row" : ""}`}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className="gf-chat-btn gf-chat-btn-option"
            disabled={disabled}
            onClick={() => onAnswer(option.value)}
          >
            <span className="gf-chat-option-label">{option.label}</span>
            {option.description ? <span className="gf-chat-option-desc">{option.description}</span> : null}
          </button>
        ))}
      </div>
      {question.allowOther ? (
        <form
          className="gf-chat-answer-row"
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim()) onAnswer(text.trim());
          }}
        >
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Or type a different answer…"
            aria-label={`${question.prompt} (custom answer)`}
            disabled={disabled}
          />
          <button type="submit" className="gf-chat-btn" disabled={disabled || !text.trim()}>Send</button>
        </form>
      ) : null}
    </div>
  );
}

function ActionCard({
  actions,
  disabled,
  onDecide,
  onEdit,
}: {
  actions: PendingAction[];
  disabled: boolean;
  onDecide: (decision: "confirm" | "cancel") => void;
  onEdit: (review: FormReview) => void;
}) {
  const review = actions.length === 1 ? actions[0].review : undefined;
  if (review) {
    return (
      <ReviewCard
        key={review.form.id}
        review={review}
        disabled={disabled}
        onConfirm={() => onDecide("confirm")}
        onEdit={() => onEdit(review)}
        onCancel={() => onDecide("cancel")}
      />
    );
  }

  return (
    <div className="gf-chat-card gf-chat-confirm" role="group" aria-label="Confirm actions">
      <p className="gf-chat-card-title">Confirm before I make these changes</p>
      <ul className="gf-chat-action-list">
        {actions.map((action) => (
          <li key={action.id}>
            <span className="gf-chat-action-dot" aria-hidden="true" />
            <span>{action.summary}</span>
          </li>
        ))}
      </ul>
      <div className="gf-chat-card-actions">
        <button type="button" className="gf-chat-btn gf-chat-btn-primary" disabled={disabled} onClick={() => onDecide("confirm")}>
          Confirm
        </button>
        <button type="button" className="gf-chat-btn" disabled={disabled} onClick={() => onDecide("cancel")}>Cancel</button>
      </div>
    </div>
  );
}

function EmptyState({ role, onPick, disabled }: { role: string; onPick: (question: string) => void; disabled: boolean }) {
  const starters = STARTERS[role] ?? STARTERS.admin;
  return (
    <div className="gf-chat-empty">
      <div className="gf-chat-empty-glow" aria-hidden="true" />
      <div className="gf-chat-empty-mark" aria-hidden="true"><Sparkles size={22} /></div>
      <h2 className="gf-chat-empty-title">Good to see you.</h2>
      <p className="gf-chat-empty-copy">
        I can check stock, raise orders, reconcile invoices and pull reports — all within your role.
      </p>
      <div className="gf-chat-empty-marquee" aria-hidden="true">
        <div className="gf-chat-empty-marquee-track">
          {[0, 1].map((copy) => (
            <div className="gf-chat-empty-marquee-group" key={copy}>
              {ROTATING_PROMPTS.map((prompt) => (
                <span className="gf-chat-empty-marquee-item" key={prompt}>{prompt}</span>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="gf-chat-empty-label">Start with a question</div>
      <div className="gf-chat-empty-grid">
        {starters.map((starter, index) => (
          <button
            key={starter.title}
            type="button"
            className={`gf-chat-starter${index === starters.length - 1 ? " is-wide" : ""}`}
            disabled={disabled}
            onClick={() => onPick(starter.prompt)}
            style={{ animationDelay: `${STARTERS[role] ? 120 + index * 45 : 0}ms` }}
          >
            <span className="gf-chat-starter-icon" aria-hidden="true">{starter.icon}</span>
            <span className="gf-chat-starter-title">{starter.title}</span>
            <span className="gf-chat-starter-prompt">{starter.prompt}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Chatbot() {
  const [open, setOpen] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [customSize, setCustomSize] = useState<{ width: number; height: number } | null>(null);
  const [viewport, setViewport] = useState<{ w: number; h: number }>({ w: 1280, h: 800 });
  // Render the launcher optimistically. A slow/failed session probe used to leave it invisible
  // until a manual refresh; it is now hidden only for a definitive auth denial.
  const [authorized, setAuthorized] = useState(true);
  const [authStatus, setAuthStatus] = useState<"checking" | "ready" | "denied" | "offline">("checking");
  const [view, setView] = useState<"chat" | "sessions">("chat");
  const [role, setRole] = useState("admin");
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [editingReview, setEditingReview] = useState<FormReview | null>(null);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [sessionSearch, setSessionSearch] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [coachVisible, setCoachVisible] = useState(false);
  const pathname = usePathname();
  const drawerRef = useRef<HTMLElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const isResizingRef = useRef(false);
  const backdropPointerDownRef = useRef(false);
  const needsAuthSyncRef = useRef(true);

  const getBounds = useCallback((vw: number, vh: number) => {
    const isMobile = vw <= 760;
    const gap = isMobile ? 10 : Math.round(Math.min(28, Math.max(12, vw * 0.024)));
    const minW = Math.min(430, Math.max(280, vw - gap * 2));
    const minH = Math.min(640, Math.max(300, vh - gap * 2 - (isMobile ? 76 : 48)));
    return { gap, minW, minH, maxW: vw, maxH: vh, isMobile };
  }, []);

  const readViewportSize = useCallback(() => {
    const clientW = document.documentElement?.clientWidth || window.innerWidth;
    const clientH = document.documentElement?.clientHeight || window.innerHeight;
    return { w: Math.min(window.innerWidth, clientW), h: Math.min(window.innerHeight, clientH) };
  }, []);

  useEffect(() => {
    const syncViewport = () => {
      setViewport(readViewportSize());
    };
    syncViewport();
    try {
      const saved = window.localStorage.getItem(CHAT_SIZE_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as { width?: unknown; height?: unknown };
        if (typeof parsed.width === "number" && typeof parsed.height === "number" && Number.isFinite(parsed.width) && Number.isFinite(parsed.height)) {
          setCustomSize({ width: parsed.width, height: parsed.height });
        }
      }
    } catch {
      // Ignore unavailable or malformed stored dimensions.
    }
    window.addEventListener("resize", syncViewport);
    return () => window.removeEventListener("resize", syncViewport);
  }, [readViewportSize]);

  const coach = useMemo(() => {
    const nudge = COACH_NUDGES.find((item) => item.match.test(pathname ?? ""));
    if (!nudge) return null;
    return { key: nudge.key, text: nudge.text, prompt: COACH_PROMPT_BY_ROLE[role] ?? COACH_PROMPT_BY_ROLE.admin };
  }, [pathname, role]);

  const dismissCoach = useCallback(() => {
    setCoachVisible(false);
    if (!coach) return;
    try {
      window.localStorage.setItem(COACH_STORAGE_KEY, coach.key);
    } catch {
      // Storage can be unavailable in private browsing; the bubble still hides.
    }
  }, [coach]);

  const closeChat = useCallback(() => {
    setMaximized(false);
    setOpen(false);
  }, []);

  const persistCustomSize = useCallback((size: { width: number; height: number } | null) => {
    try {
      if (size) window.localStorage.setItem(CHAT_SIZE_STORAGE_KEY, JSON.stringify(size));
      else window.localStorage.removeItem(CHAT_SIZE_STORAGE_KEY);
    } catch {
      // Ignore storage access errors.
    }
  }, []);

  const resetCustomSize = useCallback(() => {
    setMaximized(false);
    setCustomSize(null);
    persistCustomSize(null);
  }, [persistCustomSize]);

  const startResize = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    event.stopPropagation();
    const el = drawerRef.current;
    if (!el) return;

    const startX = event.clientX;
    const startY = event.clientY;
    const startWidth = el.offsetWidth || el.getBoundingClientRect().width;
    const startHeight = el.offsetHeight || el.getBoundingClientRect().height;
    let latestSize: { width: number; height: number } = { width: Math.round(startWidth), height: Math.round(startHeight) };
    let moved = false;

    const onMove = (moveEvent: PointerEvent) => {
      const dx = startX - moveEvent.clientX;
      const dy = startY - moveEvent.clientY;
      if (!moved) {
        if (Math.hypot(dx, dy) < 3) return;
        moved = true;
        if (maximized) setMaximized(false);
        isResizingRef.current = true;
        setResizing(true);
      }
      const vp = readViewportSize();
      const bounds = getBounds(vp.w, vp.h);
      const nextWidth = Math.round(Math.min(bounds.maxW, Math.max(bounds.minW, startWidth + dx)));
      const nextHeight = Math.round(Math.min(bounds.maxH, Math.max(bounds.minH, startHeight + dy)));
      latestSize = { width: nextWidth, height: nextHeight };
      setCustomSize(latestSize);
    };

    const stop = () => {
      isResizingRef.current = false;
      setResizing(false);
      if (moved) persistCustomSize(latestSize);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }, [getBounds, maximized, persistCustomSize, readViewportSize]);

  const handleResizeKeyDown = useCallback((event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? 48 : 24;
    if (event.key === "Enter" || event.key === " " || event.key === "Home") {
      event.preventDefault();
      resetCustomSize();
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const vp = readViewportSize();
    const bounds = getBounds(vp.w, vp.h);
    const rect = drawerRef.current?.getBoundingClientRect();
    const currentW = customSize?.width ?? rect?.width ?? bounds.minW;
    const currentH = customSize?.height ?? rect?.height ?? bounds.minH;
    const dw = event.key === "ArrowLeft" ? step : event.key === "ArrowRight" ? -step : 0;
    const dh = event.key === "ArrowUp" ? step : event.key === "ArrowDown" ? -step : 0;
    const next = {
      width: Math.round(Math.min(bounds.maxW, Math.max(bounds.minW, currentW + dw))),
      height: Math.round(Math.min(bounds.maxH, Math.max(bounds.minH, currentH + dh))),
    };
    if (maximized) setMaximized(false);
    setCustomSize(next);
    persistCustomSize(next);
  }, [customSize, getBounds, maximized, persistCustomSize, readViewportSize, resetCustomSize]);

  useEffect(() => {
    if (pathname === "/login" || pathname === "/forbidden") closeChat();
  }, [pathname, closeChat]);

  useEffect(() => {
    if (!authorized || open || !coach) return;
    let seen: string | null = null;
    try {
      seen = window.localStorage.getItem(COACH_STORAGE_KEY);
    } catch {
      // Ignore unavailable storage and show the hint.
    }
    if (seen === coach.key) return;
    const show = window.setTimeout(() => setCoachVisible(true), 1100);
    const hide = window.setTimeout(() => setCoachVisible(false), 14000);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(hide);
    };
  }, [authorized, open, coach]);

  const refreshSessions = useCallback(async () => {
    const response = await fetch("/api/chat/sessions", { credentials: "same-origin" });
    if (response.status === 401 || response.status === 403) {
      setAuthorized(false);
      setAuthStatus("denied");
      return [];
    }
    if (!response.ok) throw new Error(`Session check failed (${response.status})`);
    const payload = await response.json().catch(() => null);
    if (!payload?.ok) throw new Error("Session check returned an invalid response");
    const data = payload.data;
    const list: Session[] = Array.isArray(data) ? data : (data?.sessions ?? []);
    setSessions(list);
    if (data?.role) setRole(String(data.role));
    setAuthorized(true);
    setAuthStatus("ready");
    return list;
  }, []);

  useEffect(() => {
    const isPublicAuthPage = pathname === "/login" || pathname === "/forbidden";
    if (isPublicAuthPage) {
      needsAuthSyncRef.current = true;
      return;
    }
    if (!needsAuthSyncRef.current && authorized && authStatus === "ready") return;
    needsAuthSyncRef.current = false;

    let active = true;
    const verifySession = async () => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          // An empty list is still a successful check; only transport/server errors retry.
          await refreshSessions();
          return;
        } catch {
          if (attempt < 2) {
            await new Promise((resolve) => window.setTimeout(resolve, 250 * (attempt + 1)));
          }
        }
      }
      // Keep the launcher visible after transient failures; the next open retries.
      if (active) setAuthStatus("offline");
    };
    void verifySession();
    return () => { active = false; };
  }, [pathname, authorized, authStatus, refreshSessions]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector(".gf-confirm-backdrop")) return;
      // Escape first restores a maximized popup, then closes it.
      if (maximized) setMaximized(false);
      else closeChat();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, maximized, closeChat]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 160);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open || view !== "chat") return;
    const container = messagesRef.current;
    if (!container) return;
    container.scrollTop = container.scrollHeight;
  }, [messages.length, pending, loading, view, open]);

  const loadSession = async (id: string) => {
    setView("chat");
    setError(null);
    setConfirmingId(null);
    setEditingReview(null);
    try {
      const response = await fetch(`/api/chat/sessions/${id}`, { credentials: "same-origin" });
      const payload = await response.json();
      if (payload?.ok) {
        setSessionId(id);
        setMessages(payload.data.messages ?? []);
        setPending(payload.data.pending ?? null);
      } else {
        setError(payload?.error ?? "Could not load that conversation.");
      }
    } catch {
      setError("Could not load that conversation.");
    }
  };

  const createSession = async () => {
    setError(null);
    setConfirmingId(null);
    setEditingReview(null);
    try {
      const response = await fetch("/api/chat/sessions", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "New chat" }),
      });
      const payload = await response.json();
      if (payload?.ok) {
        setSessions((prev) => [payload.data, ...prev]);
        setSessionId(payload.data._id);
        setMessages([]);
        setPending(null);
        setEditingReview(null);
        setView("chat");
        window.setTimeout(() => inputRef.current?.focus(), 80);
      }
    } catch {
      setError("Could not start a new conversation.");
    }
  };

  const deleteSession = async (id: string) => {
    setConfirmingId(null);
    setError(null);
    try {
      const response = await fetch(`/api/chat/sessions/${id}`, { method: "DELETE", credentials: "same-origin" });
      if (!response.ok) throw new Error("Delete failed");
      setSessions((prev) => prev.filter((session) => session._id !== id));
      if (sessionId === id) {
        setSessionId(null);
        setMessages([]);
        setPending(null);
        setEditingReview(null);
        setView("chat");
      }
    } catch {
      setError("Could not delete that conversation.");
    }
  };

  const renameSession = async (id: string) => {
    const title = renameValue.trim();
    if (!title) {
      setRenamingId(null);
      return;
    }
    setError(null);
    try {
      const response = await fetch(`/api/chat/sessions/${id}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      const payload = await response.json();
      if (!payload?.ok) throw new Error("Rename failed");
      setSessions((prev) => prev.map((session) => (session._id === id ? { ...session, title } : session)));
      setRenamingId(null);
    } catch {
      setError("Could not rename that conversation.");
    }
  };

  const submit = async (payload: { message?: string; interaction?: Interaction }) => {
    if (loading) return;
    setLoading(true);
    setError(null);
    const optimistic = payload.message
      ? [...messages, { role: "user", content: payload.message } as ChatMessageView]
      : messages;
    if (payload.message) setMessages(optimistic);
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, ...payload }),
      });
      const result = await response.json().catch(() => null);
      if (response.ok && result?.ok) {
        const data = result.data;
        if (data.sessionId) setSessionId(data.sessionId);
        if (Array.isArray(data.messages)) {
          setMessages(data.messages.filter((message: ChatMessageView) =>
            message.role !== "assistant" || Boolean(message.content?.trim()) || Boolean(message.meta?.render),
          ));
        }
        setPending(data.pending ?? null);
        setEditingReview(null);
        refreshSessions().catch(() => {});
      } else {
        const fallbackError =
          response.status === 413 || response.status === 429
            ? "The assistant hit its per-minute token limit. Wait a few seconds and try again."
            : response.status === 401 || response.status === 403
              ? "Your session expired. Sign in again to continue."
              : `The assistant could not respond (HTTP ${response.status}).`;
        setError(result?.error ?? fallbackError);
        setMessages(optimistic);
      }
    } catch {
      setError("The assistant is unreachable right now.");
      setMessages(optimistic);
    } finally {
      setLoading(false);
    }
  };

  const send = () => {
    const text = input.trim();
    if (!text || loading) return;
    setInput("");
    void submit({ message: text });
  };

  const answer = (value: string | string[] | boolean) => {
    void submit({ interaction: { kind: "answer", value } });
  };

  const decide = (decision: "confirm" | "cancel") => {
    setEditingReview(null);
    void submit({ interaction: { kind: "decision", decision } });
  };

  const submitForm = (values: FormValues) => {
    void submit({ interaction: { kind: "form_submit", values } });
  };

  const saveEdits = (values: FormValues) => {
    void submit({ interaction: { kind: "form_edit", values } });
  };

  const openChat = () => {
    dismissCoach();
    if (authStatus === "offline") void refreshSessions().catch(() => {});
    setOpen(true);
  };

  const openWithPrompt = (prompt: string) => {
    openChat();
    void submit({ message: prompt });
  };

  const visibleSessions = sessions.filter((session) =>
    (session.title || "Untitled chat").toLowerCase().includes(sessionSearch.trim().toLowerCase()),
  );

  const bounds = useMemo(() => getBounds(viewport.w, viewport.h), [getBounds, viewport.w, viewport.h]);
  const drawerStyle = useMemo(() => {
    if (!open || maximized || bounds.isMobile || !customSize) return undefined;
    const rawWidth = Math.round(Math.min(bounds.maxW, Math.max(bounds.minW, customSize.width)));
    const rawHeight = Math.round(Math.min(bounds.maxH, Math.max(bounds.minH, customSize.height)));
    const snapMargin = Math.max(24, bounds.gap + 8);
    const isFull = rawWidth >= bounds.maxW - snapMargin && rawHeight >= bounds.maxH - snapMargin;
    if (isFull) {
      return {
        left: "0px",
        right: "0px",
        top: "0px",
        bottom: "0px",
        width: "auto",
        height: "auto",
        borderRadius: "0px",
      };
    }
    const right = Math.max(0, Math.min(bounds.gap, viewport.w - rawWidth));
    const bottom = Math.max(0, Math.min(bounds.gap, viewport.h - rawHeight));
    return {
      width: `${rawWidth}px`,
      height: `${rawHeight}px`,
      right: `${right}px`,
      bottom: `${bottom}px`,
    };
  }, [bounds, customSize, maximized, open, viewport.h, viewport.w]);

  // The launcher is global except on public/auth pages; it must not depend on a slow probe.
  if (!authorized || pathname === "/login" || pathname === "/forbidden") return null;

  const showBackdrop = open && (maximized || bounds.isMobile);

  return (
    <>
      {!open ? (
        <div className="gf-chat-launcher-wrap">
          {coach && coachVisible ? (
            <div className="gf-chat-coach" role="status">
              <button
                type="button"
                className="gf-chat-coach-close"
                onClick={dismissCoach}
                aria-label="Dismiss assistant suggestion"
              >
                <X size={12} aria-hidden="true" />
              </button>
              <span className="gf-chat-coach-icon" aria-hidden="true"><MessageCircle size={14} /></span>
              <p>{coach.text}</p>
              <button type="button" className="gf-chat-coach-cta" onClick={() => openWithPrompt(coach.prompt)}>
                Try me <Sparkles size={12} aria-hidden="true" />
              </button>
            </div>
          ) : null}
          <span className="gf-chat-launcher-hint" aria-hidden="true">Ask me anything</span>
          <button
            type="button"
            className="gf-chat-launcher"
            onClick={openChat}
            aria-label="Open Grainflow assistant"
          >
            <span className="gf-chat-launcher-aura" aria-hidden="true" />
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
            </svg>
            <span className="gf-chat-launcher-pulse" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {showBackdrop ? (
        <div
          className="gf-chat-backdrop"
          onPointerDown={(event) => {
            backdropPointerDownRef.current = event.target === event.currentTarget;
          }}
          onClick={(event) => {
            const startedHere = backdropPointerDownRef.current;
            backdropPointerDownRef.current = false;
            if (startedHere && event.target === event.currentTarget && !loading && !isResizingRef.current) {
              closeChat();
            }
          }}
          aria-hidden="true"
        />
      ) : null}

      <aside
        ref={drawerRef}
        className={`gf-chat-drawer${open ? " is-open" : ""}${maximized ? " is-maximized" : ""}${resizing ? " is-resizing" : ""}`}
        style={drawerStyle}
        role="dialog"
        aria-modal={maximized || bounds.isMobile ? "true" : "false"}
        aria-label="Grainflow assistant"
        aria-hidden={!open}
      >
        <button
          type="button"
          className="gf-chat-resize-dot"
          onPointerDown={startResize}
          onDoubleClick={resetCustomSize}
          onKeyDown={handleResizeKeyDown}
          aria-label="Resize assistant window from top left corner"
          title="Drag to resize · Double-click to reset"
        />
        <header className="gf-chat-header">
          <div className="gf-chat-header-main">
            {view === "sessions" ? (
              <button
                type="button"
                className="gf-chat-icon-btn"
                onClick={() => setView("chat")}
                aria-label="Back to conversation"
              >
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
            ) : (
              <span className="gf-chat-brand" aria-hidden="true"><Sparkles size={18} /></span>
            )}
            <div className="gf-chat-header-copy">
              <p className="gf-chat-title">{view === "chat" ? "Grainflow Assistant" : "Conversations"}</p>
              <p className="gf-chat-subtitle">
                <span className="gf-chat-online" aria-hidden="true" />
                {view === "chat"
                  ? authStatus === "offline" ? "Reconnecting · tap to retry" : `Online · ${role}`
                  : `${sessions.length} saved conversation${sessions.length === 1 ? "" : "s"}`}
              </p>
            </div>
          </div>
          <div className="gf-chat-header-actions">
            {view === "chat" ? (
              <button type="button" className="gf-chat-icon-btn" onClick={() => setView("sessions")} aria-label="Show conversations">
                <History size={18} aria-hidden="true" />
              </button>
            ) : null}
            <button type="button" className="gf-chat-icon-btn" onClick={() => void createSession()} aria-label="Start a new conversation">
              <Plus size={19} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="gf-chat-icon-btn"
              onClick={() => setMaximized((value) => !value)}
              aria-label={maximized ? "Restore assistant popup" : "Maximize assistant popup"}
              aria-pressed={maximized}
              title={maximized ? "Restore" : "Maximize"}
            >
              {maximized ? <Minimize2 size={17} aria-hidden="true" /> : <Maximize2 size={17} aria-hidden="true" />}
            </button>
            <button type="button" className="gf-chat-icon-btn" onClick={closeChat} aria-label="Close assistant">
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </header>

        {view === "sessions" ? (
          <div className="gf-chat-sessions">
            <button type="button" className="gf-chat-new-session" onClick={() => void createSession()}>
              <Plus size={16} aria-hidden="true" /> New conversation
            </button>
            {sessions.length > 0 ? (
              <label className="gf-chat-session-search">
                <Search size={14} aria-hidden="true" />
                <input
                  value={sessionSearch}
                  onChange={(event) => setSessionSearch(event.target.value)}
                  placeholder="Search conversations"
                  aria-label="Search conversations"
                />
              </label>
            ) : null}
            {visibleSessions.length === 0 ? (
              <div className="gf-chat-empty-note">
                <History size={22} aria-hidden="true" />
                <p>{sessions.length === 0 ? "No conversations yet." : "No matching conversations."}</p>
              </div>
            ) : (
              <ul className="gf-chat-session-list">
                {visibleSessions.map((session) => (
                  <li
                    key={session._id}
                    className={`gf-chat-session-item${session._id === sessionId ? " is-active" : ""}${confirmingId === session._id ? " is-confirming" : ""}`}
                  >
                    {renamingId === session._id ? (
                      <form
                        className="gf-chat-session-rename"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void renameSession(session._id);
                        }}
                      >
                        <input
                          value={renameValue}
                          onChange={(event) => setRenameValue(event.target.value)}
                          aria-label="Conversation title"
                          autoFocus
                          maxLength={120}
                        />
                        <button type="submit" className="gf-chat-confirm-delete" aria-label="Save title">Save</button>
                        <button
                          type="button"
                          className="gf-chat-confirm-keep"
                          onClick={() => setRenamingId(null)}
                          aria-label="Cancel rename"
                        >
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <div className="gf-chat-session-row">
                        <button type="button" className="gf-chat-session-open" onClick={() => void loadSession(session._id)}>
                          <span className="gf-chat-session-icon" aria-hidden="true"><FileText size={14} /></span>
                          <span className="gf-chat-session-text">
                            <span className="gf-chat-session-title">{session.title || "Untitled chat"}</span>
                            {session.updatedAt ? (
                              <span className="gf-chat-session-date">{formatTime(session.updatedAt)}</span>
                            ) : null}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="gf-chat-session-delete"
                          onClick={() => {
                            setRenameValue(session.title || "Untitled chat");
                            setRenamingId(session._id);
                          }}
                          aria-label={`Rename ${session.title || "conversation"}`}
                        >
                          <Pencil size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="gf-chat-session-delete"
                          onClick={() => setConfirmingId(session._id)}
                          aria-label={`Delete ${session.title || "conversation"}`}
                        >
                          <X size={15} aria-hidden="true" />
                        </button>
                      </div>
                    )}
                    <div className="gf-chat-session-confirm" aria-hidden={confirmingId !== session._id}>
                      <span>Delete this conversation?</span>
                      <button
                        type="button"
                        className="gf-chat-confirm-delete"
                        tabIndex={confirmingId === session._id ? 0 : -1}
                        onClick={() => void deleteSession(session._id)}
                      >
                        <Trash2 size={13} aria-hidden="true" /> Delete
                      </button>
                      <button
                        type="button"
                        className="gf-chat-confirm-keep"
                        tabIndex={confirmingId === session._id ? 0 : -1}
                        onClick={() => setConfirmingId(null)}
                      >
                        Keep
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <>
            <div ref={messagesRef} className="gf-chat-messages" role="log" aria-live="polite" aria-relevant="additions" tabIndex={0}>
              {messages.length === 0 && !pending ? (
                <EmptyState role={role} disabled={loading} onPick={(question) => void submit({ message: question })} />
              ) : null}

              {messages.map((message, index) => {
                const isUser = message.role === "user";
                const meta = message.meta ?? undefined;
                const isLastAnswer = !isUser && index === messages.length - 1 && !pending;
                const suggestions = meta?.render?.suggestions ?? (isLastAnswer ? FALLBACK_FOLLOWUPS : []);
                const visibleText = isUser
                  ? message.content
                  : sanitizeAssistantContent(message.content, meta?.toolCalls ?? []);
                const time = formatTime(message.createdAt);
                return (
                  <div key={message.id ?? `${message.role}-${index}`} className={`gf-chat-row ${isUser ? "is-user" : "is-assistant"}`}>
                    {!isUser ? (
                      <span className="gf-chat-avatar" aria-hidden="true"><Sparkles size={13} /></span>
                    ) : null}
                    <div className="gf-chat-message-col">
                      {!isUser ? <ReasoningToggle reasoning={meta?.reasoning} toolCalls={meta?.toolCalls} /> : null}
                      <div
                        className={`gf-chat-bubble ${isUser ? "is-user" : "is-assistant"}`}
                        title={isUser ? `Asked at ${time}` : `Replied at ${time}`}
                      >
                        {visibleText.trim() ? (
                          isUser ? visibleText : <RichText text={visibleText} />
                        ) : null}
                        {!isUser && meta?.render ? <ChatResponseView block={meta.render} /> : null}
                        {time ? (
                          <time className="gf-chat-time" dateTime={message.createdAt}>
                            {isUser ? "Asked" : "Replied"} {time}
                          </time>
                        ) : null}
                      </div>
                      {!isUser && suggestions.length ? (
                        <SuggestionPills suggestions={suggestions} disabled={loading} onPick={(question) => void submit({ message: question })} />
                      ) : null}
                    </div>
                  </div>
                );
              })}

              {pending?.kind === "question" ? (
                <QuestionCard key={pending.question.id} question={pending.question} disabled={loading} onAnswer={answer} />
              ) : null}
              {pending?.kind === "form" ? (
                <FormCard
                  key={pending.toolCallId}
                  form={pending.form}
                  disabled={loading}
                  onSubmit={submitForm}
                />
              ) : null}
              {pending?.kind === "actions" && editingReview ? (
                <FormCard
                  key={`edit-${editingReview.form.id}`}
                  form={editingReview.form}
                  initialValues={editingReview.values}
                  disabled={loading}
                  compact
                  onSubmit={saveEdits}
                  onCancel={() => setEditingReview(null)}
                />
              ) : null}
              {pending?.kind === "actions" && !editingReview ? (
                <ActionCard
                  actions={pending.actions}
                  disabled={loading}
                  onDecide={decide}
                  onEdit={setEditingReview}
                />
              ) : null}

              {loading ? (
                <div className="gf-chat-row is-assistant" aria-label="Assistant is working">
                  <span className="gf-chat-avatar" aria-hidden="true"><Sparkles size={13} /></span>
                  <div className="gf-chat-thinking-wrap">
                    <div className="gf-chat-bubble is-assistant gf-chat-thinking"><span /><span /><span /></div>
                    <p className="gf-chat-thinking-label">Thinking through your request…</p>
                  </div>
                </div>
              ) : null}

              {error ? <p className="gf-chat-error" role="alert">{error}</p> : null}
            </div>

            <div className="gf-chat-composer">
              <textarea
                ref={inputRef}
                rows={1}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    send();
                  }
                }}
                placeholder={pending ? "Answer above, or type something else…" : "Ask Grainflow anything…"}
                aria-label="Message the assistant"
                autoComplete="off"
              />
              <button type="button" className="gf-chat-send" onClick={send} disabled={loading || !input.trim()} aria-label="Send message">
                <Send size={18} aria-hidden="true" />
              </button>
            </div>
          </>
        )}
      </aside>
    </>
  );
}
