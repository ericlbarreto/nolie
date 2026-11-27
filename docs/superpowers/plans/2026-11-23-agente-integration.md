# Agente Screen Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish wiring the family "Agente" screen to the real API: real caregivers everywhere, visible errors, confirming held messages from the panel, real conversations with the agent, and "Levar para a consulta".

**Architecture:** Two areas, two workers. The **back-end worker** adds routes to the active-listening module (`api/src/voice`), all under `/api/persons/:personId/...` next to the existing person routes, and publishes the existing live message (`voice_updated`) after every write. The **front-end worker** changes only `web/src/features/agente`, `web/src/routes/agente.tsx` and `web/src/features/settings`; it reads the routes through `web/src/lib/api.ts` and TanStack Query keys under `["voice", ...]`, which `/ws/dashboard` already invalidates. Front tasks F3–F5 are written against the contract below and run after B1–B3 land.

**Tech Stack:** Fastify 5, Zod 4, MongoDB (mongoose driver, `voice_*` collections), Vitest (API tests with `MONGO_MEMORY=1`); React 19 + Vite, TanStack Query, Tailwind, motion, Vitest (web, pure helpers only).

**Spec:** this conversation's findings, recorded in `docs/20-ui-to-api-map.md` and `docs/27-active-listening-api.md`; gaps confirmed in the browser on 2026-11-23 (actions always as `cg_maria`, errors swallowed, only 3 hard-coded caregivers, held messages only resolvable by WhatsApp link, chats simulated, "Levar para a consulta" had no route).

## Global Constraints

- Repository text (code, comments, docs, commits) in English; every string the user sees in pt-BR (`AGENTS.md`).
- Report, never diagnose: no cause, no judgement ("normal", "preocupante"), no medication or dose advice in any copy or agent answer (`AGENTS.md` rule 4).
- Synthetic data only; never call real providers in tests.
- Back-end worker edits only `api/`, `shared/src` (only if unavoidable) and `docs/20-ui-to-api-map.md`, `docs/27-active-listening-api.md`. Front-end worker edits only `web/src/features/agente/**`, `web/src/routes/agente.tsx`, `web/src/features/settings/**`. Neither touches `web/src/features/painel`, `web/src/features/alerta`, `web/src/routes/painel.tsx`, `web/src/routes/alerta.tsx`, `web/src/lib/demo-store.ts` (the Painel worker owns them). `web/src/lib/api.ts`: append only, never change existing exports.
- New person routes use the existing guard in `registerPersonRoutes` (bearer `DEMO_TOKEN` when set), `known(personId)` → 404 `person_not_found`, Zod parse → 400 `invalid_request`, and call `changed(deps, personId)` after every successful write.
- Caregiver ids are the server's (`cg_maria`, `cg_pedro`, `cg_ana` in the seed). Unknown caregiver → 400 `unknown_caregiver`.
- The acting caregiver in the web app is `CAREGIVER_ID` from `web/src/lib/api.ts` (env `VITE_CAREGIVER_ID`, default `cg_maria`).
- Without `VITE_API_URL` the web app must keep working on its fixtures exactly as today.
- Do not run anything against the MongoDB in `api/.env.voice` from tests. Do not commit unless the human asked; commit steps below are for when they do.

## Execution Layout

- Base: branch `feat/agente-live-insights` (the Insights / "Quem cuida do quê" work and the fixes of 2026-11-23), committed before any worktree is cut.
- Back worker: worktree `../nolie-wt-agente-api`, branch `feat/agente-api`, tasks B1–B4.
- Front worker: worktree `../nolie-wt-agente-web`, branch `feat/agente-web`, tasks F1–F2 now; F3–F5 after `feat/agente-api` is merged into it.
- Workers run unit tests and typecheck only (`MONGO_MEMORY=1` for the API); they do not start servers on 4000/5173. Browser checks happen in the main checkout after merging (Wave 3).
- Each worktree needs `pnpm install` at its root; the API worker copies nothing from `api/.env.voice`.

