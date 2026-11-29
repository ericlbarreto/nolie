import mongoose from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAgentStore } from "../../src/agent/store.js";
import type { Repository } from "../../src/db/repository.js";
import { DEMO_PERSON_ID } from "../../src/db/seed.js";
import type { Person } from "../../src/db/types.js";
import { expireIdleDemoPersons, startDemoExpiry } from "../../src/onboarding/expiry.js";
import type { Onboarding } from "../../src/onboarding/service.js";
import { newId } from "../../src/voice/store.js";
import { draftIncident } from "../helpers/incidents.js";
import { boot, useApiMongo } from "../voice/boot.js";
import { suite } from "../voice/harness.js";
import { SEEDED } from "./seeded.js";

useApiMongo();

const EVAL_WA = "558188887777";
const OTHER_WA = "558177776666";
const TTL_DAYS = 14;
const DAY_S = 86_400;
const FORM = { name: "Avaliador Teste", callee: null, wait_s: 60, address: "Rua do Teste, 10, Boa Viagem", city: "Recife" };

type Booted = Awaited<ReturnType<typeof boot>>;
type Done = { person_id: string; caregiver_id: string; device_id: string; access_code: string };

const bearer = (code: string) => ({ authorization: `Bearer ${code}` });

async function signUp(b: Booted, wa = EVAL_WA): Promise<Done> {
  const s = (await b.app.inject({ method: "POST", url: "/api/onboarding/start", payload: FORM, headers: { "x-forwarded-for": `203.0.113.${wa.slice(-2)}` } })).json();
  await b.whatsapp!.inbound(wa, `NOLIE ${s.code}`);
  const done = (await b.app.inject({ method: "GET", url: `/api/onboarding/pending/${s.pending_id}` })).json();
  expect(done.status).toBe("done");
  return done;
}

const leave = (b: Booted, code: string) => b.app.inject({ method: "POST", url: "/api/onboarding/leave", headers: bearer(code) });
const slotsLeft = async (b: Booted) => (await b.app.inject({ method: "GET", url: "/api/onboarding/config" })).json().slots_left as number;
const sweep = (b: Booted, repo: Repository = b.repository, log?: (m: string) => void) =>
  expireIdleDemoPersons({ onboarding: b.app.onboarding!, repo, ...(log ? { log } : {}) }, b.now(), TTL_DAYS);

/** Rows an analysis still in flight writes for an elder (the voice module and the agent). */
async function writeLateRows(b: Booted, personId: string): Promise<void> {
  const at = b.now().toISOString();
  await b.voice.store.insertUtterance({ id: newId("utt"), elder_id: personId, source: "text", trigger: "manual", recorded_at: at, transcript: "tô com dor", corrects_utterance_id: null, created_at: at, analysis_status: "done" });
  await b.voice.store.insertEvent({ id: newId("ev"), utterance_id: "u", elder_id: personId, type: "pain", raw_quote: "dor", confidence: 1, urgent: false, details: {}, status: "open", occurred_at: at });
  await b.voice.store.insertAction({ id: newId("act"), event_id: "ev", elder_id: personId, kind: "todo", status: "pending", payload: {}, execute_at: at, check_token: null, created_at: at, idempotency_key: newId("idem") });
  const agent = await createAgentStore(mongoose.connection.db!);
  await agent.createProposal({ personId, caregiverId: "cg_x", kind: "create_task", payload: {}, label: "x", createdAt: b.now(), expiresAt: new Date(b.now().getTime() + 60_000) });
}

const lateRows = (b: Booted, personId: string) => Promise.all([
  b.voice.store.count("utterances", { elder_id: personId }),
  b.voice.store.count("events", { elder_id: personId }),
  b.voice.store.count("actions", { elder_id: personId }),
  mongoose.connection.db!.collection("agent_proposals").countDocuments({ person_id: personId }),
]);

/** The voice module's own elder document (its settings: the doctors with the evaluator's number, the address). */
const elderDocs = (b: Booted, personId: string) => b.voice.store.count("elders", { _id: personId });

/** The incident side of a demo person: memberships, wristbands, the policy and its incidents. */
async function incidentSide(b: Booted, personId: string, incidentId: string) {
  return {
    members: (await b.repository.listMemberships(personId)).length,
    devices: (await b.repository.listDevicesByPerson(personId)).length,
    policy: !!(await b.repository.getPolicy(personId)),
    incident: !!(await b.repository.getIncident(incidentId)),
  };
}
const fall = async (b: Booted, s: Done) =>
  (await b.repository.createIncident(draftIncident({ key: `${s.device_id}:1`, person_id: s.person_id, device_id: s.device_id }))).id;

