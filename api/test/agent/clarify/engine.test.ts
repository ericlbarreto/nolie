import { describe, expect, it } from "vitest";
import type { WhatsAppGateway } from "../../../src/agent/channels/whatsapp/gateway.js";
import type { ClarifyPort, HeldMedication } from "../../../src/agent/clarify/port.js";
import { CLARIFY_TEMPLATE, runClarifications, type ClarifyDeps } from "../../../src/agent/clarify/engine.js";
import { askText } from "../../../src/agent/clarify/choice.js";
import type { ContactRow, PeopleDirectory } from "../../../src/voice/store.js";
import { createMemoryAgentStore } from "../memory-store.js";

const NOW = new Date("2026-11-27T15:00:00Z");
const MARIA = "+5589988161225";
const contact = (id: string, name: string, phone: string, over: Partial<ContactRow> = {}): ContactRow => ({ id, elder_id: "p1", name, phone, role: "filha", is_checker: true, checker_order: 1, ...over });
const held: HeldMedication = { eventId: "e1", personId: "p1", quote: "Faltou o\nremédio", options: [{ id: "m1", name: "Losartana", dose: "50 mg" }] };

function setup(o: { gateway?: boolean; gatewayFails?: boolean; threw?: boolean; contacts?: ContactRow[]; holds?: HeldMedication[] } = {}) {
  const store = createMemoryAgentStore();
  const calls: { kind: "text" | "template"; to: string; text?: string; template?: string; language?: string; params?: string[] }[] = [];
  const gateway: WhatsAppGateway = {
    async sendText(to, text) { calls.push({ kind: "text", to, text }); if (o.threw) throw new Error("net +5589988161225"); return o.gatewayFails ? { ok: false, error: "boom" } : { ok: true, id: "w1" }; },
    async sendTemplate(to, template, language, params) { calls.push({ kind: "template", to, template, language, params }); if (o.threw) throw new Error("net +5589988161225"); return o.gatewayFails ? { ok: false, error: "boom" } : { ok: true, id: "w2" }; },
    async downloadMedia() { return { ok: false, error: "none" }; },
    sent: () => calls.length,
  };
  const clarify: ClarifyPort = { held: async () => o.holds ?? [held], resolve: async () => "ok" };
  const directory = {
    caregivers: async () => o.contacts ?? [
      contact("cg_pedro", "Pedro", "+5589999990000", { consents_whatsapp: false }),
      contact("cg_maria", "Maria", MARIA, { checker_order: 2 }),
      contact("cg_ana", "Ana", "+5589999991111", { is_checker: false, checker_order: 3 }),
    ],
  } as unknown as PeopleDirectory;
  const logs: string[] = [];
  const deps: ClarifyDeps = { personIds: async () => ["p1"], directory, clarify, store, gateway: o.gateway === false ? undefined : gateway, now: () => NOW, log: (m) => logs.push(m) };
  return { deps, store, calls, logs };
}