## API Contract (shared by both workers)

```
GET  /api/persons/:pid/messages/:eventId      + confirmation: null | { kind: "simple" | "medication", suggested: string | null,
                                                  medication_options: { id: string; name: string; dose: string | null }[] }
POST /api/persons/:pid/messages/:eventId/confirm   { caregiver_id, medication_id?, medication_name?, medication_dose? } → { ok: true }
     404 message_not_found · 409 not_waiting · 400 medication_required · 400 unknown_caregiver
POST /api/persons/:pid/messages/:eventId/reject    { caregiver_id } → { ok: true }   (same errors, minus medication)

GET    /api/persons/:pid/agent/conversations              → { items: ConversationSummary[] }  newest first
POST   /api/persons/:pid/agent/conversations              { caregiver_id, text? } → Conversation
GET    /api/persons/:pid/agent/conversations/:cid         → Conversation
POST   /api/persons/:pid/agent/conversations/:cid/messages { caregiver_id, text } → Conversation
DELETE /api/persons/:pid/agent/conversations/:cid         → { ok: true }
     404 conversation_not_found · 400 invalid_request (text 1..1000 chars)
  ConversationSummary = { id, title, created_at, updated_at, caregiver_id, caregiver_name, preview }
  Conversation = ConversationSummary minus preview + { messages: { id, from: "user" | "agent", at, text?: string, paragraphs?: string[] }[] }
  title = first user text clipped to 40 chars (ending "…"), else "Nova conversa"

GET  /api/persons/:pid/insights                   + next_appointment: null | { id, starts_at, label, place: string | null, noted: string[] }
     label = São Paulo weekday + hour, e.g. "quinta, 15h" or "quinta, 15h30"
POST /api/persons/:pid/appointments/:appointmentId/notes  { caregiver_id, label, text } → { ok: true, noted: string[] }
     idempotent per label · 404 appointment_not_found
```

## Review Focus

- Two caregivers act on the same task at once: the second gets 409 `task_already_done`; the screen says "Outra pessoa já marcou essa tarefa como feita." and shows the server state (F2).
- A held medication message confirmed with no medication chosen: 400 `medication_required` from the API (B1 test), and the screen does not enable "Confirmar" until one is chosen or typed (F3).
- A conversation question about something never recorded (e.g. "Ele caiu?"): the rules answer says nothing was recorded about it; never invents (B2 test `answers honestly when nothing was recorded`).
- The LLM call times out or returns an error: the reply falls back to the rules answer and the route still answers 200 (B2 test `falls back to rules when the LLM fails`).
- A caregiver that is not Maria, Pedro or Ana exists in the database: shown by name in "Quem cuida", the assign menu, owners and "Feito por" (F1 test `personLabel falls back to the server name`).

## File Structure

| File | Owner | Responsibility |
|---|---|---|
| `api/src/voice/check.ts` (new) | back | `applyMedicationChoice`, `confirmationOf` — shared by the WhatsApp link routes and the panel routes |
| `api/src/voice/routes.ts` | back | link routes call `check.ts` instead of inline code |
| `api/src/voice/person-routes.ts` | back | `/messages/:id/confirm|reject`, `confirmation` on detail, `next_appointment` on insights, `/appointments/:id/notes` |
| `api/src/voice/conversations.ts` (new) | back | conversation storage helpers + `Answerer` (rules and Claude) |
| `api/src/voice/conversation-routes.ts` (new) | back | the 5 conversation routes |
| `api/src/voice/index.ts` | back | registers conversation routes |
| `api/src/voice/store.ts` | back | `voice_conversations` collection; `caregiver_notes` on appointments |
| `api/src/voice/summary.ts` | back | checklist includes caregiver notes |
| `api/test/voice/panel-check.test.ts`, `conversations.test.ts`, `appointment-notes.test.ts` (new) | back | tests |
| `web/src/features/agente/people.ts` (new) | front | caregiver registry: `registerPeople`, `personLabel`, `viewer()` |
| `web/src/features/agente/notice.tsx` (new) | front | toast for failed actions |
| `web/src/features/agente/check-card.tsx` (new) | front | "Conferir" card on a held message |
| `web/src/features/agente/chat-live.ts` (new) | front | conversation queries/mutations + mapping to `Conversation` |
| existing `data.ts`, `state.ts`, `live.ts`, `provider.tsx`, `tasks.tsx`, `recados.tsx`, `pages.tsx`, `insights.tsx`, `lateral.tsx`, `conversation-modal.tsx` | front | use the above |

