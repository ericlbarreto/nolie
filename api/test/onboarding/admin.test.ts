import mongoose from "mongoose";
import { expect, it } from "vitest";
import { createAgentStore } from "../../src/agent/store.js";
import { DEMO_PERSON_ID } from "../../src/db/seed.js";
import { newId } from "../../src/voice/store.js";
import { draftIncident } from "../helpers/incidents.js";
import { boot, useApiMongo } from "../voice/boot.js";
import { suite } from "../voice/harness.js";
import { SEEDED } from "./seeded.js";

useApiMongo();

const ADMIN = "admin-token-0123456789";
const EVAL_WA = "558188887777";
const OTHER_WA = "558177776666";
const FORM = { name: "Avaliador Teste", callee: null, wait_s: 60, address: "Rua do Teste, 10, Boa Viagem", city: "Recife" };
const INVALID_REPLY = "Esse código não vale mais. Gere um novo na tela.";

type Booted = Awaited<ReturnType<typeof boot>>;
type Done = { person_id: string; caregiver_id: string; device_id: string; access_code: string };

const bearer = (code: string) => ({ authorization: `Bearer ${code}` });
const start = (b: Booted, ip: string) => b.app.inject({ method: "POST", url: "/api/onboarding/start", payload: FORM, headers: { "x-forwarded-for": ip } });

async function signUp(b: Booted, wa = EVAL_WA): Promise<Done> {
  const s = (await start(b, `203.0.113.${wa.slice(-2)}`)).json();
  await b.whatsapp!.inbound(wa, `NOLIE ${s.code}`);
  const done = (await b.app.inject({ method: "GET", url: `/api/onboarding/pending/${s.pending_id}` })).json();
  expect(done.status).toBe("done");
  return done;
}

const reset = (b: Booted, headers: Record<string, string> = bearer(ADMIN)) => b.app.inject({ method: "POST", url: "/api/admin/demo/reset", headers });
const slotsLeft = async (b: Booted) => (await b.app.inject({ method: "GET", url: "/api/onboarding/config" })).json().slots_left as number;
const voiceRows = (b: Booted, personId: string) => Promise.all([
  b.voice.store.count("utterances", { elder_id: personId }),
  b.voice.store.count("elders", { _id: personId }),
  mongoose.connection.db!.collection("agent_proposals").countDocuments({ person_id: personId }),
]);

/** A person with an incident and the rows the voice module and the agent keep. */
async function fill(b: Booted, s: Done): Promise<string> {
  const at = b.now().toISOString();
  await b.voice.store.insertUtterance({ id: newId("utt"), elder_id: s.person_id, source: "text", trigger: "manual", recorded_at: at, transcript: "tô com dor", corrects_utterance_id: null, created_at: at, analysis_status: "done" });
  const agent = await createAgentStore(mongoose.connection.db!);
  await agent.createProposal({ personId: s.person_id, caregiverId: "cg_x", kind: "create_task", payload: {}, label: "x", createdAt: b.now(), expiresAt: new Date(b.now().getTime() + 60_000) });
  return (await b.repository.createIncident(draftIncident({ key: `${s.device_id}:1`, person_id: s.person_id, device_id: s.device_id }))).id;
}

