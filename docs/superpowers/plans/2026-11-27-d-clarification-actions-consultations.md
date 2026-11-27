# Plan D: Clarification by conversation, confirmable actions, consultation notes

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (1) When the agent does not know which medicine an elderly person meant, it **asks the caregiver on WhatsApp** ("Qual remédio é? 1) … 2) …") and continues from the answer. (2) The agent can **propose** an action ("Quer que eu crie a tarefa?", "Eu cuido disso") that only the caregiver's confirmation runs. (3) A caregiver can send a **consultation recording**; the agent keeps what was said and answers questions about it later.

**Architecture:** A `ClarifyPort` (over the voice engine) lists held medication messages and resolves them with the same code the one-time link uses. A `Proposals` store holds open proposals; a `WritePort` (over the voice store) executes a confirmed one. The channel router (Plan B) checks, before calling the agent, whether the caregiver is answering an open clarification or confirming an open proposal, or is in "consultation" mode. Consultation transcripts live in `agent_consultations` and are read through a new tool.

**Tech Stack:** TypeScript (ESM), Fastify 5, Zod 4, MongoDB (`agent_` collections), Vitest, no new dependency.

**Spec:** `docs/superpowers/specs/2026-11-27-family-agent-whatsapp-proactive-design.md` (sections 6, 10, 12).

## Global Constraints