suite("onboarding: an idle Seu José expires", () => {
  it("unused for 15 days: retired everywhere, the slot and the WhatsApp are free again; 13 days: untouched", async () => {
    const b = await boot({ onboarding: true });
    const idle = await signUp(b);
    const busy = await signUp(b, OTHER_WA);
    const closed: string[] = [];
    b.app.onboarding!.onRetire((personId) => closed.push(personId));
    await writeLateRows(b, idle.person_id);
    await writeLateRows(b, busy.person_id);
    const incident = await fall(b, idle);
    // The second evaluator used theirs two days later; then 13 more days pass.
    b.adv(2 * DAY_S);
    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/session", headers: bearer(busy.access_code) })).statusCode).toBe(200);
    b.adv(13 * DAY_S);
    expect(await slotsLeft(b)).toBe(18);

    expect(await sweep(b)).toEqual({ expired: 1, finished: 0, failed: 0 });

    const person = await b.repository.getPerson(idle.person_id);
    expect(person?.demo).toMatchObject({ active: false, owner_phone_key: "", deactivated_at: b.now() });
    expect(closed).toEqual([idle.person_id]); // its live sockets closed
    expect(await lateRows(b, idle.person_id)).toEqual([0, 0, 0, 0]);
    expect(await elderDocs(b, idle.person_id)).toBe(0);
    expect(await incidentSide(b, idle.person_id, incident)).toEqual({ members: 0, devices: 0, policy: false, incident: false });
    expect((await b.repository.getCaregiver(idle.caregiver_id))?.phone).toBe("");
    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/session", headers: bearer(idle.access_code) })).statusCode).toBe(401);
    expect(await slotsLeft(b)).toBe(19);

    // 13 days without use: untouched.
    expect((await b.repository.getPerson(busy.person_id))?.demo?.active).toBe(true);
    expect(await lateRows(b, busy.person_id)).toEqual([1 + SEEDED.recados, 1 + SEEDED.recados, 1 + SEEDED.actions, 1]);
    expect(await elderDocs(b, busy.person_id)).toBe(1);

    // The same WhatsApp signs up again: a NEW Seu José, not "phone in use".
    const again = await signUp(b);
    expect(again.person_id).not.toBe(idle.person_id);
    expect(b.whatsapp!.texts.at(-1)?.text).toBe("Pronto! Pode voltar para a tela.");
  });

  it("a person used (or left) between the listing and the retirement is skipped", async () => {
    const b = await boot({ onboarding: true });
    const used = await signUp(b);
    const gone = await signUp(b, OTHER_WA);
    b.adv(15 * DAY_S);
    const repo = Object.create(b.repository) as Repository;
    repo.listDemoPersonsIdleSince = async (before) => {
      const idle = await b.repository.listDemoPersonsIdleSince(before);
      // Meanwhile: a session of one evaluator, "Sair" of the other.
      await b.repository.touchDemoPerson(used.person_id, b.now());
      expect((await leave(b, gone.access_code)).statusCode).toBe(200);
      return idle;
    };
    expect(await sweep(b, repo)).toEqual({ expired: 0, finished: 1, failed: 0 });
    expect((await b.repository.getPerson(used.person_id))?.demo?.active).toBe(true);
    expect(await elderDocs(b, used.person_id)).toBe(1);
  });

  it("one person whose retirement fails does not stop the others; the next run finishes it", async () => {
    const b = await boot({ onboarding: true });
    const broken = await signUp(b);
    const fine = await signUp(b, OTHER_WA);
    b.adv(15 * DAY_S);
    const erase = b.voice.retireElder.bind(b.voice);
    b.voice.retireElder = async (personId, caregiverIds) => {
      if (personId === broken.person_id) throw new TypeError("voice store down");
      await erase(personId, caregiverIds);
    };
    const logs: string[] = [];
    expect(await sweep(b, b.repository, (m) => logs.push(m))).toEqual({ expired: 1, finished: 0, failed: 1 });
    expect(logs).toEqual([`expiry: ${broken.person_id} not retired (TypeError)`]);
    expect((await b.repository.getPerson(fine.person_id))?.demo?.active).toBe(false);
    expect(await elderDocs(b, fine.person_id)).toBe(0);
    // Deactivated, not yet erased.
    expect((await b.repository.getPerson(broken.person_id))?.demo?.active).toBe(false);
    expect(await elderDocs(b, broken.person_id)).toBe(1);

    b.voice.retireElder = erase;
    b.adv(3600);
    expect(await sweep(b)).toEqual({ expired: 0, finished: 2, failed: 0 });
    expect(await elderDocs(b, broken.person_id)).toBe(0);
    expect(await b.repository.listMemberships(broken.person_id)).toEqual([]);
  });
});

