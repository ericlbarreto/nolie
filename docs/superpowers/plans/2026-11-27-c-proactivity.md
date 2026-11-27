# Plan C: Proactivity (the agent speaks first, from facts)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The agent brings relevant facts to the caregiver without being asked: a symptom or pain that keeps coming back, a "medicine running out" whose task is still open, and the weekly summary. The nudge appears in the web chat ("Novidades do agente") and, if the caregiver opted in, on WhatsApp; a reply continues the conversation with the nudge as context.

**Architecture:** A proactive engine runs inside the existing voice worker loop. Pure **triggers** read the same `AgentData` port the tools use and return candidates (facts only). A pure **policy** decides whether a nudge may go now (kill switch, quiet hours, daily cap). The engine claims each `(caregiver, kind, key)` once in `agent_nudges`, **composes** the text from fixed pt-BR templates (no model, no interpretation), and **delivers** it to the feed conversation and, by preference, to WhatsApp (free text when the 24 h window is open, an approved template otherwise).

**Tech Stack:** TypeScript (ESM), Fastify 5, Zod 4, MongoDB (`agent_` collections), Vitest, no new dependency.

**Spec:** `docs/superpowers/specs/2026-11-27-family-agent-whatsapp-proactive-design.md` (section 9). Two deviations from the spec table, ruled here: (1) **"appointment ahead" is not rebuilt**: the voice module's policy `remindUpcomingAppointments` already messages the family before an appointment, and a second message would duplicate it; (2) **"after an incident" is deferred**, it needs an incident port the agent does not have yet.

## Global Constraints

- Plans A and B are merged on this branch (`createFamilyAgent`, `AgentData`, `createAgentStore`, `WhatsAppGateway`, the channel router).
- **Facts only**: a nudge text states counts, dates and the literal quotes. No cause, no "normal" or "worrying", no advice or dose. The templates below are the only text the engine produces; there is no model in this plan.
- Off by default: `AGENT_PROACTIVE=0`. WhatsApp nudges are opt-in per caregiver (default off); the web feed defaults on. `consents_whatsapp === false` always blocks WhatsApp.
- Quiet hours 22:00 to 07:00 São Paulo: nothing is sent and the nudge is **not claimed**, so it goes out in the morning. At most 3 nudges per caregiver per São Paulo day (any channel).
- Each `(caregiver, kind, key)` is claimed by a unique insert **before** delivery: with several workers a nudge is delivered once.
- Template parameters on WhatsApp cannot contain line breaks: the text is flattened to one line (max 600 characters) for a template; free text keeps its breaks.
- No test touches Meta or any network. Mongo-backed tests run with `MONGO_MEMORY=1`.
- Files outside `api/src/agent` that this plan edits: `api/src/voice/worker.ts` (one additive option), `api/src/voice/index.ts`, `api/src/config.ts`, `api/src/server.ts`, `api/src/agent/agent.ts` (history of a leading agent message), docs.

## File Structure

| File | Responsibility |
|---|---|
| `api/src/agent/proactive/triggers.ts` | Pure detectors: recurring, medicine pending, weekly |
| `api/src/agent/proactive/compose.ts` | Fixed pt-BR texts from candidates, `oneLine` |
| `api/src/agent/proactive/policy.ts` | Kill switch, quiet hours, daily cap |
| `api/src/agent/proactive/engine.ts` | `runProactive`: detect, policy, claim, compose, deliver |
| `api/src/agent/proactive/feed.ts` | The "Novidades do agente" conversation over the voice `Store` |
| `api/src/agent/routes.ts` | `GET/PUT /api/persons/:id/agent/preferences` |
| `api/src/agent/store.ts` | (extended) windows, nudges, preferences |
| `api/tools/agent-templates.ts`, `api/tools/agent-nudge-check.ts` | Template creation and manual acceptance |

---

### Task 1: Extend the agent store (windows, nudges, preferences)

**Files:** Modify `api/src/agent/store.ts`; Modify `api/test/agent/store.test.ts`; Create `api/test/agent/memory-store.ts` (an in-memory `AgentStore` for engine tests).

**Interfaces:** `AgentStore` gains
```ts
touchWindow(caregiverId: string, at: Date): Promise<void>;
lastInbound(caregiverId: string): Promise<Date | undefined>;
claimNudge(n: { id: string; caregiverId: string; personId: string; kind: string; day: string; at: Date }): Promise<boolean>;
recordNudge(id: string, outcome: { text: string; channels: string[]; results: Record<string, string> }): Promise<void>;
countNudgesToday(caregiverId: string, day: string): Promise<number>;
getPrefs(caregiverId: string): Promise<Prefs>;
setPrefs(caregiverId: string, patch: Partial<Prefs>): Promise<Prefs>;
```
`Prefs = { feed: boolean; whatsapp: boolean }`, defaults `{ feed: true, whatsapp: false }`. Collections: `agent_windows` (`_id` caregiver id, `last_inbound_at`), `agent_nudges` (`_id` = nudge id, `caregiver_id`, `person_id`, `kind`, `day`, `at`, plus the outcome; index `{ caregiver_id: 1, day: 1 }`), `agent_prefs` (`_id` caregiver id).