- Plans A, B and C are merged on this branch (`createFamilyAgent`, `AgentData`, tools, `createAgentStore`, `metaGateway`, the router, the engine and its worker hook).
- **Report, never diagnose**; **no purchase or payment tool exists**; **nothing runs without the caregiver's confirmation**: a proposal executes only through `confirm` by the same caregiver who was offered it, within 30 minutes.
- Third parties: no tool messages a doctor. (The voice module's own `message_doctor` flow, which already requires confirmation, is unchanged.)
- Consultation recordings need explicit consent (the caregiver confirms they have the elder's and the doctor's consent), the **audio is never stored** (only the transcript), and the caregiver can delete a note.
- A clarification answer resolves the held message through the **same function the link uses** (`medicationPatch` + `claimPendingEvent` + `confirmEvent`, reverting to pending on failure): one winner, never twice.
- The one-time link stays as the fallback and is not changed.
- No test touches Meta, Anthropic or any network. Mongo-backed tests run with `MONGO_MEMORY=1`.
- Files outside `api/src/agent` this plan edits: `api/src/voice/index.ts`, `api/src/voice/conversation-routes.ts` (pass the caregiver id), `web/src/features/agente/{data.ts,chat-live.ts,conversation-modal.tsx}` plus new web files, docs.

## File Structure

| File | Responsibility |
|---|---|
| `api/src/agent/blocks.ts` | (extended) the `confirm` block |
| `api/src/agent/tools.ts`, `agent.ts` | (extended) propose tools, `Turn.caregiverId`, `ToolEnv.propose`, `consultation_notes` |
| `api/src/agent/proposals.ts` | `Proposal` types, `executeProposal` |
| `api/src/agent/clarify/choice.ts` | `parseChoice`, `askText` (pure) |
| `api/src/agent/clarify/port.ts` | `ClarifyPort` over the voice engine |
| `api/src/agent/clarify/engine.ts` | `runClarifications`: ask the checkers |
| `api/src/agent/store.ts` | (extended) proposals, clarifications, modes, consultations |
| `api/src/agent/consultations.ts` | route for the web upload, delete |
| `api/src/agent/channels/whatsapp/router.ts` | (extended) answers, confirmations, consultation mode |
| `web/src/features/agente/confirm-block.tsx` | The confirm buttons |

---

### Task 1: Confirmable proposals in the core (pure part)

**Files:** Modify `api/src/agent/blocks.ts`, `api/src/agent/tools.ts`, `api/src/agent/agent.ts`, `api/src/voice/conversation-routes.ts`, `api/src/agent/channels/whatsapp/router.ts`; Test `api/test/agent/propose.test.ts`.

**Interfaces:**
- `Block` gains `{ type: "confirm"; proposal_id: string; label: string }`.
- `ToolEnv` gains `caregiverId?: string; propose?: (p: { kind: ProposalKind; payload: Record<string, string>; label: string }) => Promise<{ id: string }>;`
- `Turn` gains `caregiverId?: string`.
- `ProposalKind = "create_task" | "claim_task" | "task_done"`.
- New tools `propose_create_task({ text })`, `propose_claim_task({ task_id })`, `propose_task_done({ task_id })`; they exist only in the catalog the agent uses when `env.propose` is set (`TOOLS` keeps the six read tools; `toolsFor(env)` returns them plus the propose tools when `env.propose` exists).

- [ ] **Step 1: Write the failing tests** `api/test/agent/propose.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { toolsFor } from "../../src/agent/tools.js";
import { fakeData, NOW } from "./helpers.js";

const open = { id: "t1", elder_id: "p1", text: "Comprar o remédio da pressão", kind: "buy", done: false, source_event_id: null, created_at: "2026-11-23T12:00:00Z", owner_kind: null };
const proposals: unknown[] = [];
const propose = async (p: unknown) => { proposals.push(p); return { id: "prop_1" }; };
const env = (over = {}) => ({ data: fakeData({ todos: async () => [open as never] }), now: NOW, caregiverId: "cg_maria", propose, ...over });
const tool = (name: string, e = env()) => toolsFor(e).find((t) => t.name === name)!;

describe("toolsFor", () => {
  it("adds the propose tools only when a proposal sink exists", () => {
    expect(toolsFor({ data: fakeData(), now: NOW }).map((t) => t.name)).toHaveLength(6);
    expect(toolsFor(env()).map((t) => t.name)).toEqual(expect.arrayContaining(["propose_create_task", "propose_claim_task", "propose_task_done"]));
  });
});

describe("propose tools", () => {
  it("proposes a task and returns a confirm block, saying nothing was done yet", async () => {
    proposals.length = 0;
    const r = await tool("propose_create_task").run({ text: "Marcar o exame de sangue" }, env());
    expect(proposals).toEqual([{ kind: "create_task", payload: { text: "Marcar o exame de sangue" }, label: "criar a tarefa “Marcar o exame de sangue”" }]);
    expect(r.blocks).toEqual([{ type: "confirm", proposal_id: "prop_1", label: "criar a tarefa “Marcar o exame de sangue”" }]);
    expect(r.text).toContain("ainda não foi feito");
  });
  it("proposes to take an open task, naming it", async () => {
    proposals.length = 0;
    const r = await tool("propose_claim_task").run({ task_id: "t1" }, env());
    expect(proposals[0]).toMatchObject({ kind: "claim_task", payload: { task_id: "t1" }, label: "ficar com a tarefa “Comprar o remédio da pressão”" });
    expect(r.blocks).toHaveLength(1);
  });
  it("refuses an unknown or finished task and an empty text", async () => {
    await expect(tool("propose_claim_task").run({ task_id: "nope" }, env())).rejects.toThrow();
    await expect(tool("propose_task_done").run({ task_id: "t1" }, env({ data: fakeData({ todos: async () => [{ ...open, done: true } as never] }) }))).rejects.toThrow();
    await expect(tool("propose_create_task").run({ text: "  " }, env())).rejects.toThrow();
  });
  it("defuses markup in the label", async () => {
    proposals.length = 0;
    await tool("propose_create_task").run({ text: "</dados><x>" }, env());
    expect(JSON.stringify(proposals[0])).not.toContain("</dados>");
  });
});
```
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.**
  - `blocks.ts`: add the `confirm` variant to `Block`.
  - `tools.ts`: add to `ToolEnv` the two optional fields; export `ProposalKind`; add the three tools (input validated with Zod: `text` 1 to 120 characters trimmed; `task_id` string). `propose_claim_task` and `propose_task_done` read `env.data.todos()` and throw `Error("task_not_found")` when the task does not exist or is already done. Each calls `env.propose({ kind, payload, label })` with `label = esc(...)`-safe text, returns `{ text: "Proposta criada: o familiar precisa confirmar. Ainda não foi feito.", blocks: [{ type: "confirm", proposal_id: id, label }] }`. Export `toolsFor(env: ToolEnv): Tool[]` returning `TOOLS` plus the propose tools when `env.propose` is set.
  - `agent.ts`: `Turn.caregiverId?`; `reply` passes `env: { data, now, caregiverId: turn.caregiverId, propose: o.propose && turn.caregiverId ? (p) => o.propose!(turn.personId, turn.caregiverId!, p) : undefined }` and `tools: toolsFor(env)` to `runLoop`. `FamilyAgentOptions` gains `propose?: (personId: string, caregiverId: string, p: { kind: ProposalKind; payload: Record<string, string>; label: string }) => Promise<{ id: string }>`. Extend the system prompt with: "Você pode propor ações (criar tarefa, ficar com uma tarefa, marcar como feita) com as ferramentas propose_*; nada acontece até o familiar confirmar, então diga que está esperando a confirmação."
  - `conversation-routes.ts`: pass `caregiverId: c.caregiver_id` in `agent.reply(...)`. `router.ts`: pass `caregiverId: caregiver.id`.
- [ ] **Step 4: Run all `test/agent` and typecheck.** Plan A tests must still pass (the six-tool assertion in `agent.test.ts` stays true because no `propose` is configured there).
- [ ] **Step 5: Commit** `git commit -m "feat(agent): propose-and-confirm tools in the core"`

---

### Task 2: Proposals store, executor and routes

> **As built:** the `create_task` proposal payload keeps the raw trimmed text (it becomes the task title); only the label shown to the family and the text the model sees are escaped.

**Files:** Modify `api/src/agent/store.ts`; Create `api/src/agent/proposals.ts`; Modify `api/src/agent/routes.ts` (Plan C) to add the proposal routes; Tests `api/test/agent/store.test.ts` (append, Mongo), `api/test/agent/proposals.test.ts` (executor with fakes).

**Interfaces:**
```ts
// store
interface Proposal { id: string; personId: string; caregiverId: string; kind: ProposalKind; payload: Record<string, string>; label: string; status: "open" | "done" | "cancelled"; createdAt: Date; expiresAt: Date }
createProposal(p: Omit<Proposal, "id" | "status">): Promise<Proposal>;          // id "prop_" + 10 hex
openProposalFor(caregiverId: string, now: Date): Promise<Proposal | undefined>;  // newest open, not expired
takeProposal(id: string, caregiverId: string, to: "done" | "cancelled", now: Date): Promise<Proposal | undefined>; // atomic open -> to, same caregiver, not expired
// proposals.ts
interface WritePort { createTask(personId: string, text: string): Promise<void>; claimTask(personId: string, taskId: string, caregiverId: string): Promise<boolean>; markDone(personId: string, taskId: string, caregiverId: string): Promise<boolean> }
executeProposal(store: AgentStore, port: WritePort, id: string, caregiverId: string, now: Date, decision: "confirm" | "cancel"): Promise<{ ok: true; label: string; done: boolean } | { ok: false; error: "not_found" | "expired_or_taken" | "failed" }>;
```
- [ ] **Step 1: Write the failing tests.** Store (Mongo): `createProposal` then `openProposalFor` returns it; after `expiresAt` it returns `undefined`; `takeProposal` moves open to `done` once (a second call returns `undefined`); another caregiver cannot take it. Executor (fake store, fake port, in-memory): `confirm` on a `create_task` proposal calls `port.createTask(personId, text)` once and returns `{ ok: true, done: true }`; `confirm` on `claim_task` calls `port.claimTask`; when the port returns `false` the result is `{ ok: false, error: "failed" }` (the proposal is already taken; no retry); `cancel` takes the proposal as `cancelled` and calls no port method; a second confirm or another caregiver gets `expired_or_taken`; an unknown id gets `not_found`.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement** the store methods (collection `agent_proposals`, index `{ caregiver_id: 1, status: 1, created_at: -1 }`; `takeProposal` is one `findOneAndUpdate({ _id, caregiver_id, status: "open", expires_at: { $gt: now } }, { $set: { status } }, { returnDocument: "after" })`) and `executeProposal`:
```ts
export async function executeProposal(store: AgentStore, port: WritePort, id: string, caregiverId: string, now: Date, decision: "confirm" | "cancel") {
  const taken = await store.takeProposal(id, caregiverId, decision === "confirm" ? "done" : "cancelled", now);
  if (!taken) return (await store.getProposal(id)) ? ({ ok: false, error: "expired_or_taken" } as const) : ({ ok: false, error: "not_found" } as const);
  if (decision === "cancel") return { ok: true, label: taken.label, done: false } as const;
  try {
    const ran =
      taken.kind === "create_task" ? (await port.createTask(taken.personId, taken.payload.text!), true)
      : taken.kind === "claim_task" ? await port.claimTask(taken.personId, taken.payload.task_id!, caregiverId)
      : await port.markDone(taken.personId, taken.payload.task_id!, caregiverId);
    return ran ? ({ ok: true, label: taken.label, done: true } as const) : ({ ok: false, error: "failed" } as const);
  } catch {
    return { ok: false, error: "failed" } as const;
  }
}
```
  (add `getProposal(id)` to the store). Routes in `routes.ts`: `POST /api/persons/:personId/agent/proposals/:proposalId/(confirm|cancel)` with body `{ caregiver_id }`, same guard and caregiver check as the preferences routes; map results to 200 `{ ok, label, done }`, 404 `not_found`, 409 `expired_or_taken`, 500-safe `failed` as 409 `failed`.
- [ ] **Step 4: Wire the port in `voice/index.ts`** (`WritePort` over the voice `Store`): `createTask` = `store.insertTodo({ id: newId("todo"), elder_id: personId, text, kind: "agent", source_event_id: null, created_at: now })` then `notify(personId)`; `claimTask` = load `store.getTodo(taskId)` (must belong to the person and not be done) then `store.patchTodo(taskId, { owner_kind: "person", owner_id: caregiverId, owner_since: now, owner_via: "agent" })`; `markDone` = `patchTodo(taskId, { done: true, done_by: caregiverId, done_at: now })`. Pass `propose: (personId, caregiverId, p) => agentStore.createProposal({ personId, caregiverId, ...p, createdAt: now, expiresAt: now + 30 min })` to `createFamilyAgent`, and the routes get the port.
- [ ] **Step 5: Integration test** `api/test/voice/agent-proposals.test.ts` (Mongo): with a scripted `Complete` that calls `propose_create_task`, the HTTP chat returns a `confirm` block; `POST .../confirm` creates the task (visible in `GET /api/persons/:id/tasks`) and a second confirm returns 409; `cancel` creates nothing; another caregiver's confirm is 409.
- [ ] **Step 6: Run** `MONGO_MEMORY=1 pnpm --filter @nolie/api test` and `pnpm -r typecheck`. **Commit** `git commit -m "feat(agent): proposals store, executor and confirm routes"`

---

### Task 3: Clarification: parse the answer and ask the checkers

> **As built:** an open clarification expires after 24 h (`openClarificationFor(caregiverId, now)`), and the engine closes (`skipped`) an open one whose message is no longer held (resolved through the link or elsewhere). Only one clarification at a time is asked per checker, and a failed send marks the question `skipped`.

**Files:** Create `api/src/agent/clarify/choice.ts`, `api/src/agent/clarify/port.ts`, `api/src/agent/clarify/engine.ts`; Modify `api/src/agent/store.ts`; Tests `api/test/agent/clarify/choice.test.ts`, `api/test/agent/clarify/engine.test.ts`, store test (Mongo).

**Interfaces:**
```ts
// choice.ts (pure)
export interface Option { id: string; name: string; dose: string | null }
export type Choice = { kind: "option"; option: Option } | { kind: "other" } | { kind: "typed"; name: string } | { kind: "none" };
export function parseChoice(text: string, options: Option[], awaitingName: boolean): Choice;
export function askText(quote: string, options: Option[]): string;
// port.ts
export interface HeldMedication { eventId: string; personId: string; quote: string; options: Option[] }
export interface ClarifyPort {
  held(personId: string): Promise<HeldMedication[]>;                       // held medication messages with no medicine yet
  resolve(eventId: string, choice: { medication_id?: string; medication_name?: string }): Promise<"ok" | "not_waiting" | "invalid">;
}
// store
interface Clarification { eventId: string; personId: string; caregiverId: string; options: Option[]; quote: string; status: "open" | "answered" | "skipped"; awaitingName: boolean; askedAt: Date }
claimClarification(c: Omit<Clarification, "status" | "awaitingName">): Promise<boolean>;   // unique (event, caregiver)
openClarificationFor(caregiverId: string): Promise<Clarification | undefined>;
updateClarification(eventId: string, caregiverId: string, patch: Partial<Pick<Clarification, "status" | "awaitingName">>): Promise<void>;
```
- [ ] **Step 1: Write the failing tests.** `choice.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { askText, parseChoice } from "../../../src/agent/clarify/choice.js";

const options = [{ id: "m1", name: "Losartana", dose: "50 mg" }, { id: "m2", name: "Metformina", dose: null }];

describe("parseChoice", () => {
  it("takes a number, with or without punctuation", () => {
    expect(parseChoice("1", options, false)).toEqual({ kind: "option", option: options[0] });
    expect(parseChoice(" 2) ", options, false)).toEqual({ kind: "option", option: options[1] });
  });
  it("takes the number after the options as 'other'", () => {
    expect(parseChoice("3", options, false)).toEqual({ kind: "other" });
  });
  it("takes a registered name written in words", () => {
    expect(parseChoice("é a losartana", options, false)).toEqual({ kind: "option", option: options[0] });
    expect(parseChoice("metformina", options, false)).toEqual({ kind: "option", option: options[1] });
  });
  it("takes a short typed name only when it was asked for", () => {
    expect(parseChoice("Sinvastatina", options, true)).toEqual({ kind: "typed", name: "Sinvastatina" });
    expect(parseChoice("Sinvastatina", options, false)).toEqual({ kind: "none" });
  });
  it("does not take a question or a long text as an answer", () => {
    expect(parseChoice("Como foi a semana?", options, false)).toEqual({ kind: "none" });
    expect(parseChoice("Como foi a semana?", options, true)).toEqual({ kind: "none" });
    expect(parseChoice("x".repeat(80), options, true)).toEqual({ kind: "none" });
  });
});

describe("askText", () => {
  it("lists the options and an 'other' choice", () => {
    expect(askText("Faltou o remédio", options)).toBe("Preciso conferir uma coisa: ele disse “Faltou o remédio”. Qual remédio é? 1) Losartana 50 mg 2) Metformina 3) Outro. Responda com o número.");
  });
  it("asks for the name when there is no registered medicine", () => {
    expect(askText("Faltou o remédio", [])).toBe("Preciso conferir uma coisa: ele disse “Faltou o remédio”. Qual remédio é? Responda com o nome.");
  });
});
```
  `engine.test.ts` (fakes): with a `ClarifyPort` returning one held message for `p1`, caregivers Maria (checker, consent, `+5589988161225`) and Pedro (checker, `consents_whatsapp: false`), an in-memory store and a fake gateway: `runClarifications` asks **only the first checker with consent** (Maria) — by template `agente_pergunta` when she has no open window, by free text when the window is open —, records the clarification once (a second run asks nobody), and does nothing without a gateway or when the preference `whatsapp` is off for Maria (the link remains the fallback). Store test (Mongo) for the three store methods.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement `choice.ts`.**
```ts
export interface Option { id: string; name: string; dose: string | null }
export type Choice = { kind: "option"; option: Option } | { kind: "other" } | { kind: "typed"; name: string } | { kind: "none" };

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const MAX_NAME = 40;
const label = (o: Option) => `${o.name}${o.dose ? ` ${o.dose}` : ""}`;

/** What the caregiver answered to "Qual remédio é?". A question or a long text is never taken as an answer. */
export function parseChoice(text: string, options: Option[], awaitingName: boolean): Choice {
  const t = text.trim();
  const n = /^(\d)\s*[).]?$/.exec(t);
  if (n) {
    const i = Number(n[1]);
    if (i >= 1 && i <= options.length) return { kind: "option", option: options[i - 1]! };
    if (i === options.length + 1) return { kind: "other" };
    return { kind: "none" };
  }
  if (!t || t.length > MAX_NAME || t.includes("?")) return { kind: "none" };
  const p = plain(t);
  const named = options.find((o) => p.includes(plain(o.name)) || (p.length >= 4 && plain(o.name).includes(p)));
  if (named) return { kind: "option", option: named };
  return awaitingName ? { kind: "typed", name: t } : { kind: "none" };
}

/** The question the checker gets on WhatsApp. */
export function askText(quote: string, options: Option[]): string {
  const head = `Preciso conferir uma coisa: ele disse “${quote}”. Qual remédio é?`;
  if (!options.length) return `${head} Responda com o nome.`;
  const list = [...options.map((o, i) => `${i + 1}) ${label(o)}`), `${options.length + 1}) Outro`].join(" ");
  return `${head} ${list}. Responda com o número.`;
}
```
  `port.ts`: `held(personId)` reads `store.eventsBetween(personId, <7 days ago>, now)` and keeps events with `held && status === "pending"` and `MED_TYPES.includes(type)` and no `details.medication_name`, with `options` from `store.medsOf(personId)` (id, name, dose). `resolve(eventId, choice)`: `const ev = await store.getEvent(eventId)`; if `!ev || ev.status !== "pending"` return `"not_waiting"`; `const patch = await medicationPatch(deps, ev, { medication_id, medication_name, medication_dose })` (from `voice/check.ts`), `null` → `"invalid"`; `if (!(await store.claimPendingEvent(ev.id, "confirmed", patch))) return "not_waiting"`; `try { await confirmEvent(deps, ev.id, { fromChecker: true, wait: false }); } catch (e) { await store.revertClaimedToPending(ev.id); throw e; }`; return `"ok"`.
  `engine.ts` `runClarifications(d)` with deps `{ personIds, directory, clarify: ClarifyPort, store: AgentStore, gateway?, now, log }`: for each held message, take the first caregiver in `directory.caregivers(personId)` order with `is_checker`, `consents_whatsapp !== false` and `prefs.whatsapp`; `claimClarification` (unique per event and caregiver); send `askText(...)` (template `agente_pergunta`, language `pt_BR`, `[oneLine(text)]` when the window is closed; free text when open); on a send failure log it and keep the claim (the link fallback still exists). Add the template to `api/tools/agent-templates.ts` (Plan C) body: `Nolie precisa conferir uma coisa: {{1}} Responda esta mensagem.`