suite("onboarding: the sweep erases again what came after the leave", () => {
  it("late rows of an analysis in flight at Sair are deleted; a person deactivated over 14 days ago is not swept again", async () => {
    const b = await boot({ onboarding: true });
    const a = await signUp(b);
    expect((await leave(b, a.access_code)).statusCode).toBe(200);
    // The analysis that was running finishes after the erase.
    await writeLateRows(b, a.person_id);
    await b.voice.store.insertElder({ id: a.person_id, name: "Seu José", age: 78, address: FORM.address, city: FORM.city });
    expect(await lateRows(b, a.person_id)).toEqual([1, 1, 1, 1]);

    b.adv(3600);
    expect(await sweep(b)).toEqual({ expired: 0, finished: 1, failed: 0 });
    expect(await lateRows(b, a.person_id)).toEqual([0, 0, 0, 0]);
    expect(await elderDocs(b, a.person_id)).toBe(0);

    b.adv(15 * DAY_S);
    await writeLateRows(b, a.person_id);
    expect(await sweep(b)).toEqual({ expired: 0, finished: 0, failed: 0 });
    expect(await lateRows(b, a.person_id)).toEqual([1, 1, 1, 1]);
  });

  it("a leave whose erase fails after the deactivation answers 202 and the next sweep completes it", async () => {
    const b = await boot({ onboarding: true });
    const a = await signUp(b);
    await writeLateRows(b, a.person_id);
    const incident = await fall(b, a);
    const erase = b.voice.retireElder.bind(b.voice);
    let failures = 1;
    b.voice.retireElder = async (personId, caregiverIds) => {
      if (failures-- > 0) throw new Error("voice store down");
      await erase(personId, caregiverIds);
    };

    const res = await leave(b, a.access_code);
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ status: "erasing" });
    expect((await b.repository.getPerson(a.person_id))?.demo?.active).toBe(false);
    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/session", headers: bearer(a.access_code) })).statusCode).toBe(401);
    expect(await lateRows(b, a.person_id)).toEqual([1 + SEEDED.recados, 1 + SEEDED.recados, 1 + SEEDED.actions, 1]);

    b.adv(3600);
    expect(await sweep(b)).toEqual({ expired: 0, finished: 1, failed: 0 });
    expect(await lateRows(b, a.person_id)).toEqual([0, 0, 0, 0]);
    expect(await elderDocs(b, a.person_id)).toBe(0);
    expect(await incidentSide(b, a.person_id, incident)).toEqual({ members: 0, devices: 0, policy: false, incident: false });
  });

  it("a leave that fails while the person is still active answers 5xx and changes nothing", async () => {
    const b = await boot({ onboarding: true });
    const a = await signUp(b);
    const deactivate = b.repository.deactivateDemoPerson.bind(b.repository);
    b.repository.deactivateDemoPerson = async () => { throw new Error("database down"); };
    const res = await leave(b, a.access_code);
    expect(res.statusCode).toBeGreaterThanOrEqual(500);
    expect((await b.repository.getPerson(a.person_id))?.demo?.active).toBe(true);
    expect(await elderDocs(b, a.person_id)).toBe(1);
    // Trying again works.
    b.repository.deactivateDemoPerson = deactivate;
    expect((await leave(b, a.access_code)).statusCode).toBe(200);
    expect(await elderDocs(b, a.person_id)).toBe(0);
  });
});

suite("onboarding: what counts as use", () => {
  it("an inbound WhatsApp from the owner moves last_used_at, at most every 10 minutes", async () => {
    const b = await boot({ onboarding: true });
    const a = await signUp(b);
    const signedUpAt = b.now();
    const lastUsed = async () => (await b.repository.getPerson(a.person_id))?.demo?.last_used_at;
    expect(await lastUsed()).toEqual(signedUpAt);

    b.adv(DAY_S);
    const first = b.now();
    await b.whatsapp!.inbound(EVAL_WA, "como ele está?");
    expect(await lastUsed()).toEqual(first);
    b.adv(5 * 60);
    await b.whatsapp!.inbound(EVAL_WA, "e os remédios?");
    expect(await lastUsed()).toEqual(first); // throttled
    b.adv(6 * 60);
    await b.whatsapp!.inbound(EVAL_WA, "obrigado");
    expect(await lastUsed()).toEqual(b.now());
  });
});

