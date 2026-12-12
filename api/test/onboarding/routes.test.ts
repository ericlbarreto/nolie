import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import mongoose from "mongoose";
import { expect, it } from "vitest";
import { createAgentStore } from "../../src/agent/store.js";
import { phoneKey } from "../../src/agent/channels/whatsapp/phone.js";
import { hashAccessCode } from "../../src/onboarding/codes.js";
import { newId } from "../../src/voice/store.js";
import { suite } from "../voice/harness.js";
import { SEEDED } from "./seeded.js";
import { boot, BOOT_ACCESS_SECRET, BOOT_AGENT_NUMBER, useApiMongo } from "../voice/boot.js";

useApiMongo();

const EVAL_WA = "558188887777"; // how WhatsApp delivers +55 81 98888-7777 (no ninth digit)
const EVAL_PHONE = "+5581988887777";
const DONE_REPLY = "Pronto! Pode voltar para a tela.";
const IN_USE_REPLY = "Este número já tem um cadastro. Se foi você que pediu, volte à tela e toque em Entrar no meu cadastro. Se não foi você, ignore esta mensagem.";
const TOO_MANY_REPLY = "Muitos cadastros nesta hora. Tente de novo em alguns minutos.";
const INVALID_REPLY = "Esse código não vale mais. Gere um novo na tela.";

const FORM = {
  name: "Avaliador Teste",
  callee: null,
  wait_s: 5, // the signup default for the final demo
  address: "Rua do Teste, 10, Boa Viagem",
  city: "Recife",
};

type Booted = Awaited<ReturnType<typeof boot>>;

async function start(b: Booted, body: unknown = FORM, ip = "203.0.113.7") {
  return b.app.inject({ method: "POST", url: "/api/onboarding/start", payload: body as object, headers: { "x-forwarded-for": ip } });
}
const pending = async (b: Booted, id: string) => (await b.app.inject({ method: "GET", url: `/api/onboarding/pending/${id}` })).json();
const bearer = (code: string) => ({ authorization: `Bearer ${code}` });

/** A full signup confirmed from `wa`. Returns the `done` payload. */
async function signUp(b: Booted, wa = EVAL_WA, body: unknown = FORM, ip?: string) {
  const s = (await start(b, body, ip)).json();
  await b.whatsapp!.inbound(wa, `NOLIE ${s.code}`);
  const done = await pending(b, s.pending_id);
  expect(done.status).toBe("done");
  return done as { status: "done"; person_id: string; caregiver_id: string; device_id: string; access_code: string };
}