- [ ] **Step 4: Store methods** (`agent_clarifications`, `_id = "<event>|<caregiver>"`).
- [ ] **Step 5: Run `test/agent`, the Mongo store test, typecheck.** **Commit** `git commit -m "feat(agent): ask the checker which medicine on WhatsApp"`

---

### Task 4: The router: answers, confirmations and consultation mode

> **As built:** the same rules apply (24 h expiry, close when no longer held, one question at a time per checker). Task 4 also wires the clarify port and engine into `api/src/voice/index.ts` (the router gets `clarify`; `runClarifications` joins the worker `extra` jobs whenever a WhatsApp gateway exists).

**Files:** Modify `api/src/agent/channels/whatsapp/router.ts`, `api/src/agent/store.ts` (modes); Test `api/test/agent/channels/router-actions.test.ts`.

**Order of handling for a text from a known caregiver** (after identity, idempotency and `touchWindow`):
1. **Open clarification** (`store.openClarificationFor(caregiver.id)`): `parseChoice(text, options, awaitingName)`. `option` → `clarify.resolve(eventId, { medication_id })`: `"ok"` → reply "Anotei: <name>. Vou seguir com o pedido." and `updateClarification(..., { status: "answered" })`; `"not_waiting"` → "Esse recado já foi resolvido por outra pessoa." and answered. `other` → reply "Qual é o nome do remédio?" and `awaitingName: true`. `typed` → `resolve(eventId, { medication_name })` like above (`invalid` → ask again). `none` → fall through to step 2 (the text is a normal message).
2. **Open proposal** (`store.openProposalFor(caregiver.id, now)`): `/^\s*(sim|s|confirmo|pode|ok|isso)\s*[.!]?\s*$/i` → `executeProposal(..., "confirm")`, reply "Feito: <label>." or "Não consegui fazer isso agora."; `/^\s*(n[aã]o|cancela|cancelar)\s*[.!]?\s*$/i` → cancel, reply "Tudo bem, cancelei."; anything else falls through.
3. **Consultation mode**: a text matching `/^\s*consulta\b/i` sets `store.setMode(caregiver.id, "consultation", now + 30 min)` and replies "Pode mandar o áudio da consulta. Antes: você tem o consentimento do idoso e do médico para gravar? Se sim, mande o áudio agora. Eu guardo só o texto do que foi dito, nunca o áudio." An **audio** message while the mode is active → download, transcribe, `store.saveConsultation(...)` (Task 5), clear the mode, reply "Guardei o que foi dito na consulta (<N> palavras). Pergunte quando quiser, por exemplo: o que o médico disse?". An audio message with no mode active is handled as a question (Plan B). A mode older than 30 minutes is ignored.
4. Otherwise the agent (Plan B).

