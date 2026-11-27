# Chatbot Guided Forms, Review & Confirmation — Plan & Completion

Goal: turn the assistant into a world-class guided operator. When the user asks to create an order,
item, record, payment, production run, etc., the assistant collects **all required context in one
validated form**, then shows a **review card** with every value, an **edit** path that re-opens the
prefilled form, and a **confirmation** gate before anything is written. Add contextual "use me"
nudges and a glowing launcher, then audit role-based data access.

## 1. Shared form contract & validation
- [x] 1.1 `src/lib/chat-form.ts`: typed `FormSchema` / `FormField` (text, textarea, number, integer, paisa, date, select, multiselect, boolean), `FormReview`, normalization from untrusted model output (12 fields max, 40 options max, safe keys, bounded strings), per-field validation (required, min/max, pattern, options, dates, paisa decimal places), dotted `argKey` support (e.g. `lines.0.productId`) and rupees→paisa conversion.
- [x] 1.2 Server-side validation reused by the API (`form_submit` / `form_edit`) so the UI can never bypass constraints.
- [x] 1.3 `tests/unit/chat-form.test.ts`: 13 tests covering normalization, validation, mapping, review formatting, defaults, tool availability and prompt guidance.

## 2. Guided form tool + agent wiring
- [x] 2.1 `collect_form` meta tool (all roles) with `title`, `description`, `intent`, `toolName`, `fields`, `submitLabel`, `suggestions`; every constraint can be expressed in field help.
- [x] 2.2 LangGraph state captures `pendingForm` / returned `form`; `collect_form` produces an `awaiting_form` tool result and stops the loop.
- [x] 2.3 System prompt: when a request needs several inputs, always use `collect_form` (never drip questions), state every constraint in field help, and name the intended write tool.

## 3. API flow — form → review → edit → confirm
- [x] 3.1 `pending.kind === "form"` persisted with schema and returned by `/api/chat` and session loading.
- [x] 3.2 `form_submit`: validates, maps args (including nested paths), records values in the tool message so the agent has full context, then builds a deterministic **review action** for write tools (no duplicate LLM write calls). Read-tool forms execute immediately and the agent answers.
- [x] 3.3 `form_edit`: validates edited values, remaps args, refreshes the review card, stays in review (no write).
- [x] 3.4 `decision: confirm` executes the mapped tool from the role-filtered tool list (RBAC rechecked) and resumes the agent with the result for a rich final answer; `cancel` abandons safely.
- [x] 3.5 Review payload includes labelled, formatted values (`formatFormValue`, rupees for paisa fields) for every field.

## 4. UI components
- [x] 4.1 `src/components/chat-form.tsx` `FormCard`: all fields at once, grouped in a responsive grid, inline validation/help, `aria` wiring, 16px touch inputs, submit disabled while loading, keyboard submit.
- [x] 4.2 `ReviewCard`: every value in a labelled table, "Looks good — proceed", "Edit details" (re-opens the prefilled form in place), and "Cancel".
- [x] 4.3 Wired new interaction kinds into `Chatbot` state/submit while keeping existing question cards and write-confirm cards working. Fixed session rename so `onBlur` no longer cancels before Save.
- [x] 4.4 Styles using design tokens, transitions <200ms, `:active` feedback, reduced-motion and touch rules per `AGENTS.md`.

## 5. Discoverability & launcher
- [x] 5.1 Glowing animated launcher: gradient fill, rotating conic aura, pulse ring, "Ask me anything" hint; hover/active/reduced-motion handled.
- [x] 5.2 Contextual coach bubble based on the current route (orders, production, finance, stock), with "Try me" that opens the drawer and sends a role-appropriate prompt, dismiss button, auto-hide and localStorage memory.
- [x] 5.3 Role-aware starter grids (including a guided-create starter), no obstruction of page controls on small screens.

## 6. Role-based data access audit
- [x] 6.1 Audited API routes, services and chat tools for `userId` + `role` scoping. Layered checks are sound: permission matrix → middleware/page guards → `requireApiAccess` → service row scope → chat tool RBAC with confirmation for writes.
- [x] 6.2 **Fixed:** chat `list_*` tools applied caller filters (`salesmanId`, `orderId`, `invoiceId`, `q`) *after* role scoping, letting a salesman read another salesman's rows via the assistant. Scoping now runs last and `$or` search clauses are combined via `$and`.
- [x] 6.2 **Fixed:** `get_orders`/`get_visits`/`get_invoices`/`get_dispatches` compared populated Mongoose refs as strings (always denied legitimate owners); refs are now compared by `_id`.
- [x] 6.2 **Fixed:** chat `create_visits` stripped the forced `salesmanId` during Zod parse; it is now set after parsing.
- [x] 6.2 **Fixed:** generic `PATCH /api/payments` could bypass `recordPayment` invariants; payment updates are now explicitly disabled (405) and creation still goes through the service.
- [x] 6.2 `/api/health` documented as an intentionally public liveness probe (status only, no tenant data).
- [x] 6.3 `tests/integration/chat-scope.test.ts`: 5 regression tests for hostile list args, assignment scope with search and id-level denial.

## 7. Verification
- [x] 7.1 `npx tsc --noEmit` — exit 0.
- [x] 7.2 `npm test -- --run` — **22 files / 110 tests passed** (13 new form tests, 5 new role-scope tests).
- [x] 7.3 `npm run lint` — no warnings or errors.
- [x] 7.4 `npm run build` — compiled successfully, 18/18 static pages generated (after clearing a stale `.next` cache).
- [x] 7.5 Manual checklist: every item above is implemented; no native `confirm()` / `prompt()` remains in `src/`.