---

## Wave 1 (parallel): B1 → B2 → B3 → B4 (back worker) ‖ F1 → F2 (front worker)

### Task B1: Confirm or correct a held message from the panel

**Files:**
- Create: `api/src/voice/check.ts`
- Modify: `api/src/voice/routes.ts` (the `/v1/check/:token/medication` body, ~lines 253–270), `api/src/voice/person-routes.ts`
- Test: `api/test/voice/panel-check.test.ts`

**Interfaces:**
- Produces: `applyMedicationChoice(deps: Deps, ev: EventRow, choice: { medication_id?: string; medication_name?: string; medication_dose?: string }): Promise<boolean>` (false = nothing usable chosen); `confirmationOf(deps: Deps, ev: EventRow, actions: ActionRow[]): Promise<MessageConfirmation | null>`; `MessageItem`/detail gets `confirmation`.

- [ ] **Step 1: Write the failing tests** (boot like `wiring.test.ts`: real `buildApp`, `extractFn: null`, fake clock)

```ts
test("a held simple message is confirmed from the panel and its actions run")
  // say "Faltou o remédio." → detail.confirmation.kind === "medication"; say an ambiguous non-med phrase the rules hold
  // (use an existing held case from flow.test.ts) → confirmation.kind === "simple"
  // POST /confirm { caregiver_id: "cg_maria" } → 200 { ok: true }; after settle(): detail.status !== "waiting", confirmation === null
test("medication confirmation needs a medication")
  // POST /confirm { caregiver_id: "cg_maria" } on the medication case → 400 { error: "medication_required" }
  // POST /confirm { caregiver_id: "cg_maria", medication_name: "Losartana", medication_dose: "50 mg" } → 200; then the task exists
test("reject cancels the held actions")            // POST /reject → 200; detail.status === "rejected"
test("errors")  // unknown event → 404 message_not_found; confirm twice → 409 not_waiting; caregiver "cg_x" → 400 unknown_caregiver
test("the WhatsApp link still works")              // existing /v1/check/:token/medication path, unchanged behaviour
```

- [ ] **Step 2: Run** `cd api && MONGO_MEMORY=1 npx vitest run test/voice/panel-check.test.ts` — Expected: FAIL (404 on the new routes).
- [ ] **Step 3: Implement** `check.ts` by moving the medication-patch logic out of the link route (same cleaning regex, `medication_source: "checker"`), then `confirmEvent(deps, ev.id, { fromChecker: true, wait: false })`. `confirmationOf` returns `null` unless `ev.status === "pending"` and an action is `needs_confirmation` (or `ev.held`); kind "medication" when `ev.type` is `medication_out|medication_missed` and `!ev.details.medication_name`; `medication_options` from `store.medsOf`. Add the two routes and the field. Link route calls `applyMedicationChoice` (map its `registry_id`/`name`/`dose` to the new names).
- [ ] **Step 4: Run** the new file and `MONGO_MEMORY=1 npx vitest run test/voice` and `npx tsc --noEmit` — Expected: all PASS.
- [ ] **Step 5: Commit** `feat(api): confirm or correct a held message from the panel`

### Task B2: Conversations with the family agent

**Files:**
- Create: `api/src/voice/conversations.ts`, `api/src/voice/conversation-routes.ts`
- Modify: `api/src/voice/store.ts` (collection `conversations` in `this.c`), `api/src/voice/index.ts` (register after `registerPersonRoutes`, same guard and `known`)
- Test: `api/test/voice/conversations.test.ts`