suite("onboarding: signup confirmed by a WhatsApp message to Nolie", () => {
  it("config tells the web app the mode, the free slots and Nolie's number", async () => {
    const b = await boot({ onboarding: true });
    const res = await b.app.inject({ method: "GET", url: "/api/onboarding/config" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ required: true, slots_left: 20, whatsapp_number: BOOT_AGENT_NUMBER });
  });

  it("happy path: start, the evaluator sends NOLIE <code>, the screen gets the session once", async () => {
    const b = await boot({ onboarding: true });
    const res = await start(b);
    expect(res.statusCode).toBe(200);
    const s = res.json();
    expect(s.code).toMatch(/^\d{6}$/);
    expect(s.pending_id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(s.wa_link).toBe(`https://wa.me/5511912345678?text=NOLIE%20${s.code}`);
    expect(s.expires_in_s).toBe(600);
    expect(await pending(b, s.pending_id)).toEqual({ status: "waiting" });

    // Through the real signed webhook.
    const hook = await b.whatsapp!.deliver(EVAL_WA, `nolie ${s.code}`);
    expect(hook.statusCode).toBe(200);
    for (let i = 0; i < 40 && !b.whatsapp!.texts.length; i++) await new Promise((r) => setTimeout(r, 50));
    expect(b.whatsapp!.texts).toEqual([{ to: `+${EVAL_WA}`, text: DONE_REPLY }]);

    const done = await pending(b, s.pending_id);
    expect(done).toMatchObject({ status: "done" });
    expect(done.person_id).toMatch(/^person_[0-9a-f]{12}$/);
    expect(done.caregiver_id).toMatch(/^cg_[0-9a-f]{12}$/);
    expect(done.device_id).toMatch(/^wristband-[0-9a-f]{12}$/);
    expect(done.access_code).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    // The screen shows who confirmed ("não é você? Sair"): the last four digits only.
    expect(done.confirmed_phone_masked).toBe("•••7777");
    // The plaintext code is handed over once only.
    expect(await pending(b, s.pending_id)).toEqual({ status: "done" });

    // Incident side: the demo person, the owner with the verified phone (ninth digit back), the policy, a wristband.
    const person = await b.repository.getPerson(done.person_id);
    expect(person?.display_name).toBe("Seu José");
    expect(person?.address).toBe(FORM.address);
    expect(person?.demo).toMatchObject({ active: true, owner_phone_key: phoneKey(EVAL_PHONE), access_hashes: [hashAccessCode(BOOT_ACCESS_SECRET, done.access_code)] });
    expect((await b.repository.getCaregiver(done.caregiver_id))).toMatchObject({ name: FORM.name, phone: EVAL_PHONE });
    const members = await b.repository.listMemberships(done.person_id);
    expect(members.map((m) => [m.caregiver_id, m.role, m.channels])).toEqual([[done.caregiver_id, "owner", ["whatsapp_message", "phone_call"]]]);
    expect((await b.repository.getPolicy(done.person_id))?.steps.map((x) => [x.caregiver_id, x.channel, x.wait_s])).toEqual([
      [done.caregiver_id, "whatsapp_message", 5],
      [done.caregiver_id, "phone_call", 5],
    ]);
    expect((await b.repository.listDevicesByPerson(done.person_id)).map((d) => d.device_id)).toEqual([done.device_id]);

    // Voice side: medicines, the home address and city.
    const elder = await b.voice.store.getElder(done.person_id);
    expect(elder).toMatchObject({ address: FORM.address, city: FORM.city });
    expect(elder?.doctors ?? []).toEqual([]); // no doctors: the Nolie no longer messages them
    expect((await b.voice.store.medsOf(done.person_id)).map((m) => m.name).sort()).toEqual(["Losartana", "Metformina"]);

    // The session route opens with the access code and moves "last used" forward.
    b.adv(3600);
    const session = await b.app.inject({ method: "POST", url: "/api/onboarding/session", headers: bearer(done.access_code) });
    expect(session.statusCode).toBe(200);
    expect(session.json()).toEqual({ person_id: done.person_id, caregiver_id: done.caregiver_id, device_id: done.device_id });
    expect((await b.repository.getPerson(done.person_id))?.demo?.last_used_at).toEqual(b.now());
    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/session" })).statusCode).toBe(401);
    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/session", headers: bearer("0".repeat(26)) })).statusCode).toBe(401);
    expect((await b.app.inject({ method: "GET", url: "/api/onboarding/config" })).json().slots_left).toBe(19);
  });

  it("a wrong or expired code creates nothing and says the code is no longer valid", async () => {
    const b = await boot({ onboarding: true });
    const s = (await start(b)).json();
    const wrong = s.code === "000000" ? "000001" : "000000";
    await b.whatsapp!.inbound(EVAL_WA, `NOLIE ${wrong}`);
    expect(b.whatsapp!.texts).toEqual([{ to: `+${EVAL_WA}`, text: INVALID_REPLY }]);
    expect(await pending(b, s.pending_id)).toEqual({ status: "waiting" });

    b.adv(601);
    expect(await pending(b, s.pending_id)).toEqual({ status: "expired" });
    await b.whatsapp!.inbound(EVAL_WA, `NOLIE ${s.code}`);
    expect(b.whatsapp!.texts.at(-1)).toEqual({ to: `+${EVAL_WA}`, text: INVALID_REPLY });
    expect(await b.repository.listActiveDemoPersonIds()).toEqual([]);
    expect(await pending(b, "no-such-pending")).toEqual({ status: "expired" });
  });

  it("the intercept comes first: a known caregiver's NOLIE message never reaches the agent", async () => {
    const b = await boot({ onboarding: true });
    // Maria of the fixed seed is a known number of the agent channel.
    await b.whatsapp!.inbound("5500000000001", "NOLIE 123456");
    expect(b.whatsapp!.texts).toEqual([{ to: "+5500000000001", text: INVALID_REPLY }]);
    // Anything else still goes the usual way.
    await b.whatsapp!.inbound("558188887777", "oi");
    expect(b.whatsapp!.texts.at(-1)?.text).toMatch(/^Não reconheço este número/);
  });

  it("a sender who keeps guessing codes is ignored after five wrong tries", async () => {
    const b = await boot({ onboarding: true });
    const s = (await start(b)).json();
    const wrong = (i: number) => String((Number(s.code) + 1 + i) % 1_000_000).padStart(6, "0");
    for (let i = 0; i < 5; i++) await b.whatsapp!.inbound(EVAL_WA, `NOLIE ${wrong(i)}`);
    expect(b.whatsapp!.texts).toHaveLength(5);
    // Even the right code is not looked at any more for this hour, and no reply goes out.
    await b.whatsapp!.inbound(EVAL_WA, `NOLIE ${s.code}`);
    expect(b.whatsapp!.texts).toHaveLength(5);
    expect(await pending(b, s.pending_id)).toEqual({ status: "waiting" });
  });

  it("the same WhatsApp with an active signup: phone_in_use, then enter gives a new code to the existing Seu José", async () => {
    const b = await boot({ onboarding: true });
    const first = await signUp(b);

    const s = (await start(b)).json();
    // Another spelling of the same number (with the ninth digit).
    await b.whatsapp!.inbound("5581988887777", `NOLIE ${s.code}`);
    expect(b.whatsapp!.texts.at(-1)).toEqual({ to: "+5581988887777", text: IN_USE_REPLY });
    expect(await pending(b, s.pending_id)).toEqual({ status: "phone_in_use", can_enter: true });
    expect(await b.repository.listActiveDemoPersonIds()).toEqual([first.person_id]);

    const entered = await b.app.inject({ method: "POST", url: `/api/onboarding/enter/${s.pending_id}` });
    expect(entered.statusCode).toBe(200);
    const e = entered.json();
    expect(e).toMatchObject({ status: "done", person_id: first.person_id, caregiver_id: first.caregiver_id, device_id: first.device_id });
    expect(e.access_code).not.toBe(first.access_code);
    expect(e.confirmed_phone_masked).toBe("•••7777");
    // Both codes open the same Seu José.
    for (const code of [first.access_code, e.access_code]) {
      expect((await b.app.inject({ method: "POST", url: "/api/onboarding/session", headers: bearer(code) })).json().person_id).toBe(first.person_id);
    }
    // Once only.
    expect((await b.app.inject({ method: "POST", url: `/api/onboarding/enter/${s.pending_id}` })).statusCode).toBe(409);
  });

  it("enter on a signup that was retired meanwhile: 409, and the screen sees expired (not an empty done)", async () => {
    const b = await boot({ onboarding: true });
    const first = await signUp(b);
    const s = (await start(b)).json();
    await b.whatsapp!.inbound(EVAL_WA, `NOLIE ${s.code}`);
    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/leave", headers: bearer(first.access_code) })).statusCode).toBe(200);
    expect((await b.app.inject({ method: "POST", url: `/api/onboarding/enter/${s.pending_id}` })).statusCode).toBe(409);
    expect(await pending(b, s.pending_id)).toEqual({ status: "expired" });
  });

  it("enter is refused for a pending that is not phone_in_use, and after ten minutes", async () => {
    const b = await boot({ onboarding: true });
    const waiting = (await start(b)).json();
    expect((await b.app.inject({ method: "POST", url: `/api/onboarding/enter/${waiting.pending_id}` })).statusCode).toBe(409);
    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/enter/nope" })).statusCode).toBe(409);

    await signUp(b);
    const s = (await start(b)).json();
    await b.whatsapp!.inbound(EVAL_WA, `NOLIE ${s.code}`);
    b.adv(601);
    expect(await pending(b, s.pending_id)).toEqual({ status: "phone_in_use", can_enter: false });
    expect((await b.app.inject({ method: "POST", url: `/api/onboarding/enter/${s.pending_id}` })).statusCode).toBe(409);
  });

  it("a callee with the owner's own number is treated as none; another number only gets the call", async () => {
    const b = await boot({ onboarding: true });
    const same = await signUp(b, EVAL_WA, { ...FORM, callee: { name: "Eu mesmo", phone: "81 98888-7777" } });
    expect((await b.repository.listMemberships(same.person_id)).map((m) => m.caregiver_id)).toEqual([same.caregiver_id]);
    expect((await b.repository.getPolicy(same.person_id))?.steps[1]?.caregiver_id).toBe(same.caregiver_id);

    const other = await signUp(b, "558177776666", { ...FORM, callee: { name: "Contato", phone: "+55 81 97777-0000" } });
    const members = await b.repository.listMemberships(other.person_id);
    const callee = members.find((m) => m.role !== "owner")!;
    expect(callee).toMatchObject({ label: "contato", channels: ["phone_call"] });
    expect((await b.repository.getCaregiver(callee.caregiver_id))?.phone).toBe("+5581977770000");
    expect(members.find((m) => m.role === "owner")?.channels).toEqual(["whatsapp_message"]);
    expect((await b.repository.getPolicy(other.person_id))?.steps[1]?.caregiver_id).toBe(callee.caregiver_id);
  });

  it("the 21st signup sees slots_full", async () => {
    const b = await boot({ onboarding: true });
    const at = b.now();
    for (let i = 0; i < 20; i++) {
      await b.repository.upsertPerson({ person_id: `person_full${i}`, display_name: "Seu José", demo: { access_hashes: [`h${i}`], owner_phone_key: `55819000000${i.toString().padStart(2, "0")}`, created_at: at, last_used_at: at, active: true } });
    }
    expect((await b.app.inject({ method: "GET", url: "/api/onboarding/config" })).json().slots_left).toBe(0);
    const res = await start(b);
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: "slots_full" });
  });

  it("a slot taken between start and the WhatsApp message: slots_full on the screen and on WhatsApp", async () => {
    const b = await boot({ onboarding: { maxActive: 1 } });
    const s = (await start(b)).json();
    await signUp(b, "558177776666");
    await b.whatsapp!.inbound(EVAL_WA, `NOLIE ${s.code}`);
    expect(b.whatsapp!.texts.at(-1)?.text).toBe("As vagas de teste acabaram. Fale com a equipe.");
    expect(await pending(b, s.pending_id)).toEqual({ status: "slots_full" });
  });

  it("limits starts per client IP: a spoofed X-Forwarded-For beyond the trusted proxy hop changes nothing", async () => {
    const b = await boot({ onboarding: { perIpPerHour: 2 } });
    // The host's proxy (one hop) appends the real client address; whatever the client wrote before it is ignored.
    const xff = (spoof: string) => `${spoof}, 198.51.100.1`;
    expect((await start(b, FORM, xff("6.6.6.1"))).statusCode).toBe(200);
    expect((await start(b, FORM, xff("6.6.6.2"))).statusCode).toBe(200);
    const third = await start(b, FORM, xff("6.6.6.3"));
    expect(third.statusCode).toBe(429);
    expect(third.json()).toEqual({ error: "too_many_signups" });
    expect((await start(b, FORM, xff("6.6.6.4").replace("198.51.100.1", "198.51.100.2"))).statusCode).toBe(200);
    b.adv(3601);
    expect((await start(b, FORM, xff("6.6.6.5"))).statusCode).toBe(200);
  });

  it("unconfirmed starts do not use up the hour's signups; the cap on starts is separate and larger", async () => {
    const b = await boot({ onboarding: { startsPerHour: 32 } });
    for (let i = 0; i < 30; i++) expect((await start(b, FORM, `198.51.100.${i + 10}`)).statusCode).toBe(200);
    // 30 = SIGNUPS_PER_HOUR, yet a confirmation still goes through.
    await signUp(b, EVAL_WA, FORM, "198.51.100.200");
    expect((await start(b, FORM, "198.51.100.201")).statusCode).toBe(200);
    expect((await start(b, FORM, "198.51.100.202")).statusCode).toBe(429);
  });

  it("the hour's confirmed signups are capped: later starts get 429 and a late confirmation waits", async () => {
    const b = await boot({ onboarding: { perHour: 1 } });
    const early = (await start(b, FORM, "198.51.100.1")).json();
    await signUp(b, "558177776666", FORM, "198.51.100.2");
    expect((await start(b, FORM, "198.51.100.3")).statusCode).toBe(429);
    await b.whatsapp!.inbound(EVAL_WA, `NOLIE ${early.code}`);
    expect(b.whatsapp!.texts.at(-1)).toEqual({ to: `+${EVAL_WA}`, text: TOO_MANY_REPLY });
    expect(await pending(b, early.pending_id)).toEqual({ status: "waiting" });
  });

  it("refuses an invalid form", async () => {
    const b = await boot({ onboarding: true });
    for (const body of [
      { ...FORM, name: "" },
      { ...FORM, name: "x".repeat(81) },
      { ...FORM, wait_s: 45 },
      { ...FORM, address: "ab" },
      { ...FORM, city: "R" },
      { ...FORM, callee: { name: "Contato", phone: "12" } },
      { ...FORM, callee: undefined },
    ]) {
      const res = await start(b, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json()).toEqual({ error: "invalid_body" });
    }
  });

  it("leave erases both sides of the evaluator's Seu José and the code stops working", async () => {
    const b = await boot({ onboarding: true });
    const a = await signUp(b);
    const other = await signUp(b, "558177776666");
    const store = b.voice.store;
    const agentStore = await createAgentStore(mongoose.connection.db!);
    const now = b.now().toISOString();
    for (const id of [a.person_id, other.person_id]) {
      await store.insertUtterance({ id: newId("utt"), elder_id: id, source: "text", trigger: "manual", recorded_at: now, transcript: "oi", corrects_utterance_id: null, created_at: now, analysis_status: "done" });
      await store.insertEvent({ id: newId("ev"), utterance_id: "u", elder_id: id, type: "pain", raw_quote: "dor", confidence: 1, urgent: false, details: {}, status: "open", occurred_at: now });
      await store.insertTodo({ id: newId("todo"), elder_id: id, text: "comprar", kind: "agent", source_event_id: null, created_at: now });
      await store.insertConversation({ id: newId("conv"), elder_id: id, caregiver_id: "x", title: "t", created_at: now, updated_at: now, messages: [] });
      await store.insertAppointment({ id: newId("apt"), elder_id: id, title: "Consulta", starts_at: "2026-12-01T10:00:00-03:00", source_event_id: null, created_at: now });
      await agentStore.saveConsultation({ personId: id, caregiverId: "x", transcript: "o médico disse", at: b.now() });
      await agentStore.createProposal({ personId: id, caregiverId: a.caregiver_id, kind: "create_task", payload: {}, label: "x", createdAt: b.now(), expiresAt: new Date(b.now().getTime() + 60_000) });
    }
    // The pharmacy search cached the geocoding of both homes (same address text, other city for the second).
    await store.putGeo(`${FORM.address}|${FORM.city}`.toLowerCase(), -8.1, -34.9, now);
    await store.updateElder(other.person_id, { city: "Olinda" });
    await store.putGeo(`${FORM.address}|Olinda`.toLowerCase(), -8.0, -34.8, now);
    const counts = async (id: string) => Promise.all([
      store.count("elders", { _id: id }), store.count("utterances", { elder_id: id }), store.count("events", { elder_id: id }),
      store.count("todo_items", { elder_id: id }), store.count("conversations", { elder_id: id }), store.count("appointments", { elder_id: id }),
      store.count("medications", { elder_id: id }),
      mongoose.connection.db!.collection("agent_consultations").countDocuments({ person_id: id }),
      mongoose.connection.db!.collection("agent_proposals").countDocuments({ person_id: id }),
    ]);
    // The test's own rows, next to the week every new Seu José already has (seed-history.ts).
    const filled = [1, 1 + SEEDED.recados, 1 + SEEDED.recados, 1 + SEEDED.tasks, 1, 1 + SEEDED.appointments, 2, 1, 1];
    expect(await counts(a.person_id)).toEqual(filled);

    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/leave" })).statusCode).toBe(401);
    const res = await b.app.inject({ method: "POST", url: "/api/onboarding/leave", headers: bearer(a.access_code) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });

    // Voice and agent side: nothing of this elder is left (the elder doc held the evaluator's phone in the doctors).
    expect(await counts(a.person_id)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(await store.getElder(a.person_id)).toBeUndefined();
    expect(await store.getGeo(`${FORM.address}|${FORM.city}`.toLowerCase())).toBeNull();
    expect(await store.getGeo(`${FORM.address}|Olinda`.toLowerCase())).not.toBeNull();
    // Incident side: retired (inactive, no memberships, the evaluator's fields erased).
    const person = await b.repository.getPerson(a.person_id);
    expect(person?.demo?.active).toBe(false);
    expect(person?.address).toBeUndefined();
    expect(await b.repository.listMemberships(a.person_id)).toEqual([]);
    expect((await b.repository.getCaregiver(a.caregiver_id))?.phone).toBe("");
    // The other evaluator is untouched.
    expect(await counts(other.person_id)).toEqual(filled);
    expect(await b.repository.listActiveDemoPersonIds()).toEqual([other.person_id]);

    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/session", headers: bearer(a.access_code) })).statusCode).toBe(401);
    // A retry (say, after a crash) is fine.
    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/leave", headers: bearer(a.access_code) })).statusCode).toBe(200);
    // The phone is free again: the same WhatsApp can sign up anew.
    const again = await signUp(b);
    expect(again.person_id).not.toBe(a.person_id);
  });
});

