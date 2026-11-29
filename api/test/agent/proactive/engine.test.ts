import { describe, expect, it } from "vitest";
import type { WhatsAppGateway } from "../../../src/agent/channels/whatsapp/gateway.js";
import { runProactive, TEMPLATE, type EngineDeps } from "../../../src/agent/proactive/engine.js";
import type { FeedPort } from "../../../src/agent/proactive/feed.js";
import type { ContactRow, PeopleDirectory } from "../../../src/voice/store.js";
import { createMemoryAgentStore } from "../memory-store.js";
import { ev, fakeData, NOW } from "../helpers.js";

const pains = [
  ev("e1", "pain", "Dor na barriga", "2026-11-21T14:00:00Z", { details: { body_part: "barriga" } }),
  ev("e2", "pain", "Dor na barriga de novo", "2026-11-22T13:00:00Z", { details: { body_part: "barriga" } }),
  ev("e3", "pain", "A dor na barriga voltou", "2026-11-22T20:00:00Z", { details: { body_part: "barriga" } }),
];
const medOut = ev("m1", "medication_out", "O remédio da pressão tá acabando", "2026-11-21T12:00:00Z");
const todo = { id: "t1", elder_id: "p1", text: "Comprar o remédio da pressão", kind: "buy", done: false, source_event_id: "m1", created_at: "2026-11-21T12:00:01Z", owner_kind: null };

const contact = (id: string, name: string, phone: string, over: Partial<ContactRow> = {}): ContactRow => ({ id, elder_id: "p1", name, phone, role: "filha", is_checker: true, checker_order: 1, ...over });
const MARIA = "+5589988161225";

function setup(o: { events?: typeof pains; todos?: unknown[]; policy?: Partial<EngineDeps["policy"]>; gatewayFails?: boolean } = {}) {
  const store = createMemoryAgentStore();
  const feed: FeedPort & { entries: { caregiverId: string; text: string }[] } = {
    entries: [],
    async append(_p, caregiverId, text) { this.entries.push({ caregiverId, text }); },
  };
  const calls: { kind: "text" | "template"; to: string; template?: string; params?: string[]; text?: string }[] = [];
  const gateway: WhatsAppGateway = {
    async sendText(to, text) { calls.push({ kind: "text", to, text }); return o.gatewayFails ? { ok: false, error: "boom" } : { ok: true, id: "w1" }; },
    async sendTemplate(to, template, _l, params) { calls.push({ kind: "template", to, template, params }); return o.gatewayFails ? { ok: false, error: "boom" } : { ok: true, id: "w2" }; },
    async downloadMedia() { return { ok: false, error: "none" }; },
    sent: () => calls.length,
  };
  const directory = {
    caregivers: async () => [contact("cg_maria", "Maria", MARIA), contact("cg_pedro", "Pedro", "+5589999990000", { consents_whatsapp: false })],
  } as unknown as PeopleDirectory;
  const logs: string[] = [];
  let now = NOW;
  const deps: EngineDeps = {
    personIds: async () => ["p1"],
    data: () => fakeData({ events: async () => o.events ?? pains, todos: async () => (o.todos ?? []) as never }),
    directory, store, feed, gateway,
    policy: { enabled: true, quietStartHour: 22, quietEndHour: 8, maxPerDay: 5, ...o.policy },
    now: () => now,
    log: (m) => logs.push(m),
  };
  return { deps, store, feed, calls, logs, setNow: (d: Date) => { now = d; } };
}