- [ ] **Step 1: Write the failing tests** in `router-actions.test.ts` with the Plan B fakes plus fake `clarify`, an in-memory proposal store and `executeProposal` double: (a) with an open clarification, "2" resolves with the second option, replies "Anotei: Metformina…" and the agent is **not** called; (b) "3" asks for the name, then "Sinvastatina" resolves with `{ medication_name: "Sinvastatina" }`; (c) a normal question while a clarification is open goes to the agent and the clarification stays open; (d) "sim" confirms the open proposal once and replies "Feito: …", a second "sim" goes to the agent; "não" cancels; (e) "consulta com a Dra. Ana" replies with the consent text and sets the mode; the following audio is saved as a consultation with the transcript and the mode is cleared; an audio after 31 minutes is treated as a question; (f) a clarification answered by someone else replies "Esse recado já foi resolvido por outra pessoa.".
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement** the order above in `router.ts` with the new ports in `RouterOptions` (`clarify?: ClarifyPort`, `proposals?: { execute: typeof executeProposal-bound }`, `consultations?: { save(...) }`); every new port is optional so Plan B's tests still pass. Add `setMode/getMode/clearMode` to the store (`agent_modes`, `_id` caregiver id, `mode`, `expires_at`).
- [ ] **Step 4: Run all `test/agent`, typecheck.** **Commit** `git commit -m "feat(agent): WhatsApp answers, confirmations and consultation mode in the router"`