- [ ] **Step 1: Write the failing tests** (append to `api/test/agent/store.test.ts`, same `suite`/Mongo setup):
```ts
  it("remembers the last inbound message per caregiver", async () => {
    const store = await createAgentStore(client!.db("t_window"));
    expect(await store.lastInbound("cg_maria")).toBeUndefined();
    await store.touchWindow("cg_maria", new Date("2026-11-27T12:00:00Z"));
    await store.touchWindow("cg_maria", new Date("2026-11-27T13:00:00Z"));
    expect((await store.lastInbound("cg_maria"))?.toISOString()).toBe("2026-11-27T13:00:00.000Z");
  });
  it("claims a nudge once and counts the day", async () => {
    const store = await createAgentStore(client!.db("t_nudge"));
    const base = { caregiverId: "cg_maria", personId: "p1", kind: "recurring", day: "2026-11-27", at: new Date("2026-11-27T12:00:00Z") };
    expect(await store.claimNudge({ ...base, id: "cg_maria|recurring|a" })).toBe(true);
    expect(await store.claimNudge({ ...base, id: "cg_maria|recurring|a" })).toBe(false);
    expect(await store.claimNudge({ ...base, id: "cg_maria|recurring|b" })).toBe(true);
    expect(await store.claimNudge({ ...base, id: "cg_pedro|recurring|a", caregiverId: "cg_pedro" })).toBe(true);
    expect(await store.countNudgesToday("cg_maria", "2026-11-27")).toBe(2);
    expect(await store.countNudgesToday("cg_maria", "2026-11-28")).toBe(0);
    await store.recordNudge("cg_maria|recurring|a", { text: "t", channels: ["feed"], results: { feed: "ok" } });
  });
  it("keeps preferences with defaults and partial updates", async () => {
    const store = await createAgentStore(client!.db("t_prefs"));
    expect(await store.getPrefs("cg_maria")).toEqual({ feed: true, whatsapp: false });
    expect(await store.setPrefs("cg_maria", { whatsapp: true })).toEqual({ feed: true, whatsapp: true });
    expect(await store.setPrefs("cg_maria", { feed: false })).toEqual({ feed: false, whatsapp: true });
    expect(await store.getPrefs("cg_maria")).toEqual({ feed: false, whatsapp: true });
  });
```
- [ ] **Step 2: Run, see them fail.** `MONGO_MEMORY=1 pnpm --filter @nolie/api exec vitest run test/agent/store.test.ts`
- [ ] **Step 3: Extend `store.ts`.** Add to the interface the methods above and export `Prefs` and `DEFAULT_PREFS`. Inside `createAgentStore` add:
```ts
  const windows = db.collection<{ _id: string; last_inbound_at: Date }>(`${PREFIX}windows`);
  const nudges = db.collection<{ _id: string; caregiver_id: string; person_id: string; kind: string; day: string; at: Date }>(`${PREFIX}nudges`);
  const prefs = db.collection<{ _id: string; feed?: boolean; whatsapp?: boolean }>(`${PREFIX}prefs`);
  await nudges.createIndex({ caregiver_id: 1, day: 1 });
```
and in the returned object:
```ts
    async touchWindow(caregiverId, at) {
      await windows.updateOne({ _id: caregiverId }, { $max: { last_inbound_at: at } }, { upsert: true });
    },
    async lastInbound(caregiverId) {
      return (await windows.findOne({ _id: caregiverId }))?.last_inbound_at;
    },
    async claimNudge(n) {
      try {
        await nudges.insertOne({ _id: n.id, caregiver_id: n.caregiverId, person_id: n.personId, kind: n.kind, day: n.day, at: n.at });
        return true;
      } catch (e) {
        if (isDuplicateKey(e)) return false;
        throw e;
      }
    },
    async recordNudge(id, outcome) {
      await nudges.updateOne({ _id: id }, { $set: outcome });
    },
    countNudgesToday: (caregiverId, day) => nudges.countDocuments({ caregiver_id: caregiverId, day }),
    async getPrefs(caregiverId) {
      const p = await prefs.findOne({ _id: caregiverId });
      return { feed: p?.feed ?? DEFAULT_PREFS.feed, whatsapp: p?.whatsapp ?? DEFAULT_PREFS.whatsapp };
    },
    async setPrefs(caregiverId, patch) {
      await prefs.updateOne({ _id: caregiverId }, { $set: patch }, { upsert: true });
      const p = await prefs.findOne({ _id: caregiverId });
      return { feed: p?.feed ?? DEFAULT_PREFS.feed, whatsapp: p?.whatsapp ?? DEFAULT_PREFS.whatsapp };
    },
```
  (`$max` on a `Date` field keeps the latest.)
- [ ] **Step 4: Write `api/test/agent/memory-store.ts`**, an in-memory `AgentStore` with the same semantics for fast engine and router tests (`Map`s and `Set`s; `claimInbound` and `claimUnknownReply` as in Plan B; `claimNudge` rejects a repeated id; `countNudgesToday` counts claims of that caregiver and day).
- [ ] **Step 5: Run the store tests and typecheck.** Also make sure Plan B's router tests still compile against the larger interface (they may build their own fake: extend it or use `memory-store.ts`).
- [ ] **Step 6: Commit** `git commit -m "feat(agent): store windows, nudges and preferences"`

---

### Task 2: Keep the context of a leading agent message; São Paulo clock parts

**Files:** Modify `api/src/agent/agent.ts` (`toMessages`), `api/src/agent/time.ts`; Tests `api/test/agent/agent.test.ts` (append), `api/test/agent/time.test.ts` (append).

Why: a nudge is an agent message that opens a conversation. Plan A's `toMessages` drops a leading assistant message (the API needs the first message to be the user's), so the model would lose what the caregiver is replying to.

- [ ] **Step 1: Write the failing tests.** In `agent.test.ts`, in `describe("toMessages")`:
```ts
  it("keeps a leading agent message as context for the model", () => {
    const out = toMessages([m("agent", "Seu José falou de dor 3 vezes.", 1)], "Mostra um gráfico");
    expect(out).toEqual([{ role: "user", content: "[Mensagem que você enviou ao familiar]\nSeu José falou de dor 3 vezes.\n\nMostra um gráfico" }]);
  });
```
  and replace the existing test "keeps only the last 8 messages and never starts with the assistant" assertion `expect(out[0]!.role).toBe("user")` (still true) — it keeps passing. In `time.test.ts`:
```ts
import { spParts } from "../../src/agent/time.js";
describe("spParts", () => {
  it("gives the São Paulo day, hour and weekday", () => {
    expect(spParts(new Date("2026-11-29T21:30:00Z"))).toEqual({ ymd: "2026-11-29", hour: 18, weekday: 0 }); // Sunday 18:30
    expect(spParts(new Date("2026-11-23T02:00:00Z"))).toEqual({ ymd: "2026-11-22", hour: 23, weekday: 0 });
  });
});
```
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.** In `time.ts` add
```ts
/** The São Paulo calendar day, hour (0 to 23) and weekday (0 = Sunday) of a moment. */
export function spParts(at: Date): { ymd: string; hour: number; weekday: number } {
  const d = new Date(at.getTime() - SP_OFFSET_MS);
  return { ymd: d.toISOString().slice(0, 10), hour: d.getUTCHours(), weekday: d.getUTCDay() };
}
```
  In `toMessages` replace `while (out[0]?.role === "assistant") out.shift();` with:
```ts
  if (out[0]?.role === "assistant") out[0] = { role: "user", content: `[Mensagem que você enviou ao familiar]\n${out[0].content as string}` };
```
  and then MERGE it into the next user message when one follows (the merged text is `[Mensagem que você enviou ao familiar]\n<agent text>\n\n<user text>`); only when no user message follows does it stay as the single user context line. The existing code does not merge a user message into it by itself: two adjacent user turns would result, so the merge is explicit.
- [ ] **Step 4: Run all `test/agent` tests, typecheck.**
- [ ] **Step 5: Commit** `git commit -m "feat(agent): keep a leading agent message as context; São Paulo clock parts"`

---

### Task 3: The triggers (pure)

**Files:** Create `api/src/agent/proactive/triggers.ts`; Test `api/test/agent/proactive/triggers.test.ts`.

**Interfaces:** Produces
```ts
export type Candidate =
  | { kind: "recurring"; key: string; label: string; count: number; items: { day: string; quote: string }[] }
  | { kind: "medicine_pending"; key: string; quote: string; hours: number; owner: string | null }
  | { kind: "weekly"; key: string; text: string };
export const RECURRENCE_MIN = 3;
export async function detect(data: AgentData, now: Date): Promise<Candidate[]>;
```

- [ ] **Step 1: Write the failing tests** (uses `fakeData`, `ev`, `NOW` from `api/test/agent/helpers.ts`; `NOW` is Monday 23/11/2026 12:00 in São Paulo):
```ts
import { describe, expect, it } from "vitest";
import { detect } from "../../../src/agent/proactive/triggers.js";
import { ev, fakeData, NOW } from "../helpers.js";

const painEvents = [
  ev("e1", "pain", "Dor na barriga", "2026-11-21T14:00:00Z", { details: { body_part: "barriga" } }),
  ev("e2", "pain", "Dor na barriga de novo", "2026-11-22T13:00:00Z", { details: { body_part: "barriga" } }),
  ev("e3", "pain", "A dor na barriga voltou", "2026-11-22T20:00:00Z", { details: { body_part: "barriga" } }),
  ev("e4", "pain", "Dor no joelho", "2026-11-22T21:00:00Z", { details: { body_part: "joelho" } }),
];
const at = (iso: string) => new Date(iso);

describe("recurring", () => {
  it("fires when the same pain (by body part) appears 3 times in 7 days", async () => {
    const c = (await detect(fakeData({ events: async () => painEvents }), NOW)).filter((x) => x.kind === "recurring");
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ kind: "recurring", label: "dor (barriga)", count: 3 });
    if (c[0]!.kind !== "recurring") throw new Error();
    expect(c[0]!.items).toEqual([{ day: "21/11", quote: "Dor na barriga" }, { day: "22/11", quote: "Dor na barriga de novo" }, { day: "22/11", quote: "A dor na barriga voltou" }]);
  });
  it("does not fire for two, and ignores messages still waiting for a caregiver", async () => {
    const two = painEvents.slice(0, 2);
    expect((await detect(fakeData({ events: async () => two }), NOW)).filter((x) => x.kind === "recurring")).toHaveLength(0);
    const held = [...two, ev("e9", "pain", "Dor", "2026-11-23T10:00:00Z", { details: { body_part: "barriga" }, held: true, status: "pending" })];
    expect((await detect(fakeData({ events: async () => held }), NOW)).filter((x) => x.kind === "recurring")).toHaveLength(0);
  });
  it("uses the symptom and cough labels", async () => {
    const symptoms = ["a", "b", "c"].map((id, i) => ev(id, "symptom", "Tô tonto", `2026-11-2${i}T14:00:00Z`, { details: { symptom: "tontura" } }));
    expect((await detect(fakeData({ events: async () => symptoms }), NOW)).find((x) => x.kind === "recurring")).toMatchObject({ label: "tontura", count: 3 });
  });
  it("repeats at most once per label per week: the key is stable inside the week", async () => {
    const a = (await detect(fakeData({ events: async () => painEvents }), NOW)).find((x) => x.kind === "recurring")!;
    const more = [...painEvents, ev("e5", "pain", "Dor de novo", "2026-11-23T10:00:00Z", { details: { body_part: "barriga" } })];
    const b = (await detect(fakeData({ events: async () => more }), at("2026-11-23T16:00:00Z"))).find((x) => x.kind === "recurring")!;
    expect(b.key).toBe(a.key);
  });
});

describe("medicine pending", () => {
  const out = ev("m1", "medication_out", "O remédio da pressão tá acabando", "2026-11-21T12:00:00Z");
  const todo = (over = {}) => ({ id: "t1", elder_id: "p1", text: "Comprar o remédio da pressão", kind: "buy", done: false, source_event_id: "m1", created_at: "2026-11-21T12:00:01Z", owner_kind: null, ...over });
  it("fires when the task of an old medication_out is still open", async () => {
    const c = (await detect(fakeData({ events: async () => [out], todos: async () => [todo()] }), NOW)).find((x) => x.kind === "medicine_pending");
    expect(c).toMatchObject({ kind: "medicine_pending", key: "t1", quote: "O remédio da pressão tá acabando", owner: null });
    if (c?.kind !== "medicine_pending") throw new Error();
    expect(c.hours).toBe(51);
  });
  it("names the caregiver who has it", async () => {
    const c = (await detect(fakeData({ events: async () => [out], todos: async () => [todo({ owner_kind: "person", owner_id: "cg_maria" })] }), NOW)).find((x) => x.kind === "medicine_pending");
    expect(c).toMatchObject({ owner: "Maria" });
  });
  it("does not fire when the task is done, is recent or does not exist", async () => {
    expect((await detect(fakeData({ events: async () => [out], todos: async () => [todo({ done: true })] }), NOW)).filter((x) => x.kind === "medicine_pending")).toHaveLength(0);
    const fresh = ev("m2", "medication_out", "Acabou", "2026-11-23T10:00:00Z");
    expect((await detect(fakeData({ events: async () => [fresh], todos: async () => [todo({ source_event_id: "m2" })] }), NOW)).filter((x) => x.kind === "medicine_pending")).toHaveLength(0);
    expect((await detect(fakeData({ events: async () => [out], todos: async () => [] }), NOW)).filter((x) => x.kind === "medicine_pending")).toHaveLength(0);
  });
});

describe("weekly", () => {
  it("fires on Sunday between 18:00 and 18:59 in São Paulo, once per week", async () => {
    const sunday = at("2026-11-29T21:30:00Z"); // 18:30 Sunday
    const c = (await detect(fakeData({ events: async () => [] }), sunday)).find((x) => x.kind === "weekly");
    expect(c).toEqual({ kind: "weekly", key: "2026-11-29", text: "Resumo da semana: 3 relatos de dor." });
    expect((await detect(fakeData({ events: async () => [] }), at("2026-11-29T22:30:00Z"))).some((x) => x.kind === "weekly")).toBe(false); // 19:30
    expect((await detect(fakeData({ events: async () => [] }), NOW)).some((x) => x.kind === "weekly")).toBe(false); // Monday
  });
});
```
  Fixture note: `fakeData().events` filters by the requested range; for these tests the override returns the list as is.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Write `triggers.ts`**