suite("admin reset of every demo Seu José", () => {
  it("without DEMO_ADMIN_TOKEN, or with evaluator mode off, the route does not exist", async () => {
    const none = await boot({ onboarding: true });
    expect((await reset(none)).statusCode).toBe(404);
    const off = await boot({ seedFixed: false });
    expect((await reset(off)).statusCode).toBe(404);
  });

  it("missing, malformed, wrong token or an evaluator's access code: 401 and nothing changes", async () => {
    const b = await boot({ onboarding: { adminToken: ADMIN } });
    const s = await signUp(b);
    const incident = await fill(b, s);
    const pendingStart = (await start(b, "203.0.113.9")).json();

    for (const headers of [{}, { authorization: ADMIN }, { authorization: "Bearer" }, bearer("wrong-token-0123456789"), bearer(ADMIN + "x"), bearer(s.access_code)]) {
      const res = await reset(b, headers);
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: "unauthorized" });
      expect(res.headers["cache-control"]).toBe("no-store");
    }
    expect((await b.repository.getPerson(s.person_id))?.demo?.active).toBe(true);
    expect(await b.repository.getIncident(incident)).toBeTruthy();
    expect(await voiceRows(b, s.person_id)).toEqual([1 + SEEDED.recados, 1, 1]);
    expect(await slotsLeft(b)).toBe(19);
    await b.whatsapp!.inbound(OTHER_WA, `NOLIE ${pendingStart.code}`);
    expect(b.whatsapp!.texts.at(-1)?.text).toBe("Pronto! Pode voltar para a tela.");
  });

  it("the right token retires every demo person, drops the pending codes and leaves the fixed Seu José alone", async () => {
    const b = await boot({ onboarding: { adminToken: ADMIN, maxActive: 5 } });
    const first = await signUp(b);
    const second = await signUp(b, OTHER_WA);
    const incidents = [await fill(b, first), await fill(b, second)];
    const closed: string[] = [];
    b.app.onboarding!.onRetire((personId) => closed.push(personId));
    // A third left earlier (inactive, rows still there): re-erased too.
    const left = await signUp(b, "558166665555");
    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/leave", headers: bearer(left.access_code) })).statusCode).toBe(200);
    const pending = (await start(b, "203.0.113.50")).json();
    expect(await slotsLeft(b)).toBe(3);
    const fixedBefore = await b.repository.getPerson(DEMO_PERSON_ID);

    const res = await reset(b);
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json()).toEqual({ retired: 2, finished: 1, failed: 0 });

    // Its sockets closed: the two retired now, and the one that left earlier (that leave fired it already).
    expect(closed.sort()).toEqual([first.person_id, second.person_id, left.person_id].sort());
    expect(await b.repository.listActiveDemoPersonIds()).toEqual([]);
    expect(await slotsLeft(b)).toBe(5);
    for (const [s, incident] of [[first, incidents[0]!], [second, incidents[1]!]] as const) {
      expect((await b.repository.getPerson(s.person_id))?.demo?.active).toBe(false);
      expect(await b.repository.getIncident(incident)).toBeUndefined();
      expect(await b.repository.listMemberships(s.person_id)).toEqual([]);
      expect(await voiceRows(b, s.person_id)).toEqual([0, 0, 0]);
      expect((await b.app.inject({ method: "POST", url: "/api/onboarding/session", headers: bearer(s.access_code) })).statusCode).toBe(401);
    }
    // The code on a screen stops working.
    const before = b.whatsapp!.texts.length;
    await b.whatsapp!.inbound("558155554444", `NOLIE ${pending.code}`);
    expect(b.whatsapp!.texts.slice(before).map((t) => t.text)).toEqual([INVALID_REPLY]);
    expect((await b.app.inject({ method: "GET", url: `/api/onboarding/pending/${pending.pending_id}` })).json()).toEqual({ status: "expired" });
    // The fixed, non-demo Seu José is untouched.
    expect(await b.repository.getPerson(DEMO_PERSON_ID)).toEqual(fixedBefore);
    expect((await b.repository.listMemberships(DEMO_PERSON_ID)).length).toBeGreaterThan(0);

    // A second reset finds nothing active; the finished ones are erased again (idempotent).
    expect((await reset(b)).json()).toEqual({ retired: 0, finished: 3, failed: 0 });

    // A fresh signup works afterwards.
    const again = await signUp(b);
    expect(again.person_id).not.toBe(first.person_id);
    expect(await slotsLeft(b)).toBe(4);
  });

  it("one person that fails to retire is counted and the others still go", async () => {
    const b = await boot({ onboarding: { adminToken: ADMIN } });
    const bad = await signUp(b);
    const good = await signUp(b, OTHER_WA);
    const original = b.repository.deactivateDemoPerson.bind(b.repository);
    b.repository.deactivateDemoPerson = async (personId, at) => {
      if (personId === bad.person_id) throw new TypeError("boom");
      return original(personId, at);
    };
    expect((await reset(b)).json()).toEqual({ retired: 1, finished: 0, failed: 1 });
    expect((await b.repository.getPerson(good.person_id))?.demo?.active).toBe(false);
    expect((await b.repository.getPerson(bad.person_id))?.demo?.active).toBe(true);
  });
});