suite("onboarding: a tap on the fall WhatsApp's buttons counts as use", () => {
  it("the owner's tap moves last_used_at (throttled like the rest); someone else's does not", async () => {
    const replies: string[] = [];
    const whatsappClient = { async sendTemplate() { return { ok: false as const, error: "unused" }; }, async sendText({ text }: { to: string; text: string }) { replies.push(text); return { ok: true as const, id: "wamid.x" }; } };
    const b = await boot({ onboarding: true, whatsappClient });
    const a = await signUp(b);
    const signedUpAt = b.now();
    const lastUsed = async () => (await b.repository.getPerson(a.person_id))?.demo?.last_used_at;
    const [seeded] = await b.repository.listIncidentsByPerson(a.person_id);

    b.adv(DAY_S);
    expect((await b.whatsapp!.tap(OTHER_WA, `fall:${seeded!.id}:going`)).statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 100));
    expect(await lastUsed()).toEqual(signedUpAt);

    const at = b.now();
    expect((await b.whatsapp!.tap(EVAL_WA, `fall:${seeded!.id}:going`)).statusCode).toBe(200);
    await vi.waitFor(async () => expect(await lastUsed()).toEqual(at));
    // The answer itself is unchanged: yesterday's fall is already closed.
    await vi.waitFor(() => expect(replies).toEqual([`Esse alerta já foi encerrado por ${FORM.name}.`]));
  });
});

suite("onboarding: mode 0 and the fixed Seu José", () => {
  it("the sweep never touches the fixed Seu José (no demo field), however long it is idle", async () => {
    const b = await boot({ onboarding: true });
    const before = await b.repository.getPerson(DEMO_PERSON_ID);
    expect(before?.demo).toBeUndefined();
    const members = (await b.repository.listMemberships(DEMO_PERSON_ID)).length;
    expect(members).toBeGreaterThan(0);
    expect(await elderDocs(b, DEMO_PERSON_ID)).toBe(1);
    b.adv(60 * DAY_S);
    expect(await sweep(b)).toEqual({ expired: 0, finished: 0, failed: 0 });
    // Even asked directly, the erase of an inactive demo person does nothing to it.
    await b.app.onboarding!.finishRetire(DEMO_PERSON_ID);
    expect(await b.repository.getPerson(DEMO_PERSON_ID)).toEqual(before);
    expect(await b.repository.listMemberships(DEMO_PERSON_ID)).toHaveLength(members);
    expect(await elderDocs(b, DEMO_PERSON_ID)).toBe(1);
  });

  it("mode 0 has no onboarding, so the server starts no sweep", async () => {
    const b = await boot();
    expect(b.app.onboarding).toBeUndefined();
  });
});

describe("startDemoExpiry", () => {
  afterEach(() => { vi.useRealTimers(); });

  const person = (id: string, lastUsed: Date): Person => ({
    person_id: id, display_name: "Seu José",
    demo: { access_hashes: [], owner_phone_key: "k", created_at: lastUsed, last_used_at: lastUsed, active: true },
  });

  it("runs once at start, then on every tick; never overlaps itself; logs only when something happened", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-12-31T12:00:00Z");
    const idle = person("demo_idle", new Date(now.getTime() - 20 * DAY_S * 1000));
    const people = new Map([[idle.person_id, idle]]);
    let release: (() => void) | undefined;
    const retire = vi.fn(async (id: string) => {
      await new Promise<void>((r) => { release = r; });
      people.get(id)!.demo!.active = false;
    });
    const repo = {
      listDemoPersonsIdleSince: async () => [...people.values()].filter((p) => p.demo!.active),
      listInactiveDemoPersonIdsSince: async () => [],
      getPerson: async (id: string) => people.get(id),
    } as unknown as Repository;
    const onboarding = { retire, finishRetire: vi.fn(async () => {}) } as unknown as Onboarding;
    const logs: string[] = [];
    const expiry = startDemoExpiry({ onboarding, repo, ttlDays: TTL_DAYS, everyMs: 1000, now: () => now, log: (m) => logs.push(m) });

    await vi.advanceTimersByTimeAsync(0);
    expect(retire).toHaveBeenCalledTimes(1); // the run at start, still going
    await vi.advanceTimersByTimeAsync(3000); // three ticks while it runs: skipped
    expect(retire).toHaveBeenCalledTimes(1);
    release!();
    await vi.advanceTimersByTimeAsync(0);
    expect(logs).toEqual(["expiry: 1 idle demo persons expired, 0 finished, 0 failed"]);
    await vi.advanceTimersByTimeAsync(1000); // nothing idle any more: no log
    expect(logs).toHaveLength(1);
    expiry.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