```ts
import type { EventRow } from "../../voice/store.js";
import type { AgentData } from "../data.js";
import { ddmm, sinceIso, spParts, spYmd } from "../time.js";

export type Candidate =
  | { kind: "recurring"; key: string; label: string; count: number; items: { day: string; quote: string }[] }
  | { kind: "medicine_pending"; key: string; quote: string; hours: number; owner: string | null }
  | { kind: "weekly"; key: string; text: string };

export const RECURRENCE_MIN = 3;
const MEDICINE_MIN_HOURS = 24;
const WEEK_BUCKET_MS = 7 * 86_400_000;

const counted = (e: EventRow) => !(e.held && e.status === "pending");

function labelOf(e: EventRow): string | undefined {
  const d = e.details as Record<string, unknown>;
  if (e.type === "pain") return typeof d.body_part === "string" && d.body_part ? `dor (${d.body_part})` : "dor";
  if (e.type === "symptom" && typeof d.symptom === "string" && d.symptom) return d.symptom;
  if (e.type === "cough") return "tosse";
  return undefined;
}

async function recurring(data: AgentData, now: Date): Promise<Candidate[]> {
  const events = (await data.events(sinceIso(now, 7), now.toISOString())).filter(counted).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  const groups = new Map<string, EventRow[]>();
  for (const e of events) {
    const label = labelOf(e);
    if (label) groups.set(label, [...(groups.get(label) ?? []), e]);
  }
  const bucket = Math.floor(now.getTime() / WEEK_BUCKET_MS); // one nudge per label per 7-day bucket
  return [...groups.entries()]
    .filter(([, rows]) => rows.length >= RECURRENCE_MIN)
    .map(([label, rows]) => ({
      kind: "recurring" as const,
      key: `${label}:${bucket}`,
      label,
      count: rows.length,
      items: rows.slice(-3).map((r) => ({ day: ddmm(spYmd(r.occurred_at)), quote: r.raw_quote })),
    }));
}

async function medicinePending(data: AgentData, now: Date): Promise<Candidate[]> {
  const [events, todos, names] = await Promise.all([data.events(sinceIso(now, 7), now.toISOString()), data.todos(), data.caregiverNames()]);
  const out: Candidate[] = [];
  for (const e of events.filter(counted).filter((x) => x.type === "medication_out")) {
    const hours = Math.floor((now.getTime() - new Date(e.occurred_at).getTime()) / 3_600_000);
    if (hours < MEDICINE_MIN_HOURS) continue;
    const todo = todos.find((t) => t.source_event_id === e.id && !t.done);
    if (!todo) continue;
    const owner = todo.owner_kind === "person" && todo.owner_id ? (names.get(todo.owner_id) ?? null) : null;
    out.push({ kind: "medicine_pending", key: todo.id, quote: e.raw_quote, hours, owner });
  }
  return out;
}

async function weekly(data: AgentData, now: Date): Promise<Candidate[]> {
  const { ymd, hour, weekday } = spParts(now);
  if (weekday !== 0 || hour !== 18) return [];
  const text = (await data.week()).trim();
  return text ? [{ kind: "weekly", key: ymd, text }] : [];
}

/** What is worth telling the family right now. Facts only: nothing here reads anything into what he said. */
export async function detect(data: AgentData, now: Date): Promise<Candidate[]> {
  return [...(await recurring(data, now)), ...(await medicinePending(data, now)), ...(await weekly(data, now))];
}
```
- [ ] **Step 4: Run, pass, typecheck.** If the "stable key inside the week" test fails because `NOW` and the 16:00 time fall in different 7-day buckets of the epoch, adjust the second timestamp inside the same bucket; the contract is "same label, same bucket, same key".
- [ ] **Step 5: Commit** `git commit -m "feat(agent): proactive triggers (recurring report, medicine pending, weekly)"`

