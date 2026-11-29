import { beforeEach, describe, expect, it } from "vitest";
import type { WhatsAppGateway } from "../../src/agent/channels/whatsapp/gateway.js";
import { phoneKey } from "../../src/agent/channels/whatsapp/phone.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import {
  CALLS_PER_ELDER_PER_DAY, createOutboundGate, DailyCaps, ownersOnlyGateway, ownersOnlyNotifier, WHATSAPP_PER_ELDER_PER_DAY,
} from "../../src/onboarding/outbound.js";
import type { Notifier } from "../../src/voice/providers.js";

/**
 * Evaluator mode: WhatsApp only to the verified owner of an active demo person, and a daily budget per Seu José
 * (200 WhatsApp messages, 20 calls) counted per São Paulo day.
 */
const A_OWNER = "+5581988887777";
const B_OWNER = "+5581977776666";

let repo: InMemoryRepository;
let now: Date;
const clock = () => now;

async function demoPerson(personId: string, owner: string, active = true) {
  const at = new Date("2026-11-20T12:00:00Z");
  await repo.upsertPerson({ person_id: personId, display_name: "Seu José", demo: { access_hashes: [`h_${personId}`], owner_phone_key: phoneKey(owner), created_at: at, last_used_at: at, active } });
}

beforeEach(async () => {
  repo = new InMemoryRepository();
  now = new Date("2026-11-20T15:00:00Z"); // 12:00 in São Paulo
  await demoPerson("person_a", A_OWNER);
  await demoPerson("person_b", B_OWNER);
});

describe("daily budget", () => {
  it("defaults to 200 WhatsApp messages and 20 calls per Seu José", () => {
    expect(WHATSAPP_PER_ELDER_PER_DAY).toBe(200);
    expect(CALLS_PER_ELDER_PER_DAY).toBe(20);
    const gate = createOutboundGate({ repo, now: clock });
    for (let i = 0; i < 200; i++) expect(gate.take("person_a", "whatsapp")).toBe(true);
    expect(gate.take("person_a", "whatsapp")).toBe(false);
    for (let i = 0; i < 20; i++) expect(gate.take("person_a", "call")).toBe(true);
    expect(gate.take("person_a", "call")).toBe(false);
    // Another Seu José has its own budget.
    expect(gate.take("person_b", "whatsapp")).toBe(true);
    expect(gate.take("person_b", "call")).toBe(true);
  });

  it("starts again at midnight in São Paulo (03:00 UTC), not at midnight UTC", () => {
    const caps = new DailyCaps({ whatsapp: 1, call: 1 }, clock);
    now = new Date("2026-11-21T02:59:00Z"); // still the 20th in São Paulo
    expect(caps.take("person_a", "call")).toBe(true);
    now = new Date("2026-11-21T02:59:59Z");
    expect(caps.take("person_a", "call")).toBe(false);
    now = new Date("2026-11-21T03:00:00Z"); // the 21st in São Paulo
    expect(caps.take("person_a", "call")).toBe(true);
  });

  it("logs a refusal with the Seu José, never a phone number", () => {
    const logs: string[] = [];
    const gate = createOutboundGate({ repo, now: clock, limits: { call: 0 }, log: (m) => logs.push(m) });
    expect(gate.take("person_a", "call")).toBe(false);
    expect(logs).toEqual(["outbound: daily call limit (0) reached for person_a, skipped"]);
  });
});

describe("verified owners", () => {
  it("the owner of an active demo person in any spelling; nobody else; nothing for an inactive one", async () => {
    const gate = createOutboundGate({ repo, now: clock });
    expect(await gate.isOwner("person_a", A_OWNER)).toBe(true);
    expect(await gate.isOwner("person_a", "+55 81 8888-7777")).toBe(true); // without the ninth digit
    expect(await gate.isOwner("person_a", B_OWNER)).toBe(false);
    expect(await gate.isOwner("person-001", A_OWNER)).toBe(false); // not a demo person
    expect(await gate.ownerOf(B_OWNER)).toBe("person_b");
    expect(await gate.ownerOf("+5511900000000")).toBeUndefined();
    await demoPerson("person_a", A_OWNER, false);
    expect(await gate.isOwner("person_a", A_OWNER)).toBe(false);
    expect(await gate.ownerOf(A_OWNER)).toBeUndefined();
    expect(await gate.whatsapp("person_a", A_OWNER)).toBe("not_owner");
  });
});

function recording() {
  const out: string[] = [];
  const gateway: WhatsAppGateway = {
    async sendText(to) { out.push(`text:${to}`); return { ok: true, id: "w" }; },
    async sendTemplate(to, template) { out.push(`template:${template}:${to}`); return { ok: true, id: "t" }; },
    async downloadMedia() { return { ok: true, data: Buffer.from("x"), mime: "audio/ogg" }; },
    sent: () => out.length,
  };
  return { gateway, out };
}

describe("the agent's gateway in evaluator mode", () => {
  it("sends only to a verified owner, and counts it against that owner's Seu José", async () => {
    const gate = createOutboundGate({ repo, now: clock, limits: { whatsapp: 2 } });
    const r = recording();
    const gw = ownersOnlyGateway(r.gateway, gate);
    expect(await gw.sendText("+5511900000000", "oi")).toEqual({ ok: false, error: "recipient_not_allowed" });
    expect(await gw.sendText(A_OWNER, "1")).toMatchObject({ ok: true });
    expect(await gw.sendTemplate(A_OWNER, "agente_novidade", "pt_BR", ["2"])).toMatchObject({ ok: true });
    expect(await gw.sendText(A_OWNER, "3")).toEqual({ ok: false, error: "daily_limit" });
    expect(await gw.sendText(B_OWNER, "B has its own budget")).toMatchObject({ ok: true });
    expect(r.out).toEqual([`text:${A_OWNER}`, `template:agente_novidade:${A_OWNER}`, `text:${B_OWNER}`]);
    expect((await gw.downloadMedia("m1")).ok).toBe(true);
  });
});

describe("the family messages in evaluator mode", () => {
  it("only to the verified owner of the elder the message is about", async () => {
    const sent: string[] = [];
    const inner: Notifier = { async send(to) { sent.push(to.phone); return { ok: true, id: "n" }; } };
    const notifier = ownersOnlyNotifier(inner, createOutboundGate({ repo, now: clock }));
    expect(await notifier.send({ name: "A", phone: A_OWNER }, "recado", { elderId: "person_a" })).toMatchObject({ ok: true });
    // B's number is a verified owner, but of another Seu José: nothing of A's reaches it.
    expect(await notifier.send({ name: "Outra pessoa", phone: B_OWNER }, "recado", { elderId: "person_a" })).toEqual({ ok: false, error: "recipient_not_allowed" });
    // Without saying which elder the message is about, nothing goes out.
    expect(await notifier.send({ name: "A", phone: A_OWNER }, "recado")).toEqual({ ok: false, error: "recipient_not_allowed" });
    expect(sent).toEqual([A_OWNER]);
  });

  it("over the day's budget the message is not sent", async () => {
    const inner: Notifier = { async send() { return { ok: true }; } };
    const notifier = ownersOnlyNotifier(inner, createOutboundGate({ repo, now: clock, limits: { whatsapp: 1 } }));
    expect((await notifier.send({ name: "A", phone: A_OWNER }, "1", { elderId: "person_a" })).ok).toBe(true);
    expect(await notifier.send({ name: "A", phone: A_OWNER }, "2", { elderId: "person_a" })).toEqual({ ok: false, error: "daily_limit" });
  });
});
