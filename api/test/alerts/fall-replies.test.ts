import type { DeviceEvent } from "@nolie/shared";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WhatsAppClient } from "../../src/alerts/escalation/providers/whatsapp-client.js";
import type { InboundMessage } from "../../src/agent/channels/whatsapp/inbound.js";
import { buildApp } from "../../src/app.js";
import { createFallReplyHandler, parseFallButton } from "../../src/alerts/escalation/fall-replies.js";
import { metaSignature } from "../../src/alerts/escalation/providers/signatures.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import type { Incident } from "../../src/db/types.js";

const PHONES = { maria: "+5511911110001", pedro: "+5511911110002", ana: "+5511911110003" };
const APP_SECRET = "meta-app-secret";
const t0 = new Date("2026-11-19T12:00:00.000Z").getTime();

let app: FastifyInstance;
let repo: InMemoryRepository;
let nowMs: number;
let incident: Incident;
let sent: { to: string; text: string }[];

// The escalation's own WhatsApp client (the one that sent the alert), not the agent gateway.
const client: WhatsAppClient = {
  async sendTemplate() { return { ok: false, error: "unused" }; },
  async sendText({ to, text }) { sent.push({ to, text }); return { ok: true, id: `wamid.out${sent.length}` }; },
};
const send = (to: string, text: string) => client.sendText!({ to, text });

const events = (id: string): DeviceEvent[] => [
  { type: "fall_detected", device_id: DEMO_DEVICE_ID, id: `${id}-1`, impact_g: 8.9 },
  { type: "fall_checked", device_id: DEMO_DEVICE_ID, id: `${id}-2`, incident_ref: `${id}-1`, mad_g: 0.01, gyro_median_dps: 3, calm: true },
  { type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: `${id}-3`, incident_ref: `${id}-1`, impact_g: 8.9 },
];

const current = async () => (await repo.getIncident(incident.id))!;
let seq = 0;
const tap = (from: string, action: string, incidentId = incident.id): InboundMessage => ({
  id: `wamid.in${++seq}`, from: from.replace(/\D/g, ""), at: new Date(nowMs).toISOString(), kind: "button", replyId: `fall:${incidentId}:${action}`, text: "x",
});

beforeEach(async () => {
  sent = [];
  repo = new InMemoryRepository();
  await seedDemoData(repo, PHONES);
  const policy = (await repo.getPolicy(DEMO_PERSON_ID))!;
  // WhatsApp to Maria, WhatsApp to Ana, then a call to Pedro.
  await repo.upsertPolicy({
    ...policy,
    steps: [
      { order: 1, caregiver_id: DEMO_CAREGIVERS.maria, channel: "whatsapp_message", wait_s: 120 },
      { order: 2, caregiver_id: DEMO_CAREGIVERS.ana, channel: "whatsapp_message", wait_s: 120 },
      { order: 3, caregiver_id: DEMO_CAREGIVERS.pedro, channel: "phone_call", wait_s: 120 },
    ],
  });
  nowMs = t0;
  app = await buildApp({
    repository: repo,
    clock: () => new Date(nowMs),
    // No agent gateway: the WhatsApp agent channel is off.
    whatsappClient: client,
    webhooks: { whatsapp: { appSecret: APP_SECRET, verifyToken: "verify-token-123" } },
  });
  for (const event of events("f1")) await app.incidents.handleDeviceEvent(event);
  await app.conductor.tick(); // Maria
  nowMs += 121_000;
  await app.conductor.tick(); // Ana
  incident = (await repo.listIncidentsByPerson(DEMO_PERSON_ID))[0]!;
});

afterEach(async () => {
  await app.close();
});

const handler = () => createFallReplyHandler({ repo, incidents: app.incidents, send });

describe("fall button ids", () => {
  it("reads ours and nothing else", () => {
    expect(parseFallButton("fall:inc-1:going")).toEqual({ incidentId: "inc-1", action: "going" });
    expect(parseFallButton("fall:inc-1:false_alarm")).toEqual({ incidentId: "inc-1", action: "false_alarm" });
    expect(parseFallButton("fall:inc-1:resolved")).toEqual({ incidentId: "inc-1", action: "resolved" });
    expect(parseFallButton("fall:inc-1:other")).toBeUndefined();
    expect(parseFallButton("sim")).toBeUndefined();
    expect(parseFallButton(undefined)).toBeUndefined();
  });
});