---

### Task 4: Compose the text and the policy (pure)

**Files:** Create `api/src/agent/proactive/compose.ts`, `api/src/agent/proactive/policy.ts`; Tests `api/test/agent/proactive/compose.test.ts`, `api/test/agent/proactive/policy.test.ts`.

**Interfaces:** `compose(c: Candidate, person: string): string`, `oneLine(text: string, max?: number): string`; `PolicyConfig`, `decide({cfg, now, sentToday}): Decision`.

- [ ] **Step 1: Write the failing tests.**
```ts
// compose.test.ts
import { describe, expect, it } from "vitest";
import { compose, oneLine } from "../../../src/agent/proactive/compose.js";

describe("compose", () => {
  it("states a recurring report with dates and quotes", () => {
    expect(compose({ kind: "recurring", key: "k", label: "dor (barriga)", count: 3, items: [{ day: "21/11", quote: "Dor na barriga" }, { day: "22/11", quote: "A dor voltou" }] }, "Seu José")).toBe(
      "Seu José falou de dor (barriga) 3 vezes nos últimos 7 dias: 21/11 “Dor na barriga”; 22/11 “A dor voltou”. Quer que eu mostre um gráfico?",
    );
  });
  it("states a medicine whose task is still open, with or without an owner", () => {
    expect(compose({ kind: "medicine_pending", key: "t", quote: "O remédio tá acabando", hours: 51, owner: null }, "Seu José")).toBe("O recado “O remédio tá acabando” foi registrado há 51 h e a tarefa ainda está aberta (sem responsável).");
    expect(compose({ kind: "medicine_pending", key: "t", quote: "Acabou", hours: 30, owner: "Maria" }, "Seu José")).toContain("(com Maria)");
  });
  it("introduces the weekly summary", () => {
    expect(compose({ kind: "weekly", key: "k", text: "3 relatos de dor." }, "Seu José")).toBe("Resumo da semana de Seu José: 3 relatos de dor.");
  });
});

describe("oneLine", () => {
  it("flattens line breaks and cuts to the limit", () => {
    expect(oneLine("a\n\n b\t c")).toBe("a b c");
    expect(oneLine("x".repeat(700))).toHaveLength(600);
  });
});
```
```ts
// policy.test.ts
import { describe, expect, it } from "vitest";
import { decide, type PolicyConfig } from "../../../src/agent/proactive/policy.js";

const cfg: PolicyConfig = { enabled: true, quietStartHour: 22, quietEndHour: 7, maxPerDay: 3 };
const noon = new Date("2026-11-27T15:00:00Z"); // 12:00 in São Paulo

describe("decide", () => {
  it("sends in the daytime under the cap", () => {
    expect(decide({ cfg, now: noon, sentToday: 2 })).toEqual({ send: true });
  });
  it("is off when disabled", () => {
    expect(decide({ cfg: { ...cfg, enabled: false }, now: noon, sentToday: 0 })).toEqual({ send: false, reason: "disabled", defer: false });
  });
  it("waits during quiet hours, across midnight, and says it should be tried again", () => {
    for (const iso of ["2026-11-28T01:30:00Z" /* 22:30 */, "2026-11-28T05:00:00Z" /* 02:00 */, "2026-11-28T09:59:00Z" /* 06:59 */]) {
      expect(decide({ cfg, now: new Date(iso), sentToday: 0 })).toEqual({ send: false, reason: "quiet_hours", defer: true });
    }
    expect(decide({ cfg, now: new Date("2026-11-28T10:00:00Z"), sentToday: 0 }).send).toBe(true); // 07:00
  });
  it("stops at the daily cap", () => {
    expect(decide({ cfg, now: noon, sentToday: 3 })).toEqual({ send: false, reason: "daily_cap", defer: false });
  });
});
```
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Write the code.**
```ts
// compose.ts
import type { Candidate } from "./triggers.js";

const MAX_TEMPLATE = 600;

/** The nudge as text, built only from the facts of the candidate. No model, no reading between the lines. */
export function compose(c: Candidate, person: string): string {
  switch (c.kind) {
    case "recurring": {
      const items = c.items.map((i) => `${i.day} “${i.quote}”`).join("; ");
      return `${person} falou de ${c.label} ${c.count} vezes nos últimos 7 dias: ${items}. Quer que eu mostre um gráfico?`;
    }
    case "medicine_pending":
      return `O recado “${c.quote}” foi registrado há ${c.hours} h e a tarefa ainda está aberta (${c.owner ? `com ${c.owner}` : "sem responsável"}).`;
    case "weekly":
      return `Resumo da semana de ${person}: ${c.text}`;
  }
}

/** A WhatsApp template parameter cannot hold line breaks or tabs. */
export const oneLine = (text: string, max = MAX_TEMPLATE): string => text.replace(/\s+/g, " ").trim().slice(0, max);
```
```ts
// policy.ts
import { spParts } from "../time.js";

export interface PolicyConfig {
  enabled: boolean;
  quietStartHour: number;
  quietEndHour: number;
  maxPerDay: number;
}
export type Decision = { send: true } | { send: false; reason: "disabled" | "quiet_hours" | "daily_cap"; defer: boolean };

/** May a nudge go to this caregiver now? `defer` means try again later (it is not given up). */
export function decide(o: { cfg: PolicyConfig; now: Date; sentToday: number }): Decision {
  if (!o.cfg.enabled) return { send: false, reason: "disabled", defer: false };
  const { hour } = spParts(o.now);
  const { quietStartHour: start, quietEndHour: end } = o.cfg;
  const quiet = start > end ? hour >= start || hour < end : hour >= start && hour < end;
  if (quiet) return { send: false, reason: "quiet_hours", defer: true };
  if (o.sentToday >= o.cfg.maxPerDay) return { send: false, reason: "daily_cap", defer: false };
  return { send: true };
}
```
- [ ] **Step 4: Run, pass, typecheck.**
- [ ] **Step 5: Commit** `git commit -m "feat(agent): nudge texts and the sending policy"`