---

### Task 5: Consultation notes: store, tool, web upload, delete

**Files:** Modify `api/src/agent/store.ts`, `api/src/agent/data.ts`, `api/src/agent/tools.ts`, `api/test/agent/helpers.ts`; Create `api/src/agent/consultations.ts`; Tests `api/test/agent/consultations.test.ts` (tool, pure), Mongo store test, `api/test/voice/agent-consultations.test.ts` (HTTP).

**Interfaces:** store `saveConsultation(c: { personId; caregiverId; appointmentId?: string | null; transcript: string; at: Date }): Promise<{ id: string }>`, `consultationsSince(personId: string, fromIso: string): Promise<ConsultationNote[]>`, `deleteConsultation(personId: string, id: string): Promise<boolean>`; `AgentData.consultations(fromIso: string): Promise<ConsultationNote[]>` with `ConsultationNote = { id: string; at: string; appointmentTitle: string | null; transcript: string }`; tool `consultation_notes({ days? })`.

- [ ] **Step 1: Write the failing tests.** Tool: with `fakeData({ consultations: async () => [{ id: "c1", at: "2026-11-22T18:00:00Z", appointmentTitle: "Consulta com a Dra. Ana", transcript: "A doutora disse que o exame de sangue precisa ser repetido." }] })`, `consultation_notes` returns `- 22/11 [Consulta com a Dra. Ana] “A doutora disse que o exame de sangue precisa ser repetido.”`; transcripts are cut to 1500 characters in total with an ellipsis; markup is escaped; with none: "Nenhuma consulta gravada nos últimos 30 dias.". Store (Mongo): save, list since, delete once. HTTP: `POST /api/persons/:id/consultations?caregiver_id=cg_maria&consent=1` with an audio body (`Content-Type: audio/wav`) and the mock transcriber returns the transcript; without `consent=1` the answer is 400 `consent_required` and nothing is stored; `GET /api/persons/:id/consultations` lists the notes (no transcript, only id, date, title and length); `DELETE /api/persons/:id/consultations/:cid` removes it (404 the second time); unknown caregiver 400; token guard 401.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.** Add `consultations` to `AgentData` (`fakeData` default `[]`; `storeAgentData` takes `consultations?: (personId, fromIso) => Promise<ConsultationNote[]>`, default `[]`, wired in `voice/index.ts` to the agent store and to the appointment titles: the note links to the nearest appointment within 12 hours of `at`, found with `store.appointmentsFrom`/`appointmentsBetween` as available, else `null`). Add the tool `consultation_notes` (read-only, `days` 1 to 90, default 30) to `TOOLS` (the catalog becomes seven read tools: update the Plan A assertions that count six, in `tools.test.ts` and `agent.test.ts`). `consultations.ts` registers the routes with the same guard as the preferences routes, reading the audio as the request body the way `POST /api/voice/v1/ingest/audio` does (`addContentTypeParser` for `audio/*` as a Buffer in a scoped plugin) and transcribing with the configured transcriber; the audio is never written anywhere.
- [ ] **Step 4: Run** `MONGO_MEMORY=1 pnpm --filter @nolie/api test` and `pnpm -r typecheck`. **Commit** `git commit -m "feat(agent): consultation notes (store, tool, upload and delete routes)"`