describe("answering a fall from WhatsApp", () => {
  it("starts with both WhatsApp steps sent", async () => {
    const steps = (await current()).escalation!.steps;
    expect(steps.map((s) => [s.caregiver_id, s.status])).toEqual([
      [DEMO_CAREGIVERS.maria, "sent"], [DEMO_CAREGIVERS.ana, "sent"], [DEMO_CAREGIVERS.pedro, "pending"],
    ]);
  });

  it("Estou indo acknowledges like the Painel, confirms to the sender and tells the others", async () => {
    // WhatsApp often delivers a Brazilian mobile without the ninth digit.
    const rest = await handler().handle([tap("551111110001", "going")]);
    expect(rest).toEqual([]);
    const after = await current();
    expect(after.status).toBe("acknowledged");
    expect(after.timeline.find((t) => t.kind === "acknowledged")).toMatchObject({ actor: "caregiver", caregiver_id: DEMO_CAREGIVERS.maria, data: { via: "whatsapp" } });
    expect(after.escalation!.steps.find((s) => s.order === 3)!.status).toBe("skipped");
    expect(sent).toEqual([
      { to: PHONES.maria, text: "Combinado, avisei a família que você está indo." },
      { to: PHONES.ana, text: "Maria está indo ver Seu José." },
    ]);
  });

  it("Alarme falso closes it as a false alarm", async () => {
    await handler().handle([tap(PHONES.ana, "false_alarm")]);
    const after = await current();
    expect(after).toMatchObject({ status: "resolved", resolution: "false_alarm", resolved_by: DEMO_CAREGIVERS.ana });
    expect(after.timeline.at(-2)).toMatchObject({ kind: "resolved", caregiver_id: DEMO_CAREGIVERS.ana, data: { resolution: "false_alarm", via: "whatsapp" } });
    expect(sent).toEqual([
      { to: PHONES.ana, text: "Marquei como alarme falso." },
      { to: PHONES.maria, text: "Ana marcou o alerta como alarme falso." },
    ]);
  });

  it("Já foi resolvido closes it as resolved (ok_confirmed, as the Painel sends)", async () => {
    await handler().handle([tap(PHONES.maria, "resolved")]);
    expect(await current()).toMatchObject({ status: "resolved", resolution: "ok_confirmed", resolved_by: DEMO_CAREGIVERS.maria });
    expect(sent).toEqual([
      { to: PHONES.maria, text: "Marquei como resolvido." },
      { to: PHONES.ana, text: "Maria marcou o alerta como resolvido." },
    ]);
  });

  it("uses a neutral name when the person is unknown", async () => {
    const noPerson = {
      getIncident: (id: string) => repo.getIncident(id),
      getCaregiver: (id: string) => repo.getCaregiver(id),
      listMemberships: (id: string) => repo.listMemberships(id),
      getPerson: async () => undefined,
    };
    await createFallReplyHandler({ repo: noPerson, incidents: app.incidents, send }).handle([tap(PHONES.maria, "going")]);
    expect(sent.at(-1)).toEqual({ to: PHONES.ana, text: "Maria está indo ver a pessoa." });
  });

  it("the Painel route records no WhatsApp origin", async () => {
    await app.incidents.caregiverAction(incident.id, { type: "ack", caregiver_id: DEMO_CAREGIVERS.maria });
    expect((await current()).timeline.find((t) => t.kind === "acknowledged")!.data).toBeUndefined();
  });

  it("never tells a caregiver whose WhatsApp step was not sent", async () => {
    const before = await current();
    before.escalation!.steps[1]!.status = "failed";
    await repo.replaceIncident(before);
    await handler().handle([tap(PHONES.maria, "going")]);
    expect(sent.map((s) => s.to)).toEqual([PHONES.maria]);
  });

  it("an already closed alert gets the closed reply, and nothing changes", async () => {
    await app.incidents.caregiverAction(incident.id, { type: "resolve", caregiver_id: DEMO_CAREGIVERS.ana, resolution: "ok_confirmed" });
    const version = (await current()).version;
    await handler().handle([tap(PHONES.maria, "going")]);
    expect((await current()).version).toBe(version);
    expect(sent).toEqual([{ to: PHONES.maria, text: "Esse alerta já foi encerrado por Ana." }]);
  });

  it("an alert closed without a caregiver gets the reply without a name", async () => {
    const before = await current();
    await repo.replaceIncident({ ...before, status: "cancelled", closed_at: new Date(nowMs) });
    await handler().handle([tap(PHONES.maria, "false_alarm")]);
    expect(sent).toEqual([{ to: PHONES.maria, text: "Esse alerta já foi encerrado." }]);
  });

  it("a second Estou indo says who is already going", async () => {
    await handler().handle([tap(PHONES.maria, "going")]);
    sent = [];
    await handler().handle([tap(PHONES.ana, "going")]);
    expect((await current()).status).toBe("acknowledged");
    expect(sent).toEqual([{ to: PHONES.ana, text: "Maria já avisou que está indo." }]);
  });

  it("an unknown phone or a non-member is ignored safely", async () => {
    await repo.upsertCaregiver({ caregiver_id: "cg_outra", name: "Outra", phone: "+5511911119999" });
    const version = (await current()).version;
    const rest = await handler().handle([tap("+5511900000000", "going"), tap("+5511911119999", "false_alarm"), tap(PHONES.maria, "going", "inc-desconhecido")]);
    expect(rest).toEqual([]);
    expect((await current()).version).toBe(version);
    expect(sent).toEqual([]);
  });

  it("a member without WhatsApp consent is ignored", async () => {
    const pedro = (await repo.listMemberships(DEMO_PERSON_ID)).find((m) => m.caregiver_id === DEMO_CAREGIVERS.pedro)!;
    expect(pedro.channels).not.toContain("whatsapp_message");
    await handler().handle([tap(PHONES.pedro, "going")]);
    expect((await current()).status).toBe("escalating");
    expect(sent).toEqual([]);
  });

  it("passes every other message on, and handles a redelivered tap once", async () => {
    const text: InboundMessage = { id: "wamid.t", from: "5511911110001", at: new Date().toISOString(), kind: "text", text: "Estou indo" };
    const other: InboundMessage = { id: "wamid.b", from: "5511911110001", at: new Date().toISOString(), kind: "button", replyId: "sim", text: "Sim" };
    const h = handler();
    const t = tap(PHONES.maria, "going");
    expect(await h.handle([text, t, other, t])).toEqual([text, other]);
    expect(sent).toHaveLength(2);
  });

  it("a gateway failure is logged, never thrown", async () => {
    const logs: string[] = [];
    const rest = await createFallReplyHandler({ repo, incidents: app.incidents, send: async () => { throw new Error("boom"); }, log: (m) => logs.push(m) }).handle([tap(PHONES.maria, "going")]);
    expect(rest).toEqual([]);
    expect((await current()).status).toBe("acknowledged");
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.join(" ")).not.toContain("11911110001");
  });
});