---

### Task 5: The feed and the engine

**Files:** Create `api/src/agent/proactive/feed.ts`, `api/src/agent/proactive/engine.ts`; Test `api/test/agent/proactive/engine.test.ts` (fakes, no Mongo).

**Interfaces:**
```ts
export interface FeedPort { append(personId: string, caregiverId: string, text: string, now: Date): Promise<void> }
export const FEED_TITLE = "Novidades do agente";
export function storeFeed(store: Store, notify?: (personId: string) => void): FeedPort;   // feed.ts

export interface EngineDeps {
  personIds: () => string[];
  data: (personId: string) => AgentData;
  directory: PeopleDirectory;
  store: AgentStore;
  feed: FeedPort;
  gateway?: WhatsAppGateway;
  policy: PolicyConfig;
  now: () => Date;
  log?: (message: string) => void;
}
export async function runProactive(d: EngineDeps): Promise<{ delivered: number; skipped: number }>;
```
- [ ] **Step 1: Write the failing tests** (`engine.test.ts`) with an in-memory `AgentStore` (`api/test/agent/memory-store.ts`), a recording `FeedPort`, a recording fake gateway (`sendText`, `sendTemplate` return `{ ok: true, id }`), `directory.caregivers` returning Maria (`+5589988161225`) and Pedro (`consents_whatsapp: false`), `data` = `fakeData({ events: async () => painEvents-like three pains in 7 days })`, `now = NOW`:
  1. **Delivers to the feed once**: after `runProactive` the feed has one entry per caregiver whose prefs have `feed: true`, containing "Seu José falou de dor (barriga) 3 vezes"; a **second run delivers nothing** (claimed once).
  2. **WhatsApp is opt-in**: with defaults nothing goes to the gateway; after `store.setPrefs("cg_maria", { whatsapp: true })` Maria gets a **template** `agente_novidade` with one parameter holding the one-line text when she has no inbound window; with `store.touchWindow("cg_maria", <NOW minus 2 h>)` she gets `sendText` instead; with a window of 25 h ago, a template again. Pedro (`consents_whatsapp: false`) never gets WhatsApp even with the preference on.
  3. **Quiet hours defer without claiming**: at 23:30 São Paulo nothing is delivered; at 08:00 of the next day the same nudge is delivered (it was not claimed).
  4. **Daily cap**: with `maxPerDay: 1` and two different candidates, only one is delivered that day; the other waits for the next day.
  5. **Disabled** (`enabled: false`): nothing happens and no claim is made.
  6. **A gateway failure** is recorded in the outcome and logged, does not throw, and the feed delivery still happened.
  7. **A caregiver with `feed: false` and `whatsapp: false`** gets nothing and no claim.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Write `feed.ts`.**
```ts
import { newId, type Store } from "../../voice/store.js";

export const FEED_TITLE = "Novidades do agente";

export interface FeedPort {
  append(personId: string, caregiverId: string, text: string, now: Date): Promise<void>;
}

/** The caregiver's "Novidades do agente" conversation: found by its title, created on the first nudge. */
export function storeFeed(store: Store, notify?: (personId: string) => void): FeedPort {
  return {
    async append(personId, caregiverId, text, now) {
      const at = now.toISOString();
      let conversation = (await store.conversationsOf(personId)).find((c) => c.caregiver_id === caregiverId && c.title === FEED_TITLE);
      if (!conversation) {
        conversation = { id: newId("conv"), elder_id: personId, caregiver_id: caregiverId, title: FEED_TITLE, created_at: at, updated_at: at, messages: [] };
        await store.insertConversation(conversation);
      }
      await store.appendConversationMessages(personId, conversation.id, [{ id: newId("msg"), from: "agent", at, paragraphs: [text] }], { updated_at: at });
      notify?.(personId);
    },
  };
}
```
- [ ] **Step 4: Write `engine.ts`.**
```ts
import type { PeopleDirectory } from "../../voice/store.js";
import type { WhatsAppGateway } from "../channels/whatsapp/gateway.js";
import type { AgentData } from "../data.js";
import type { AgentStore } from "../store.js";
import { spParts } from "../time.js";
import { compose, oneLine } from "./compose.js";
import type { FeedPort } from "./feed.js";
import { decide, type PolicyConfig } from "./policy.js";
import { detect } from "./triggers.js";

export const TEMPLATE = "agente_novidade";
const WINDOW_MS = 24 * 3600_000;

export interface EngineDeps {
  personIds: () => string[];
  data: (personId: string) => AgentData;
  directory: PeopleDirectory;
  store: AgentStore;
  feed: FeedPort;
  gateway?: WhatsAppGateway;
  policy: PolicyConfig;
  now: () => Date;
  log?: (message: string) => void;
}

/**
 * One pass of the proactive engine. Safe to run from several workers: a nudge is claimed with a unique insert
 * before anything is delivered. Never throws for one caregiver's failure.
 */
export async function runProactive(d: EngineDeps): Promise<{ delivered: number; skipped: number }> {
  const log = d.log ?? (() => {});
  let delivered = 0;
  let skipped = 0;
  const now = d.now();
  if (!d.policy.enabled) return { delivered, skipped };
  const { ymd } = spParts(now);
  for (const personId of d.personIds()) {
    const data = d.data(personId);
    const [person, caregivers, candidates] = await Promise.all([data.personName(), d.directory.caregivers(personId), detect(data, now)]);
    for (const c of candidates) {
      for (const cg of caregivers) {
        try {
          const prefs = await d.store.getPrefs(cg.id);
          const whatsapp = prefs.whatsapp && cg.consents_whatsapp !== false && !!d.gateway;
          if (!prefs.feed && !whatsapp) continue;
          const decision = decide({ cfg: d.policy, now, sentToday: await d.store.countNudgesToday(cg.id, ymd) });
          if (!decision.send) { skipped++; continue; }
          const id = `${cg.id}|${c.kind}|${c.key}`;
          if (!(await d.store.claimNudge({ id, caregiverId: cg.id, personId, kind: c.kind, day: ymd, at: now }))) continue;
          const text = compose(c, person);
          const channels: string[] = [];
          const results: Record<string, string> = {};
          if (prefs.feed) {
            await d.feed.append(personId, cg.id, text, now);
            channels.push("feed");
            results.feed = "ok";
          }
          if (whatsapp && d.gateway) {
            const last = await d.store.lastInbound(cg.id);
            const open = !!last && now.getTime() - last.getTime() < WINDOW_MS;
            const sent = open ? await d.gateway.sendText(cg.phone, text) : await d.gateway.sendTemplate(cg.phone, TEMPLATE, "pt_BR", [oneLine(text)]);
            channels.push(open ? "whatsapp_text" : "whatsapp_template");
            results.whatsapp = sent.ok ? "ok" : sent.error;
            if (!sent.ok) log(`proactive: whatsapp failed (${sent.error})`);
          }
          await d.store.recordNudge(id, { text, channels, results });
          delivered++;
        } catch (error) {
          log(`proactive: ${c.kind} for ${cg.id} failed (${error instanceof Error ? error.message : String(error)})`);
        }
      }
    }
  }
  return { delivered, skipped };
}
```
- [ ] **Step 5: Run the engine tests, all `test/agent`, typecheck.**
- [ ] **Step 6: Commit** `git commit -m "feat(agent): the proactive engine and the Novidades feed"`