describe("runProactive", () => {
  it("delivers to the feed once per caregiver and never twice", async () => {
    const s = setup();
    const first = await runProactive(s.deps);
    expect(first.delivered).toBe(2);
    expect(s.feed.entries.map((e) => e.caregiverId).sort()).toEqual(["cg_maria", "cg_pedro"]);
    expect(s.feed.entries[0]!.text).toContain("Seu José falou de dor (barriga) 3 vezes");
    const second = await runProactive(s.deps);
    expect(second.delivered).toBe(0);
    expect(s.feed.entries).toHaveLength(2);
  });

  it("WhatsApp is opt-in, template outside the 24 h window, text inside it, never for a non-consenting caregiver", async () => {
    const off = setup();
    await runProactive(off.deps);
    expect(off.calls).toHaveLength(0);

    const tpl = setup();
    await tpl.store.setPrefs("cg_maria", { whatsapp: true });
    await tpl.store.setPrefs("cg_pedro", { whatsapp: true });
    await runProactive(tpl.deps);
    expect(tpl.calls).toHaveLength(1);
    expect(tpl.calls[0]).toMatchObject({ kind: "template", to: MARIA, template: TEMPLATE });
    expect(tpl.calls[0]!.params).toHaveLength(1);
    expect(tpl.calls[0]!.params![0]).toContain("dor (barriga)");

    const open = setup();
    await open.store.setPrefs("cg_maria", { whatsapp: true });
    await open.store.touchWindow("cg_maria", new Date(NOW.getTime() - 2 * 3600_000));
    await runProactive(open.deps);
    expect(open.calls).toHaveLength(1);
    expect(open.calls[0]).toMatchObject({ kind: "text", to: MARIA });

    const stale = setup();
    await stale.store.setPrefs("cg_maria", { whatsapp: true });
    await stale.store.touchWindow("cg_maria", new Date(NOW.getTime() - 25 * 3600_000));
    await runProactive(stale.deps);
    expect(stale.calls[0]).toMatchObject({ kind: "template" });
  });

  it("quiet hours defer without claiming; the nudge goes out in the morning", async () => {
    const s = setup();
    s.setNow(new Date("2026-11-24T02:30:00Z")); // 23:30 in São Paulo
    const night = await runProactive(s.deps);
    expect(night.delivered).toBe(0);
    expect(night.skipped).toBeGreaterThan(0);
    expect(s.store.nudges.size).toBe(0);
    expect(s.feed.entries).toHaveLength(0);
    s.setNow(new Date("2026-11-24T11:00:00Z")); // 08:00
    const morning = await runProactive(s.deps);
    expect(morning.delivered).toBe(2);
    expect(s.feed.entries).toHaveLength(2);
  });

  it("respects the daily cap and the other candidate waits for the next day", async () => {
    const s = setup({ todos: [todo], policy: { maxPerDay: 1 } });
    s.deps.data = () => fakeData({ events: async () => [...pains, medOut], todos: async () => [todo] as never });
    const day1 = await runProactive(s.deps);
    expect(day1.delivered).toBe(2); // one per caregiver
    expect(s.feed.entries.filter((e) => e.caregiverId === "cg_maria")).toHaveLength(1);
    s.setNow(new Date(NOW.getTime() + 24 * 3600_000));
    const day2 = await runProactive(s.deps);
    expect(day2.delivered).toBe(2);
    expect(s.feed.entries.filter((e) => e.caregiverId === "cg_maria")).toHaveLength(2);
  });

  it("does nothing and claims nothing when disabled", async () => {
    const s = setup({ policy: { enabled: false } });
    expect(await runProactive(s.deps)).toEqual({ delivered: 0, skipped: 0 });
    expect(s.store.nudges.size).toBe(0);
    expect(s.feed.entries).toHaveLength(0);
  });

  it("a gateway failure is recorded and logged without a phone number, and the feed delivery stays", async () => {
    const s = setup({ gatewayFails: true });
    await s.store.setPrefs("cg_maria", { whatsapp: true });
    const out = await runProactive(s.deps);
    expect(out.delivered).toBe(2);
    expect(s.feed.entries.some((e) => e.caregiverId === "cg_maria")).toBe(true);
    const rec = [...s.store.nudges.values()].find((n) => n.caregiver_id === "cg_maria")!;
    expect((rec.results as Record<string, string>).whatsapp).toBe("boom");
    expect(s.logs.some((l) => l.includes("whatsapp failed"))).toBe(true);
    expect(s.logs.join("\n")).not.toContain("5589988161225");
  });

  it("a caregiver who wants nothing gets nothing and no claim", async () => {
    const s = setup();
    await s.store.setPrefs("cg_maria", { feed: false, whatsapp: false });
    await s.store.setPrefs("cg_pedro", { feed: false, whatsapp: false });
    expect((await runProactive(s.deps)).delivered).toBe(0);
    expect(s.store.nudges.size).toBe(0);
  });

  it("one caregiver's failure does not stop the others", async () => {
    const s = setup();
    const real = s.feed.append.bind(s.feed);
    s.feed.append = async (p, cg, t, n) => { if (cg === "cg_maria") throw new Error("down"); return real(p, cg, t, n); };
    const out = await runProactive(s.deps);
    expect(out.delivered).toBe(1);
    expect(s.feed.entries.map((e) => e.caregiverId)).toEqual(["cg_pedro"]);
    expect(s.logs.some((l) => l.includes("cg_maria"))).toBe(true);
  });

  it("a failing person does not stop the next one and nothing throws", async () => {
    const s = setup();
    s.deps.personIds = async () => ["bad", "p1"];
    const good = s.deps.data;
    s.deps.data = (id) => (id === "bad" ? fakeData({ events: async () => { throw new Error("mongo down"); } }) : good(id));
    const out = await runProactive(s.deps);
    expect(out.delivered).toBe(2);
    expect(s.logs.some((l) => l.includes("person bad failed"))).toBe(true);
  });

  it("serves every Seu José the list gives (evaluator mode: the active demo persons); a list that fails sends nothing and throws nothing", async () => {
    const s = setup();
    s.deps.personIds = async () => { throw new Error("mongo down"); };
    expect(await runProactive(s.deps)).toEqual({ delivered: 0, skipped: 0 });
    expect(s.logs.some((l) => l.includes("could not be listed"))).toBe(true);
  });

  it("a gateway that throws still records the outcome and counts the feed delivery", async () => {
    const s = setup();
    await s.store.setPrefs("cg_maria", { whatsapp: true });
    s.deps.gateway = { ...s.deps.gateway!, sendTemplate: async () => { throw new TypeError("net"); } };
    const out = await runProactive(s.deps);
    expect(out.delivered).toBe(2);
    expect(s.feed.entries.some((e) => e.caregiverId === "cg_maria")).toBe(true);
    const rec = [...s.store.nudges.values()].find((n) => n.caregiver_id === "cg_maria")!;
    expect((rec.results as Record<string, string>).whatsapp).toBe("threw_TypeError");
    expect(s.logs.join("\n")).not.toContain("5589988161225");
  });

  it("a WhatsApp-only nudge whose send failed is not counted as delivered", async () => {
    const s = setup({ gatewayFails: true });
    await s.store.setPrefs("cg_maria", { feed: false, whatsapp: true });
    await s.store.setPrefs("cg_pedro", { feed: false, whatsapp: false });
    expect((await runProactive(s.deps)).delivered).toBe(0);
  });
});
