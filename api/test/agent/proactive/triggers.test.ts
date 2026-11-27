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
  it("repeats only when the facts change: the key follows the newest counted event of the label", async () => {
    const find = async (events: typeof painEvents, now: Date) => (await detect(fakeData({ events: async () => events }), now)).find((x) => x.kind === "recurring")!;
    const a = await find(painEvents, NOW);
    expect(a.key).toBe("dor (barriga):e3");
    expect((await find(painEvents, at("2026-11-26T16:00:00Z"))).key).toBe(a.key); // same events, days later (even across a 7-day bucket): same key
    expect((await find(painEvents, at("2026-12-02T16:00:00Z"))).key).toBe(a.key);
    const more = [...painEvents, ev("e5", "pain", "Dor de novo", "2026-11-23T10:00:00Z", { details: { body_part: "barriga" } })];
    expect((await find(more, at("2026-11-23T16:00:00Z"))).key).toBe("dor (barriga):e5"); // a new event: a new key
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