---

### Task 6: Wire it: worker, routes, configuration, router window

**Files:** Modify `api/src/voice/worker.ts`, `api/src/voice/index.ts`, `api/src/config.ts`, `api/src/server.ts`, `api/src/agent/channels/whatsapp/router.ts`; Create `api/src/agent/routes.ts`; Test `api/test/voice/agent-proactive.test.ts` (Mongo), `api/test/agent/routes.test.ts` is covered inside it.

**Interfaces:** `startWorker` option `extra?: { name: string; everyMs: number; run: () => Promise<unknown> }[]`; `VoiceOptions.agent?: { proactive?: PolicyConfig & { everyS: number } }`; settings `AGENT_PROACTIVE` (`"0"`/`"1"`, default `"0"`), `AGENT_QUIET_START` (default 22), `AGENT_QUIET_END` (default 7), `AGENT_MAX_NUDGES_PER_DAY` (default 3), `AGENT_PROACTIVE_EVERY_S` (default 60).

- [ ] **Step 1: Write the failing integration test** `api/test/voice/agent-proactive.test.ts`, booting like `agent-whatsapp.test.ts` of Plan B with `voice.agent.proactive = { enabled: true, quietStartHour: 22, quietEndHour: 7, maxPerDay: 3, everyS: 60 }`, a controllable clock (`let clock = new Date("2026-11-23T15:00:00Z")`), the recording fake gateway, and three pains said through `/api/voice/v1/ingest/text` ("Tô com dor na barriga", "A dor na barriga voltou", "Dor na barriga de novo"). Drive the engine through the handle (`app.voice!.proactive!.run()`, exposed for tests) and assert: (a) the feed conversation "Novidades do agente" exists for Maria with the recurring text; (b) running again adds nothing; (c) `PUT /api/persons/<id>/agent/preferences` with `{ caregiver_id: "cg_maria", whatsapp: true }` returns `{ feed: true, whatsapp: true }`, `GET` returns the same, an unknown caregiver returns 400, a missing token returns 401 when `demoToken` is set; (d) after the preference, a **new** nudge (advance the clock a week and add three new pains) reaches the fake gateway as a template (no window) and, after `touchWindow` through an inbound message in the last hours, as text; (e) with `enabled: false` nothing is delivered.
- [ ] **Step 2: Run, see it fail.**
- [ ] **Step 3: `worker.ts`.** Add to the options type `extra?: { name: string; everyMs: number; run: () => Promise<unknown> }[]` and, before the returned handle:
```ts
  const extras = (o.extra ?? []).map((x) => setInterval(() => track(x.run(), x.name), x.everyMs));
```
  and in `stop()` add `extras.forEach(clearInterval);`.