describe("runClarifications", () => {
  it("asks only the first consenting checker, by template outside the window", async () => {
    const s = setup();
    await s.store.setPrefs("cg_maria", { whatsapp: true });
    await s.store.setPrefs("cg_pedro", { whatsapp: true });
    expect(await runClarifications(s.deps)).toEqual({ asked: 1 });
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]).toMatchObject({ kind: "template", to: MARIA, template: CLARIFY_TEMPLATE, language: "pt_BR" });
    expect(s.calls[0]!.params).toEqual([askText("Faltou o remédio", held.options)]);
    expect(CLARIFY_TEMPLATE).toBe("agente_pergunta");
    const open = await s.store.openClarificationFor("cg_maria", NOW);
    expect(open).toMatchObject({ eventId: "e1", personId: "p1", status: "open", awaitingName: false, quote: "Faltou o\nremédio" });
    expect(await s.store.openClarificationFor("cg_pedro", NOW)).toBeUndefined();
  });
  it("a list of people that fails asks nobody and throws nothing", async () => {
    const s = setup();
    await s.store.setPrefs("cg_maria", { whatsapp: true });
    s.deps.personIds = async () => { throw new Error("mongo down"); };
    expect(await runClarifications(s.deps)).toEqual({ asked: 0 });
    expect(s.calls).toEqual([]);
    expect(s.logs.some((l) => l.includes("could not be listed"))).toBe(true);
  });
  it("uses free text when the 24 h window is open", async () => {
    const s = setup();
    await s.store.setPrefs("cg_maria", { whatsapp: true });
    await s.store.touchWindow("cg_maria", new Date(NOW.getTime() - 3600_000));
    await runClarifications(s.deps);
    expect(s.calls).toEqual([{ kind: "text", to: MARIA, text: askText("Faltou o\nremédio", held.options) }]);
  });
  it("asks once: a second pass asks nobody", async () => {
    const s = setup();
    await s.store.setPrefs("cg_maria", { whatsapp: true });
    await runClarifications(s.deps);
    expect(await runClarifications(s.deps)).toEqual({ asked: 0 });
    expect(s.calls).toHaveLength(1);
  });
  it("does nothing without a gateway, or when the preference is off", async () => {
    const noGateway = setup({ gateway: false });
    await noGateway.store.setPrefs("cg_maria", { whatsapp: true });
    expect(await runClarifications(noGateway.deps)).toEqual({ asked: 0 });
    expect(await noGateway.store.openClarificationFor("cg_maria", NOW)).toBeUndefined();
    const off = setup();
    expect(await runClarifications(off.deps)).toEqual({ asked: 0 });
    expect(off.calls).toHaveLength(0);
  });
  it("keeps the claim and logs without the phone when sending fails or throws", async () => {
    for (const o of [{ gatewayFails: true }, { threw: true }]) {
      const s = setup(o);
      await s.store.setPrefs("cg_maria", { whatsapp: true });
      await expect(runClarifications(s.deps)).resolves.toEqual({ asked: 0 });
      expect(await s.store.openClarificationFor("cg_maria", NOW)).toBeUndefined(); // skipped, not left open
      expect(s.logs.length).toBeGreaterThan(0);
      expect(s.logs.join(" ")).not.toContain("5589988161225");
      expect(s.logs.join(" ")).not.toContain("Faltou");
      await runClarifications(s.deps);
      expect(s.calls).toHaveLength(1);
    }
  });
  it("asks nobody when there is no checker with consent", async () => {
    const s = setup({ contacts: [contact("cg_pedro", "Pedro", "+5589999990000", { consents_whatsapp: false })] });
    await s.store.setPrefs("cg_pedro", { whatsapp: true });
    expect(await runClarifications(s.deps)).toEqual({ asked: 0 });
  });
  it("asks one question at a time: the second held message waits until the first is answered", async () => {
    const second: HeldMedication = { ...held, eventId: "e2", quote: "Acabou o outro" };
    const s = setup({ holds: [held, second] });
    await s.store.setPrefs("cg_maria", { whatsapp: true });
    expect(await runClarifications(s.deps)).toEqual({ asked: 1 });
    expect(await runClarifications(s.deps)).toEqual({ asked: 0 });
    expect(s.calls).toHaveLength(1);
    await s.store.updateClarification("e1", "cg_maria", { status: "answered" });
    expect(await runClarifications(s.deps)).toEqual({ asked: 1 });
    expect(s.calls).toHaveLength(2);
    expect((await s.store.openClarificationFor("cg_maria", NOW))!.eventId).toBe("e2");
  });
  it("ignores a question older than 24 h, so the checker can be asked again", async () => {
    const s = setup();
    await s.store.setPrefs("cg_maria", { whatsapp: true });
    await s.store.claimClarification({ eventId: "old", personId: "p1", caregiverId: "cg_maria", options: [], quote: "antigo", askedAt: new Date(NOW.getTime() - 25 * 3600_000) });
    expect(await s.store.openClarificationFor("cg_maria", NOW)).toBeUndefined();
    expect(await runClarifications(s.deps)).toEqual({ asked: 1 });
    expect((await s.store.openClarificationFor("cg_maria", NOW))!.eventId).toBe("e1");
  });
  it("closes a question whose message was resolved elsewhere and asks the next one in the same pass", async () => {
    const s = setup();
    await s.store.setPrefs("cg_maria", { whatsapp: true });
    await s.store.claimClarification({ eventId: "gone", personId: "p1", caregiverId: "cg_maria", options: [], quote: "resolvido", askedAt: new Date(NOW.getTime() - 3600_000) });
    expect(await runClarifications(s.deps)).toEqual({ asked: 1 });
    expect((await s.store.openClarificationFor("cg_maria", NOW))!.eventId).toBe("e1");
    // Nothing held any more: the open one is closed too.
    const none = setup({ holds: [] });
    await none.store.setPrefs("cg_maria", { whatsapp: true });
    await none.store.claimClarification({ eventId: "gone", personId: "p1", caregiverId: "cg_maria", options: [], quote: "x", askedAt: new Date(NOW.getTime() - 3600_000) });
    await runClarifications(none.deps);
    expect(await none.store.openClarificationFor("cg_maria", NOW)).toBeUndefined();
  });
});