describe("evaluator mode: only the verified owner answers by WhatsApp", () => {
  /** Maria is the verified owner; every send takes one of the day's `budget` WhatsApp messages. */
  const gated = (budget = 9) => {
    const outbound = {
      isOwner: async (personId: string, phone: string) => personId === DEMO_PERSON_ID && phone.replace(/\D/g, "") === PHONES.maria.slice(1),
      take: () => budget-- > 0,
    };
    return createFallReplyHandler({ repo, incidents: app.incidents, send, outbound });
  };

  it("the owner's tap acknowledges and is confirmed; nobody else is told by WhatsApp", async () => {
    await gated().handle([tap(PHONES.maria, "going")]);
    expect((await current()).status).toBe("acknowledged");
    expect(sent).toEqual([{ to: PHONES.maria, text: "Combinado, avisei a família que você está indo." }]);
  });

  it("a tap from another member who received the alert is ignored and changes nothing", async () => {
    await gated().handle([tap(PHONES.ana, "false_alarm")]);
    expect((await current()).status).toBe("escalating");
    expect(sent).toEqual([]);
  });

  it("the owner's tap counts as use of the demo; another member's does not", async () => {
    const used: string[] = [];
    const markUsed = async (personId: string) => { used.push(personId); };
    const outbound = { isOwner: async (_p: string, phone: string) => phone.replace(/\D/g, "") === PHONES.maria.slice(1), take: () => true };
    const h = createFallReplyHandler({ repo, incidents: app.incidents, send, outbound, markUsed });
    await h.handle([tap(PHONES.ana, "going")]);
    expect(used).toEqual([]);
    await h.handle([tap(PHONES.maria, "going")]);
    expect(used).toEqual([DEMO_PERSON_ID]);
  });

  it("over the day's budget the answer still counts, but no WhatsApp goes out", async () => {
    await gated(0).handle([tap(PHONES.maria, "resolved")]);
    expect((await current()).status).toBe("resolved");
    expect(sent).toEqual([]);
  });
});

describe("through the signed WhatsApp webhook", () => {
  it("an interactive button reply acknowledges the incident", async () => {
    const raw = JSON.stringify({
      entry: [{ changes: [{ value: { messages: [{
        id: "wamid.hook", from: "5511911110001", timestamp: "1", type: "interactive",
        interactive: { type: "button_reply", button_reply: { id: `fall:${incident.id}:going`, title: "Estou indo" } },
      }] } }] }],
    });
    const res = await app.inject({
      method: "POST", url: "/api/webhooks/whatsapp", payload: raw,
      headers: { "content-type": "application/json", "x-hub-signature-256": metaSignature(APP_SECRET, raw) },
    });
    expect(res.statusCode).toBe(200);
    await vi.waitFor(async () => expect((await current()).status).toBe("acknowledged"));
    await vi.waitFor(() => expect(sent.map((s) => s.to)).toEqual([PHONES.maria, PHONES.ana]));
  });

  it("records when the phone last wrote, for the 24 h window of the next alert", async () => {
    const raw = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ id: "wamid.oi", from: "5511911110003", timestamp: "1763553600", type: "text", text: { body: "oi" } }] } }] }] });
    await app.inject({ method: "POST", url: "/api/webhooks/whatsapp", payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": metaSignature(APP_SECRET, raw) } });
    await vi.waitFor(async () => expect(await repo.lastWhatsAppInbound("551111110003")).toEqual(new Date(1763553600 * 1000)));
  });

  it("an unsigned body changes nothing", async () => {
    const raw = JSON.stringify({ entry: [] });
    const res = await app.inject({ method: "POST", url: "/api/webhooks/whatsapp", payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=00" } });
    expect(res.statusCode).toBe(403);
  });
});