suite("onboarding: leave while the phone keeps listening", () => {
  it("the code stops working before the erase: an ingest in between is refused and nothing is left behind", async () => {
    const b = await boot({ onboarding: true });
    const a = await signUp(b);
    const store = b.voice.store;
    const say = () => b.app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", headers: bearer(a.access_code), payload: { elder_id: a.person_id, text: "o remédio da pressão tá acabando" } });
    expect((await say()).statusCode).toBe(200);
    expect(await store.count("utterances", { elder_id: a.person_id })).toBe(1 + SEEDED.recados);
    // The phone posts a phrase right after the voice data was erased (Sair on the computer, the phone in continuous listening).
    const erase = b.voice.retireElder.bind(b.voice);
    const during: number[] = [];
    b.voice.retireElder = async (personId, caregiverIds) => {
      await erase(personId, caregiverIds);
      during.push((await say()).statusCode);
    };
    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/leave", headers: bearer(a.access_code) })).statusCode).toBe(200);
    expect(during).toEqual([401]);
    for (const k of ["utterances", "events", "actions", "todo_items", "elders"] as const) expect(await store.count(k, k === "elders" ? { _id: a.person_id } : { elder_id: a.person_id })).toBe(0);
  });

  it("the fall clips on disk are erased too (the other evaluator's stay)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nolie-leave-clips-"));
    try {
      const b = await boot({ onboarding: true, clipsDir: dir });
      const a = await signUp(b);
      const other = await signUp(b, "558177776666");
      const clip = (deviceId: string) => ({ type: "audio_start" as const, device_id: deviceId, clip_id: "clp_fall", sample_rate: 16000, bits: 16 as const, channels: 1 as const, pre_ms: 0, post_ms: 30000 });
      b.app.clips.save(clip(a.device_id), Buffer.alloc(3200, 1));
      b.app.clips.save(clip(other.device_id), Buffer.alloc(3200, 2));
      expect(existsSync(join(dir, a.device_id))).toBe(true);
      expect((await b.app.inject({ method: "POST", url: "/api/onboarding/leave", headers: bearer(a.access_code) })).statusCode).toBe(200);
      expect(existsSync(join(dir, a.device_id))).toBe(false);
      expect(b.app.clips.get("clp_fall", a.device_id)).toBeUndefined();
      expect(b.app.clips.get("clp_fall", other.device_id)?.pcm[0]).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

suite("onboarding: mode 0 is today's behaviour", () => {
  it("has no signup routes, config says not required, and NOLIE <code> is an ordinary message", async () => {
    const b = await boot({ whatsapp: true });
    expect((await b.app.inject({ method: "GET", url: "/api/onboarding/config" })).json()).toEqual({ required: false, slots_left: null, whatsapp_number: null });
    expect((await start(b)).statusCode).toBe(404);
    expect((await b.app.inject({ method: "GET", url: "/api/onboarding/pending/x" })).statusCode).toBe(404);
    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/enter/x" })).statusCode).toBe(404);
    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/session" })).statusCode).toBe(404);
    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/leave" })).statusCode).toBe(404);
    await b.whatsapp!.inbound(EVAL_WA, "NOLIE 123456");
    expect(b.whatsapp!.texts).toHaveLength(1);
    expect(b.whatsapp!.texts[0]!.text).toMatch(/^Não reconheço este número/);
  });
});