**Interfaces:**
- Produces: `interface AgentContext { personName: string; messages: { at: string; quote: string; category: string; status: string }[]; openTasks: { title: string; owner: string | null }[]; weekText: string; upcoming: { label: string; title: string }[] }`; `buildAgentContext(deps: Deps, directory: PeopleDirectory, personId: string): Promise<AgentContext>`; `type Answerer = (question: string, ctx: AgentContext) => Promise<string[]>`; `rulesAnswerer: Answerer`; `claudeAnswerer(o: { apiKey: string; model: string; timeoutMs?: number; fetchImpl?: typeof fetch }): Answerer` (falls back to `rulesAnswerer` on any failure); `registerConversationRoutes(app, { deps, directory, answerer, demoToken })`.

- [ ] **Step 1: Write the failing tests**

```ts
test("create with text answers at once")        // POST { caregiver_id:"cg_maria", text:"Tem alguma pendência?" } → messages.length === 2,
                                                // messages[1].from === "agent", paragraphs.length 1..3, title === "Tem alguma pendência?"
test("list, read, append, delete")              // GET list newest first with preview; POST /messages adds 2; DELETE → 200 then GET → 404
test("rules answerer uses only stored data")    // after say("O remédio da pressão tá acabando."), question "E o remédio?" → a paragraph
                                                // contains the literal quote "o remédio da pressão tá acabando"
test("answers honestly when nothing was recorded") // fresh person, "Ele dormiu bem?" → joined paragraphs match /nada registrado|não contou/i
test("falls back to rules when the LLM fails")  // claudeAnswerer with fetchImpl rejecting → returns rulesAnswerer's paragraphs
test("validation")                              // text "" → 400; 1001 chars → 400; unknown cid → 404 conversation_not_found
```

- [ ] **Step 2: Run** `MONGO_MEMORY=1 npx vitest run test/voice/conversations.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** Rules intents (case-insensitive, first match): sleep `noite|dorm|sono`, pending `pend|tarefa|falta fazer`, medication `rem[eé]dio`, appointment `consulta|m[eé]dico|exame`, week `semana|resumo`, symptoms `tont|dor|sintoma`; each answers with counts + literal quotes from `AgentContext`, else "Nada registrado sobre isso nos últimos 7 dias." Fallback paragraph lists what it can answer. Claude: Messages API like `extract/llm.ts`, `max_tokens` 400, timeout 15 000 ms, system prompt (pt-BR) = answer only from the given data; say when the data does not say; never diagnose; never recommend or dose medication; send health doubts to the doctor; 1–3 short paragraphs for a family member. Split the reply on blank lines into paragraphs. Choose `claudeAnswerer` when `cfg.anthropicKey` is set, else `rulesAnswerer`.
- [ ] **Step 4: Run** tests + full `test/voice` + `tsc` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): conversations with the family agent`

### Task B3: Bring a weekly insight to the next appointment

