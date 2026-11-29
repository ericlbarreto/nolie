import { describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { Notifier } from "../../src/notifications/notifier.js";
import { runDueActions } from "../../src/voice/engine.js";
import { SIGNUP_HINT } from "../../src/agent/channels/whatsapp/router.js";
import { DEMO_PERSON_ID } from "../../src/db/seed.js";
import { suite } from "../voice/harness.js";
import { boot, useApiMongo } from "../voice/boot.js";

/**
 * Evaluator mode (ONBOARDING_REQUIRED=1) serves every evaluator's Seu José at once, and WhatsApp goes only to each
 * one's verified owner (the number that confirmed the signup). The signup's "outra pessoa" gets only the call, even
 * when that number is another evaluator's verified WhatsApp.
 */
useApiMongo();

const A_WA = "558188887777"; // WhatsApp delivers it without the ninth digit
const A_PHONE = "+5581988887777";
const B_WA = "5581977776666";
const B_PHONE = "+5581977776666";
const FORM = { callee: null, wait_s: 60, address: "Rua do Teste, 10", city: "Recife" };

type Booted = Awaited<ReturnType<typeof boot>>;
interface Session { person_id: string; caregiver_id: string; device_id: string; access_code: string }

async function signUp(b: Booted, wa: string, form: object, ip: string): Promise<Session> {
  const s = (await b.app.inject({ method: "POST", url: "/api/onboarding/start", payload: { ...FORM, ...form }, headers: { "x-forwarded-for": ip } })).json();
  await b.whatsapp!.inbound(wa, `NOLIE ${s.code}`);
  const done = (await b.app.inject({ method: "GET", url: `/api/onboarding/pending/${s.pending_id}` })).json();
  expect(done.status).toBe("done");
  return done as Session;
}

const bearer = (s: Session) => ({ authorization: `Bearer ${s.access_code}` });

/** A signs up with B's number as the "outra pessoa"; B signs up later with that same number as its owner. */
async function world(env: Record<string, string> = {}) {
  const b = await boot({ onboarding: true, env });
  const A = await signUp(b, A_WA, { name: "Ana Avaliadora", callee: { name: "Bruno Contato", phone: B_PHONE } }, "203.0.113.7");
  const B = await signUp(b, B_WA, { name: "Bruno Avaliador" }, "203.0.113.8");
  b.whatsapp!.texts.length = 0;
  return { b, A, B };
}

const conversations = async (b: Booted, s: Session) =>
  (await b.app.inject({ method: "GET", url: `/api/persons/${s.person_id}/agent/conversations`, headers: bearer(s) })).json().items as unknown[];

const confirmFall = async (b: Booted, deviceId: string) => {
  for (const event of [
    { type: "fall_detected", device_id: deviceId, id: "f-1", impact_g: 8.9 },
    { type: "fall_checked", device_id: deviceId, id: "f-2", incident_ref: "f-1", mad_g: 0.01, gyro_median_dps: 3, calm: true },
    { type: "fall_confirmed", device_id: deviceId, id: "f-3", incident_ref: "f-1", impact_g: 8.9 },
  ] as const) await b.app.incidents.handleDeviceEvent(event);
};

suite("evaluator mode: every Seu José is served, and WhatsApp reaches only verified owners", () => {
  it("B's WhatsApp never lands in A's Seu José, even though B's number is A's \"outra pessoa\"", async () => {
    const b = await boot({ onboarding: true });
    const A = await signUp(b, A_WA, { name: "Ana Avaliadora", callee: { name: "Bruno Contato", phone: B_PHONE } }, "203.0.113.7");
    b.whatsapp!.texts.length = 0;

    // Before B has a signup, B's number is only A's "outra pessoa": unknown here, it hears how to sign up.
    await b.whatsapp!.inbound(B_WA, "oi, como está o Seu José?");
    expect(b.whatsapp!.texts).toEqual([{ to: B_PHONE, text: SIGNUP_HINT }]);
    expect(await conversations(b, A)).toEqual([]);

    // B signs up with that number: now it is B's own Seu José that answers.
    const B = await signUp(b, B_WA, { name: "Bruno Avaliador" }, "203.0.113.8");
    b.whatsapp!.texts.length = 0;
    await b.whatsapp!.inbound(B_WA, "quais remédios ele toma?");
    expect(b.whatsapp!.texts.map((t) => t.to)).toEqual([B_PHONE]);
    expect(await conversations(b, B)).toHaveLength(1);
    expect(await conversations(b, A)).toEqual([]);

    // A's own message lands in A's Seu José.
    await b.whatsapp!.inbound(A_WA, "quais remédios ele toma?");
    expect(await conversations(b, A)).toHaveLength(1);
    expect(await conversations(b, B)).toHaveLength(1);
  });

  it("the active-listening messages of A's Seu José reach A's owner only, never the \"outra pessoa\"", async () => {
    const { b, A } = await world();
    const r = await b.app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", headers: bearer(A), payload: { elder_id: A.person_id, text: "A Losartana tá acabando." } });
    expect(r.statusCode).toBe(200);
    b.adv(11);
    await runDueActions(b.voice.deps);
    expect(b.sent.map((s) => s.to)).toEqual(["Ana Avaliadora"]);
    // The directory gives WhatsApp consent to the owner only.
    const people = await b.voice.store.contactsOf(A.person_id);
    expect(people.map((p) => p.name)).toEqual(["Ana Avaliadora"]);
  });

  it("an .ics link inside a WhatsApp message is signed for the demo's 14 days; the Painel's for 30 minutes", async () => {
    const { b, A } = await world({ PUBLIC_BASE_URL: "https://api.nolie.test" });
    await b.app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", headers: bearer(A), payload: { elder_id: A.person_id, text: "Minha consulta ficou pra quinta às três." } });
    b.adv(11);
    await runDueActions(b.voice.deps);
    const message = b.sent.find((s) => s.text.includes(".ics"));
    expect(message, JSON.stringify(b.sent)).toBeDefined();
    const link = /https:\/\/api\.nolie\.test(\S+\.ics\?\S+)/.exec(message!.text)![1]!;
    const exp = Number(new URL(link, "https://x").searchParams.get("exp"));
    expect(exp - Math.floor(b.now().getTime() / 1000)).toBe(14 * 86_400);
    // A family member opens it ten days later, without the access code.
    b.adv(10 * 86_400);
    const ics = await b.app.inject({ method: "GET", url: link });
    expect(ics.statusCode).toBe(200);
    expect(ics.headers["content-type"]).toContain("text/calendar");
  });

  it("a fall: the WhatsApp goes to the verified owner, the call to the \"outra pessoa\"; anyone else on WhatsApp is skipped", async () => {
    const { b, A } = await world();
    // Another member with the WhatsApp switch on, put in the alert order: no verified number, so no WhatsApp.
    const added = await b.app.inject({ method: "POST", url: `/api/persons/${A.person_id}/family`, headers: bearer(A), payload: { name: "Carla", phone: "+5581966665555", label: "filha", receive_whatsapp: true, receive_call: false } });
    expect(added.statusCode).toBe(200);
    const carla = added.json().member.caregiver_id as string;
    const policy = (await b.repository.getPolicy(A.person_id))!;
    await b.repository.upsertPolicy({ ...policy, steps: [...policy.steps, { order: 3, caregiver_id: carla, channel: "whatsapp_message", wait_s: 60 }] });

    await confirmFall(b, A.device_id);
    await b.app.conductor.tick();
    b.adv(61);
    await b.app.conductor.tick();
    b.adv(61);
    await b.app.conductor.tick();
    const [incident] = await b.repository.listIncidentsByPerson(A.person_id);
    expect(incident!.escalation!.steps.map((s) => [s.channel, s.status, s.detail])).toEqual([
      ["whatsapp_message", "sent", "WhatsApp para Ana Avaliadora (simulado)"],
      ["phone_call", "sent", "Ligando para Bruno Contato (simulado)"],
      ["whatsapp_message", "skipped", "Sem consentimento de Carla para este canal"],
    ]);
  });

  it("the owner's phone is locked; no member takes another signup's owner phone", async () => {
    const { b, A, B } = await world();
    const profile = (s: Session, phone: string) => b.app.inject({ method: "PUT", url: `/api/persons/${s.person_id}/caregivers/${s.caregiver_id}/profile`, headers: bearer(s), payload: { phone } });
    const family = (s: Session, method: "POST" | "PUT", payload: object, caregiverId = "") =>
      b.app.inject({ method, url: `/api/persons/${s.person_id}/family${caregiverId ? `/${caregiverId}` : ""}`, headers: bearer(s), payload });

    const locked = await profile(A, "+5581911112222");
    expect([locked.statusCode, locked.json()]).toEqual([409, { error: "owner_phone_locked" }]);
    const viaFamily = await family(A, "PUT", { phone: "+5581911112222" }, A.caregiver_id);
    expect([viaFamily.statusCode, viaFamily.json()]).toEqual([409, { error: "owner_phone_locked" }]);
    // The same number in another spelling, and the name, still change.
    expect((await profile(A, "+55 81 98888-7777")).statusCode).toBe(200);
    expect((await b.app.inject({ method: "PUT", url: `/api/persons/${A.person_id}/caregivers/${A.caregiver_id}/profile`, headers: bearer(A), payload: { name: "Ana" } })).statusCode).toBe(200);

    // B's verified number cannot be given to a new member of A's family, nor to an existing one.
    const added = await family(A, "POST", { name: "Bruno", phone: B_PHONE, label: "amigo", receive_whatsapp: false, receive_call: true });
    expect([added.statusCode, added.json()]).toEqual([409, { error: "phone_in_use" }]);
    const carla = (await family(A, "POST", { name: "Carla", phone: "+5581966665555", label: "filha", receive_whatsapp: false, receive_call: true })).json().member.caregiver_id as string;
    const moved = await family(A, "PUT", { phone: B_PHONE }, carla);
    expect([moved.statusCode, moved.json()]).toEqual([409, { error: "phone_in_use" }]);
    // The owner of B still has its own number.
    expect((await profile(B, B_PHONE)).statusCode).toBe(200);
    // Once B leaves (and A's "outra pessoa", who has that number too, is removed), the number is free again.
    expect((await b.app.inject({ method: "POST", url: "/api/onboarding/leave", headers: bearer(B) })).statusCode).toBe(200);
    const members = (await b.app.inject({ method: "GET", url: `/api/persons/${A.person_id}/family`, headers: bearer(A) })).json().members as Array<{ caregiver_id: string; name: string }>;
    const callee = members.find((m) => m.name === "Bruno Contato")!.caregiver_id;
    expect((await b.app.inject({ method: "DELETE", url: `/api/persons/${A.person_id}/family/${callee}`, headers: bearer(A) })).statusCode).toBe(200);
    expect((await family(A, "PUT", { phone: B_PHONE }, carla)).statusCode).toBe(200);
  });

  it("the lab is off and the voice module knows it serves evaluators (no server Google calendar)", async () => {
    const { b } = await world();
    expect((await b.app.inject({ method: "GET", url: "/voice-lab/watch" })).statusCode).toBe(404);
    expect(b.voice.deps.evaluatorMode).toBe(true);
  });

  it('mode "0" is unchanged: the fixed Seu José is served and the lab is up', async () => {
    const b = await boot({ whatsapp: true });
    expect((await b.app.inject({ method: "GET", url: "/voice-lab/watch" })).statusCode).toBe(200);
    expect(b.voice.deps.evaluatorMode).toBeUndefined();
    const people = await b.voice.store.contactsOf(DEMO_PERSON_ID);
    expect(people.length).toBeGreaterThan(1);
  });
});

describe("the internal notification routes", () => {
  const settings = { secret: "test-access-secret-0123456789abcdef", whatsappNumber: "+5511912345678", maxActive: 20, signupsPerHour: 30, signupsPerIpPerHour: 5, startsPerHour: 300 };
  const app = (onboarding: boolean) => {
    const repo = new InMemoryRepository();
    const whatsapp = { async sendTemplate() { return { ok: true as const, id: "t" }; } };
    return buildApp({ repository: repo, internalToken: "internal-token-123", notifier: new Notifier({ repo, whatsapp, templates: { symptom: "s", weekly: "w" } }), ...(onboarding ? { onboarding: settings } : {}) });
  };
  const post = (a: Awaited<ReturnType<typeof app>>) => a.inject({ method: "POST", url: "/api/internal/notifications/symptom", headers: { authorization: "Bearer internal-token-123" }, payload: {} });

  it("do not exist in evaluator mode: one shared token would message every WhatsApp member of any Seu José", async () => {
    const a = await app(true);
    expect((await post(a)).statusCode).toBe(404);
    await a.close();
  });

  it('exist in mode "0"', async () => {
    const a = await app(false);
    expect((await post(a)).statusCode).not.toBe(404);
    await a.close();
  });
});
