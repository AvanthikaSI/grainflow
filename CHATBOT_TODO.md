# Chatbot Integration — TODO & Verification

Goal: a right-side, session-based, role-aware conversational assistant that can perform **every**
functionality in the app through tools, keeps conversation context, uses **Groq + LangGraph**
(`openai/gpt-oss-120b`), enforces RBAC on both tool listing and execution, and can ask structured
clarifying questions (text / radio / checkbox / confirm).

## A. Provider & orchestration

- [x] `src/lib/llm.ts` — Groq chat model via `@langchain/groq` (`GROQ_API_KEY`, `GROQ_MODEL=openai/gpt-oss-120b`, optional `GROQ_API_BASE`).
- [x] `src/lib/chat-agent.ts` — LangGraph `StateGraph` (agent ⇄ tools) with a pending-interaction gate.
- [x] `.env.example` — document Groq variables.

## B. Tool coverage (every app functionality is a tool)

- [x] Generic CRUD tools for every model resource (list / get / create / update / delete where allowed).
- [x] Dashboard, settings, navigation/profile/capabilities.
- [x] Orders: detail, approve (with line overrides), reject.
- [x] Invoices: detail, cancel, e-invoice, PDF link, WhatsApp share.
- [x] Production: plan, run detail, reverse.
- [x] Stock: summary, ledger, batches, reconcile.
- [x] Planning & alerts.
- [x] Reports: get payload, export (CSV/XLSX/PDF), costing report + export, Tally export.
- [x] Audit logs + audit meta.
- [x] Health.
- [x] Chat sessions: list / rename / delete / export transcript.
- [x] `ask_user` (text / single choice / multi choice / confirm).
- [x] `get_resource_schema` field guide so the model can build valid payloads.

## C. RBAC

- [x] Tool list is filtered by the signed-in role (`getChatTools(role)`).
- [x] Every tool re-checks its permission at execution time (central gate in `tool()` plus scoped CRUD/service helpers).
- [x] Salesman row-level scoping (orders, visits, invoices, dispatches, customers, price list).
- [x] Chat sessions are scoped by `userId` **and** `role`; no cross-role leakage.
- [x] Add `chat.read` / `chat.write` permissions for all roles.
- [x] Unit tests for role-filtered tool sets and permission enforcement.

## D. Context & structured clarification

- [x] Full message history (user / assistant / tool) persisted per session and replayed to the model.
- [x] Pending question persisted on the session; answer resumes the graph.
- [x] Pending write actions persisted; confirm/cancel resumes the graph and executes the **same** tool.
- [x] Structured question renderer (radio, checkbox, text, confirm) in the UI.
- [x] Confirmation card for every mutating tool (create/update/delete/approve/cancel/reverse/etc.).

## E. UI

- [x] Right-side slide-over panel opened from a bottom launcher.
- [x] Session list with new / select / delete.
- [x] Message bubbles, tool activity, thinking state.
- [x] Structured question + confirmation cards.
- [x] Keyboard (Esc closes), focus management, ARIA labels, reduced motion, touch-friendly 16px input.
- [x] Hidden for unauthenticated users.

## F. Verification

- [x] `npm run typecheck` — passes (exit 0).
- [x] `npm test` — 19 files / 80 tests passed (includes 14 new chat-agent tests).
- [x] `npm run lint` — no ESLint warnings or errors.
- [x] `npm run build` — production build succeeds (18 static pages).
- [x] Tool inventory — no duplicate tool names; admin 101, accountant 68, owner 65, production 45, salesman 36.

## Notes

- Set `GROQ_API_KEY` in `.env.local` (get one from https://console.groq.com/keys). The assistant
  returns a friendly setup message until the key is present. `GROQ_MODEL` defaults to
  `openai/gpt-oss-120b`.
- No live LLM call was made during verification (no API key supplied). Set the key and click the
  launcher to exercise a real end-to-end conversation.