**Files:**
- Modify: `api/src/voice/store.ts` (`AppointmentRow.caregiver_notes?: { label: string; text: string; caregiver_id: string; at: string }[]`, `addAppointmentNote(id, note)` idempotent by label), `api/src/voice/person-routes.ts`, `api/src/voice/summary.ts` (`appointmentChecklist` appends notes as items with the caregiver's name)
- Test: `api/test/voice/appointment-notes.test.ts`

**Interfaces:**
- Produces: `next_appointment` on insights (contract above); `POST /appointments/:appointmentId/notes`.

- [ ] **Step 1: Write the failing tests**

```ts
test("insights show the next appointment")   // say "Minha consulta ficou pra quinta às três." (clock Sun 2026-11-15)
                                              // → insights.next_appointment.label === "quinta, 15h", noted: []
test("a note is stored once and reaches the checklist") // POST notes { caregiver_id:"cg_maria", label:"tontura",
                                              // text:"Ele falou de tontura 3 vezes esta semana" } twice → noted === ["tontura"];
                                              // GET /api/voice/v1/appointments/:id/checklist contains that text
test("no future appointment → null; unknown id → 404 appointment_not_found")
```

- [ ] **Step 2–4:** run (FAIL) → implement (next = first appointment with `starts_at_utc > now`) → run tests + `test/voice` + `tsc` (PASS).
- [ ] **Step 5: Commit** `feat(api): bring an insight to the next appointment`

### Task B4: Document the routes

**Files:** `docs/27-active-listening-api.md` (routes section), `docs/20-ui-to-api-map.md` (Agente rows: conversations and "Conferir" now implemented).
- [ ] **Step 1:** Add the contract block above (as implemented) and one line per route. **Step 2: Commit** `docs: agente routes (confirm, conversations, appointment notes)`

### Task F1: Real caregivers everywhere

**Files:**
- Create: `web/src/features/agente/people.ts`, `web/src/features/agente/people.test.ts`
- Modify: `data.ts` (`PersonId = string`), `state.ts` (`personById` → delegate to `personLabel`; reducer uses `viewer()`), `live.ts` (ids are server caregiver ids; drop `toPersonId`/`toCaregiverId` mapping to the trio; `take`/`done` send `CAREGIVER_ID`), `provider.tsx` (register people from `useLiveMembers` and from task owners), `tasks.tsx` (menu roster from the registry), `lateral.tsx`

**Interfaces:**
- Produces: `registerPeople(list: { id: string; name: string; role?: string }[]): void`; `personLabel(id: string): { id: string; name: string; role: string; initial: string }` (unknown id → `{ name: "Alguém", initial: "?" }` until registered); `viewer(): string` (`CAREGIVER_ID` with the API on, `"maria"` without).

- [ ] **Step 1: Write the failing test** `people.test.ts`: `personLabel falls back to the server name` — `registerPeople([{ id: "cg_joao", name: "João", role: "vizinho" }])` → `personLabel("cg_joao")` equals `{ id: "cg_joao", name: "João", role: "vizinho", initial: "J" }`; unknown → name `"Alguém"`.
- [ ] **Step 2: Run** `cd web && npx vitest run src/features/agente/people.test.ts` — FAIL.
- [ ] **Step 3: Implement** and switch every `personById`/`people`/`viewerId` use listed by `grep -rn "personById\|viewerId\|\bpeople\b" web/src/features/agente` to the registry. Demo fixtures register `maria/pedro/ana` at module load.
- [ ] **Step 4: Verify** `npx vitest run` and `npx tsc --noEmit` PASS; in the browser with `VITE_CAREGIVER_ID=cg_ana`, "Eu cuido disso" stores `owner.caregiver_id === "cg_ana"` (check with `curl .../tasks/:id`).
- [ ] **Step 5: Commit** `feat(web): Agente uses the server's caregivers and the signed-in caregiver`

### Task F2: Say when an action fails

**Files:** Create `notice.tsx`; modify `live.ts` (`useLiveDispatch(dispatch, onError: (message: string) => void)`), `provider.tsx` (render `<Notice>`).

**Interfaces:** Produces `errorMessage(status: number, code: string | undefined): string`.

- [ ] **Step 1: Failing test** `notice.test.ts`: `errorMessage(409, "task_already_done") === "Outra pessoa já marcou essa tarefa como feita."`; `errorMessage(0, undefined) === "Sem conexão com o servidor. Nada foi salvo."`; any other → `"Não deu para salvar. A tela voltou ao que está no servidor."`
- [ ] **Step 2–3:** run (FAIL) → implement: `apiPost` rejection (`ApiError.status`; read the JSON `error` code when present — append an `apiError` helper to `lib/api.ts` if needed) calls `onError`, then invalidates `["voice"]`. `<Notice>` = fixed bottom toast, `role="alert"`, dismiss button "Fechar", auto-hide 6 s, respects safe-area inset.
- [ ] **Step 4: Verify** tests + tsc; browser: stop the API, click "Eu cuido disso" → toast "Sem conexão com o servidor. Nada foi salvo."
- [ ] **Step 5: Commit** `feat(web): show when a task action is not saved`

## Wave 2 (front worker, after B1–B3)

### Task F3: "Conferir" on a held message

**Files:** Create `check-card.tsx`; modify `pages.tsx` (recado detail), `recados.tsx` (row status links to the detail), `agent-steps.tsx` (detail type gets `confirmation`).

- [ ] **Step 1:** In the recado detail, when `confirmation` is not null render a card: title "Conferir o que ele disse", the literal quote, and for `simple` buttons **Certo** (confirm) and **Não é isso** (reject); for `medication` a radio list of `medication_options` ("{name} {dose}") plus a text field "Ou digite o remédio" prefilled with `suggested`, and **Confirmar remédio** disabled until one is chosen or typed, plus **Não é isso**. Success → status line "Pronto. O agente vai seguir." and invalidate `["voice"]`; failure → F2 notice.
- [ ] **Step 2: Verify** tsc; browser: `fake-listener say "Faltou o remédio." --confirm`, open the held recado, choose Losartana → `curl .../messages/:id` shows `confirmation: null` and a task appears.
- [ ] **Step 3: Commit** `feat(web): confirm a held message from the panel`

### Task F4: Real conversations

**Files:** Create `chat-live.ts`; modify `provider.tsx` (`send`, `openChat`, delete call the API when live; the canned reply only without API), `conversation-modal.tsx`, `lateral.tsx` (`ConversationsCard` from the list).

**Interfaces:** Produces `toConversation(c: ApiConversation, now: Date): Conversation` (day group "Hoje" / "Ontem" / "Esta semana" from `updated_at`, `meta` "15h02 · Maria", `sideMeta` "Hoje, 15h02 · Maria"); hooks `useConversations()`, `useConversation(id)`, mutations `createConversation`, `sendMessage`, `deleteConversation`.

- [ ] **Step 1: Failing test** `chat-live.test.ts`: `toConversation` of an API conversation updated 2026-11-23T18:02:00Z with now 2026-11-23T20:00:00Z → `day === "Hoje"`, `meta === "15h02 · Maria"`; one updated the previous day → `"Ontem"`.
- [ ] **Step 2–3:** run (FAIL) → implement; while waiting for the reply keep the existing typing indicator; on failure the F2 notice and the typed text stays in the box.
- [ ] **Step 4: Verify** tests + tsc; browser: ask "Tem alguma pendência?" → the answer lists the open tasks by name; reload → the conversation is still there; delete it → gone after reload.
- [ ] **Step 5: Commit** `feat(web): conversations with the agent on real data`

### Task F5: "Levar para a consulta"

**Files:** modify `insights.tsx` (`LiveInsights`), `live.ts` (`ApiInsights.next_appointment`).

- [ ] **Step 1:** When `next_appointment` exists and the main highlight's label is not in `noted`, show **Levar para a consulta de {label}** (e.g. "Levar para a consulta de quinta, 15h") → POST notes `{ caregiver_id: CAREGIVER_ID, label: main.label, text: highlightTitle(main) }`; when noted, show the check "Anotado para a consulta de {label}". No appointment → no button.
- [ ] **Step 2: Verify** tsc; browser: with an appointment recorded, click → `GET /api/voice/v1/appointments/:id/checklist` contains the text; reload keeps "Anotado…".
- [ ] **Step 3: Commit** `feat(web): bring an insight to the next appointment`

## Wave 3: Integration check (coordinator)

- [ ] Run `cd api && MONGO_MEMORY=1 npx vitest run && npx tsc --noEmit`; `cd web && npx vitest run && npx tsc --noEmit` — all PASS.
- [ ] With API + web running, repeat the browser checks of F1–F5 and the 2026-11-23 read checks (counts on `/agente` equal the API's), on synthetic data only.