- [ ] **Step 4: `routes.ts`** (`api/src/agent/routes.ts`):
```ts
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { bearerAuthorizer } from "../routes/authorize.js";
import type { PeopleDirectory } from "../voice/store.js";
import type { AgentStore } from "./store.js";

const Query = z.object({ caregiver_id: z.string().min(1) });
const Body = z.object({ caregiver_id: z.string().min(1), feed: z.boolean().optional(), whatsapp: z.boolean().optional() });

/** What a caregiver chooses to receive from the agent: the web feed (default on) and WhatsApp (default off). */
export function registerAgentRoutes(app: FastifyInstance, o: { store: AgentStore; directory: PeopleDirectory; demoToken?: string }): void {
  const authorized = bearerAuthorizer(o.demoToken);
  app.register(async (scope) => {
    scope.addHook("onRequest", async (req, reply) => { if (req.method !== "OPTIONS" && !authorized(req)) return reply.code(401).send({ error: "unauthorized" }); });
    const member = async (personId: string, caregiverId: string) => (await o.directory.caregivers(personId)).some((c) => c.id === caregiverId);

    scope.get<{ Params: { personId: string }; Querystring: unknown }>("/api/persons/:personId/agent/preferences", async (req, reply) => {
      const { caregiver_id } = Query.parse(req.query);
      if (!(await member(req.params.personId, caregiver_id))) return reply.code(400).send({ error: "unknown_caregiver" });
      return o.store.getPrefs(caregiver_id);
    });
    scope.put<{ Params: { personId: string } }>("/api/persons/:personId/agent/preferences", async (req, reply) => {
      const b = Body.parse(req.body);
      if (!(await member(req.params.personId, b.caregiver_id))) return reply.code(400).send({ error: "unknown_caregiver" });
      const patch: { feed?: boolean; whatsapp?: boolean } = {};
      if (b.feed !== undefined) patch.feed = b.feed;
      if (b.whatsapp !== undefined) patch.whatsapp = b.whatsapp;
      return o.store.setPrefs(b.caregiver_id, patch);
    });
  });
}
```
  Zod errors answer 400 through the app's error handler (as the voice routes do); if the default handler returns 500, add `scope.setErrorHandler` mapping `z.ZodError` to 400 `invalid_request` as `conversation-routes.ts` does.
- [ ] **Step 5: Router window.** In `router.ts` (Plan B), after the sender is resolved and the message claimed, call `await store.touchWindow(caregiver.id, now)`.
- [ ] **Step 6: `voice/index.ts`.** Create the `AgentStore` once, outside the `if (gateway)` block of Plan B. When `o.agent?.proactive?.enabled`, build `engineDeps` (`personIds: () => (o.demoPersonId ? [o.demoPersonId] : [])`, `data` = the same factory the agent uses, `directory`, `store: agentStore`, `feed: storeFeed(store, notify)`, `gateway`, `policy`, `now: deps.now`, `log: o.log`) and pass `extra: [{ name: "agente-proativo", everyMs: everyS * 1000, run: () => runProactive(engineDeps) }]` to `startWorker`; expose `proactive: { run: () => runProactive(engineDeps) }` on the `VoiceHandle` (used by tests). Register the routes: `registerAgentRoutes(app, { store: agentStore, directory, demoToken: o.demoToken })`.
- [ ] **Step 7: `config.ts` and `server.ts`.** Add the five settings (zod enums/numbers as the others) and pass `agent: { proactive: { enabled: config.AGENT_PROACTIVE === "1", quietStartHour, quietEndHour, maxPerDay, everyS } }` into the voice options; log `agent proactive: on` or `off`.
- [ ] **Step 8: Run** the integration test, then `MONGO_MEMORY=1 pnpm --filter @nolie/api test` and `pnpm -r typecheck`.
- [ ] **Step 9: Commit** `git commit -m "feat(agent): proactive engine in the worker, preferences route, settings"`

---

### Task 7: Templates, acceptance scripts, docs

**Files:** Create `api/tools/agent-templates.ts`, `api/tools/agent-nudge-check.ts`; Modify `docs/27-active-listening-api.md`, `api/README.md`, `docs/superpowers/specs/2026-11-27-family-agent-whatsapp-proactive-design.md` (section 9 table: appointment ahead = existing policy; after incident = later).

- [ ] **Step 1: `agent-templates.ts`.** Dry run by default; prints the payload of the template `agente_novidade` (language `pt_BR`, category `UTILITY`, body `Nolie informa: {{1}} Se quiser, responda esta mensagem para conversar com o agente.`, with the example `["Seu José falou de dor 3 vezes nesta semana."]`; the variable is not at the start or end of the body, as Meta requires). With `--create` it posts it to `https://graph.facebook.com/<version>/<WABA id>/message_templates` using `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_BUSINESS_ACCOUNT_ID` from the environment, and prints the returned id and status. Never prints the token.
- [ ] **Step 2: `agent-nudge-check.ts`.** Dry run: against the running API (`API_URL`), prints what the engine would say now for the demo person (reads `/api/persons/:id/messages`, builds the candidates with the same `detect`/`compose` over an HTTP-backed `AgentData`, or simply runs `detect` against a synthetic week it seeds through `/api/voice/v1/ingest/text` when `--seed` is passed) and `--send` sends the first text through `metaGateway` to `TEST_TO` only (`maxSends: 1`). Document the exact usage in the file header.
- [ ] **Step 3: Docs.** Describe the triggers, the policy, the opt-in, the settings, and the two deviations from the spec in `docs/27-active-listening-api.md` and `api/README.md`; fix the spec table.
- [ ] **Step 4: Full verification.** `MONGO_MEMORY=1 pnpm --filter @nolie/api test`, `pnpm --filter @nolie/web test`, `pnpm -r typecheck`; report counts.
- [ ] **Step 5 (controller, with the human's number): manual acceptance.** Create the template with `agent-templates.ts --create` (human approves the external action); wait for approval; with `AGENT_PROACTIVE=1`, `AGENT_WHATSAPP=1`, the allow-list set to one number and the preference `whatsapp: true`, seed three pains and run the check with `--send`; confirm the message arrives, reply to it and confirm the answer cites the nudge.
- [ ] **Step 6: Commit** `git commit -m "feat(agent): nudge templates, acceptance scripts and docs"`

## Definition of done for Plan C

- With `AGENT_PROACTIVE=1` the agent posts a recurring report, a stale medicine task and the weekly summary into the caregiver's "Novidades do agente" conversation, and to WhatsApp for those who opted in, once each, never at night, never more than 3 a day.
- A reply to a nudge continues the conversation with the nudge as context.
- Everything is off by default and every test runs without a network.