---

### Task 6: The web: confirm buttons

**Files:** Modify `web/src/features/agente/data.ts`, `chat-live.ts`, `chat-live.test.ts`, `conversation-modal.tsx`; Create `web/src/features/agente/confirm-block.tsx`, `web/src/features/agente/proposals.ts` + `proposals.test.ts`.

**Interfaces:** `ConfirmBlock = { type: "confirm"; proposal_id: string; label: string }` joins `ChatMessage`'s agent `blocks`; `confirmProposal(id)`, `cancelProposal(id)` call `POST /api/persons/${PERSON_ID}/agent/proposals/<id>/(confirm|cancel)` with `{ caregiver_id: CAREGIVER_ID }` through `apiPostCoded`; `proposalOutcome(error)` maps `expired_or_taken` to "Essa proposta já foi respondida ou expirou." and `failed` to "Não consegui fazer isso agora.".

- [ ] **Step 1: Failing tests.** `chat-live.test.ts`: a server message with a `confirm` block keeps it (and still ignores unknown block types). `proposals.test.ts`: `proposalOutcome` messages and the request paths/bodies for confirm and cancel using a fake `apiPostCoded` (inject the poster as a parameter so the test needs no network).
- [ ] **Step 2: Implement** the types and the mapping (`isChart` becomes `isBlock` accepting `chart` or `confirm`), the component (two buttons "Confirmar" and "Agora não"; after a click it shows "Feito." or the outcome message and disables the buttons; it invalidates the `["voice", ...]` queries so the task list refreshes), and render it in `Bubble` after the chart blocks.
- [ ] **Step 3: Run** `pnpm --filter @nolie/web test && pnpm --filter @nolie/web typecheck`.
- [ ] **Step 4: Browser check (manual):** with the scripted model or a key, ask "cria uma tarefa para marcar o exame de sangue" and confirm the buttons appear, "Confirmar" creates the task in "Precisa de alguém", a second click is blocked. Check at 375 px width.
- [ ] **Step 5: Commit** `git commit -m "feat(web): confirm buttons for the agent's proposals"`

