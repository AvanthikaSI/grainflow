# Chatbot UI & Interaction Upgrade — Plan & Completion

Goal: make the assistant a real, polished chatbot that renders **context-appropriate UI components**
per answer, exposes **collapsible reasoning + tool-call traces**, uses **inline confirmation for session
deletion** and a **custom blurred confirmation modal everywhere else**, shows **hover timestamps**,
persists every conversation per user, and has a **premium animated empty state with follow-up pills**.

## 1. Structured response rendering
- [x] 1.1 `src/lib/chat-render.ts`: shared typed render block (`table | list | cards | accordion | carousel | flow | stats | timeline | text`) with a defensive normalizer.
- [x] 1.2 `present_data` meta tool in `src/lib/chat-tools.ts` (available to every role) that accepts the typed block; `buildSystemPrompt` instructs component choice, paisa formatting and 2–4 follow-ups.
- [x] 1.3 LangGraph `render` state captured in `runChatTurn` and returned to the API.
- [x] 1.4 Assistant `meta.render` persisted via `annotateLastAssistant`; `meta` exposed by both chat APIs.
- [x] 1.5 `src/components/chat-response.tsx` `ChatResponseView` renders all nine variants with existing design tokens (no ghost cards, no `transition: all`, `tabular-nums` on numbers).
- [x] 1.6 Follow-up pills under each answer, wired to send the next question; role-aware fallback pills if the model omits suggestions.

## 2. Reasoning + tool-call trace
- [x] 2.1 `extractReasoning` reads Groq `reasoning_content` / `reasoning` / `reasoningContent` and reasoning content parts defensively.
- [x] 2.2 Tool **names only** collected in the graph (`present_data`, reads, `ask_user`, write tools) plus confirmed actions from a resumed turn (`priorToolCalls`). No args or results are stored in the trace.
- [x] 2.3 `meta.reasoning` + `meta.toolCalls` persisted on the assistant message.
- [x] 2.4 Single-line collapsed-by-default "Thinking · N tool calls" `<details>` toggle; expands to reasoning text + ordered tool-name list.

## 3. Chatbot shell redesign
- [x] 3.1 Slide-over drawer: brand, role/online status, history + new-chat + close actions, message log, composer; Escape closes (unless a confirmation modal is open), focus moves to composer.
- [x] 3.2 Session list: search, new chat, inline rename (PATCH API), inline delete confirmation with a red sliding bar (no popup).
- [x] 3.3 Message bubbles with assistant avatar, grouped columns and timestamps revealed at the bottom on hover / focus.
- [x] 3.4 Structured question cards (text / single / multi / confirm / custom other) and write-action confirmation cards polished with the app's tokens.
- [x] 3.5 Keyboard, focus management, ARIA, reduced-motion and touch rules per `AGENTS.md`.

## 4. Confirmation modal (no native prompts)
- [x] 4.1 `src/components/confirm-dialog.tsx`: `ConfirmProvider` + `useConfirm()` with centred `alertdialog`, dimmed + blurred backdrop, Esc/Enter, focus trap and focus restore.
- [x] 4.2 Provider mounted once in `app/layout.tsx`.
- [x] 4.3 All native prompts removed: record disable/actions (`resource-workspace`), production reversal, invoice cancellation, queued-order discard, and sign-out in both `sign-out-button` and `app-shell`.
- [x] 4.4 Chat session deletion uses the inline row confirmation, not the modal; deletion only occurs on the second (red Delete) click.

## 5. Persistence & timestamps
- [x] 5.1 Sessions/messages scoped by `userId` **and** `role` on every read, write, rename and delete.
- [x] 5.2 `createdAt` returned with each UI message; formatted "Asked/Replied …" tooltip rendered at the bottom of every bubble.

## 6. Empty conversation page
- [x] 6.1 Premium empty state: animated brand mark, headline, floating example prompts that fade and drift right→left with staggering.
- [x] 6.2 Role-aware starter prompt grid with icons plus the composer.
- [x] 6.3 Follow-up pills after answers, wired to send the next question.

## 7. Verification
- [x] 7.1 `npx tsc --noEmit` — exit 0.
- [x] 7.2 `npm test` — 20 files / 92 tests passed (12 new tests in `tests/unit/chat-render.test.ts` for block normalization, reasoning extraction, tool-name-only trace, `present_data` availability and prompt guidance).
- [x] 7.3 `npm run lint` — no warnings or errors.
- [x] 7.4 `npm run build` — compiled successfully, 18/18 static pages generated.
- [x] 7.5 Manual checklist: every item above is implemented; no native `confirm()` / `prompt()` remains in `src/`.