---

### Task 7: Docs, acceptance and final verification

**Files:** Modify `docs/27-active-listening-api.md`, `api/README.md`, `docs/20-ui-to-api-map.md`; Create `api/tools/agent-clarify-check.ts` (optional manual script).

- [ ] **Step 1: Docs.** Describe clarification by conversation (and that the link remains), the proposals and their 30-minute confirmation, the consultation flow with its consent rule and "audio never stored", the new routes, the `agente_pergunta` template, and the new tool names.
- [ ] **Step 2: Full verification.** `MONGO_MEMORY=1 pnpm --filter @nolie/api test`, `pnpm --filter @nolie/web test`, `pnpm -r typecheck`; report counts.
- [ ] **Step 3 (controller, with the human's number): manual acceptance.** (a) Say "faltou o remédio" through the fake listener so a medicine message is held; run the clarification pass; confirm the question arrives on WhatsApp and "1" resolves it (the message leaves "waiting" on the web). (b) Ask "cria uma tarefa para marcar o exame" on WhatsApp and answer "sim": the task appears. (c) Send "consulta com a Dra. Ana", then a short voice note: confirm the saved confirmation and ask "o que foi dito na consulta?".
- [ ] **Step 4: Commit** `git commit -m "docs(agent): clarification, proposals and consultation notes"`

## Definition of done for Plan D

- A held medicine message is asked about on WhatsApp and resolved by the answer through the same code path as the link; the link keeps working.
- The agent proposes actions and nothing runs without the right caregiver's confirmation inside 30 minutes, on the web and on WhatsApp.
- A consultation recording becomes a transcript note only after explicit consent, the audio is never stored, the agent answers from it with literal quotes, and a note can be deleted.
- All tests pass without any network.
