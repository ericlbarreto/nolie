import { describe, expect, it } from "vitest";
import { formatSeconds, laneStateAt, lanesOf, replaySpeed, splitHighlights, totalMs, variantOf, type SceneDetail, type SceneStep } from "./model";

const T0 = "2026-11-30T19:58:00.000Z";
const at = (ms: number) => new Date(Date.parse(T0) + ms).toISOString();
const step = (kind: string, start: number, end: number | null, status = "done", result: Record<string, unknown> | null = null): SceneStep => ({
  id: `act_${kind}`, kind, label: kind, status, created_at: at(start), started_at: at(start), finished_at: end === null ? null : at(end), result,
});
const base = (over: Partial<SceneDetail>): SceneDetail => ({
  id: "evt_1", type: "medication_out", status: "done", heard_at: T0, transcript: "Olha, Dipirona acabou.",
  understood: { medication: { name: "Dipirona", dose: null, alias: null, suggested: null }, exam: null, when: null, body_part: null, symptom: null },
  plan: { source: "agent", steps: [] }, ...over,
});

describe("variantOf", () => {
  it("picks the six layouts", () => {
    expect(variantOf(base({}))).toBe("remedio");
    expect(variantOf(base({ type: "appointment" }))).toBe("consulta");
    expect(variantOf(base({ type: "appointment", ask: { id: "a", kind: "hour", question: "Que horas?", status: "open" } }))).toBe("faltou-hora");
    expect(variantOf(base({ type: "appointment_to_schedule", interpretations: [{ id: "a", title: "x", sub: "", kind: "event", steps: [] }] }))).toBe("conferir");
    expect(variantOf(base({ type: "urgent", urgent: true }))).toBe("socorro");
    expect(variantOf(base({ type: "pain", ask: { id: "a", kind: "call_family", question: "Quer que eu chame alguém?", status: "open" } }))).toBe("dor");
  });
  it("an emergency wins over anything else", () => {
    expect(variantOf(base({ urgent: true, interpretations: [{ id: "a", title: "x", sub: "", kind: "event", steps: [] }] }))).toBe("socorro");
  });
  it("a chosen interpretation is no longer a doubt", () => {
    expect(variantOf(base({ type: "appointment", interpretations: [{ id: "a", title: "x", sub: "", kind: "event", steps: [] }], interpretation: "a" }))).toBe("consulta");
  });
});

describe("lanesOf", () => {
  it("splits the price step into prices and pharmacies and keeps the WhatsApp as the converge step", () => {
    const d = base({ plan: { source: "agent", steps: [step("price_quote", 1000, 8000, "done", { prices_ms: 7000, pharmacies_ms: 3000 }), step("todo", 1000, 1500), step("whatsapp", 8200, 10800)] } });
    const { lanes, converge } = lanesOf(d);
    expect(lanes.map((l) => l.label)).toEqual(["Preços na web", "Farmácias perto", "todo"]);
    expect(lanes[1]!.finished_at).toBe(at(4000));
    expect(converge?.kind).toBe("whatsapp");
  });
  it("numbers the three lanes of a missing hour", () => {
    const d = base({ type: "appointment", ask: { id: "a", kind: "hour", question: "Que horas é a consulta?", status: "answered", answer: "às duas da tarde", answered_at: at(5000) }, plan: { source: "agent", steps: [step("calendar", 5200, 6000), step("whatsapp", 6000, 9600)] } });
    const r = lanesOf(d);
    expect(r.sequential).toBe(true);
    expect(r.lanes.map((l) => l.label)).toEqual(["Conferir o dia", "Perguntar a hora pela pulseira", "Completar e avisar"]);
    expect(r.lanes[2]!.status).toBe("done");
  });
  it("an emergency shows the wristband, the calls and the falls of the week", () => {
    const d = base({ type: "urgent", urgent: true, incident: { id: "i", type: "sos", status: "escalating", opened_at: at(0), calls: [{ name: "Maria", channel: "whatsapp_message", status: "sent", at: at(2000) }] }, falls_7d: [{ at: at(-86400000), type: "fall" }] });
    expect(lanesOf(d).lanes.map((l) => l.body)).toEqual(["band", "calls", "history"]);
  });
});

describe("time", () => {
  const d = base({ plan: { source: "agent", steps: [step("todo", 1000, 3000), step("whatsapp", 3000, 10800)] } });
  it("total is from the heard phrase to the last step", () => expect(totalMs(d)).toBe(10800));
  it("is unknown while a step still runs", () => expect(totalMs(base({ plan: { source: "agent", steps: [step("todo", 0, null, "running")] } }))).toBeNull());
  it("a lane is queued, then working with progress, then done", () => {
    const s = step("todo", 1000, 3000);
    const o = Date.parse(T0);
    expect(laneStateAt(s, o, 500).state).toBe("queued");
    expect(laneStateAt(s, o, 2000)).toEqual({ state: "working", progress: 0.5 });
    expect(laneStateAt(s, o, 3500).state).toBe("done");
    expect(laneStateAt(s, o, Number.POSITIVE_INFINITY).state).toBe("done");
  });
  it("a step waiting for a caregiver stays waiting in the replay", () => expect(laneStateAt(step("todo", 0, null, "needs_confirmation"), Date.parse(T0), 9999).state).toBe("waiting"));
  it("long runs are sped up to fit 12 s", () => { expect(replaySpeed(6000)).toBe(1); expect(replaySpeed(24000)).toBe(2); });
  it("formats seconds the Brazilian way", () => { expect(formatSeconds(10800)).toBe("10,8 s"); expect(formatSeconds(64000)).toBe("1 min 4 s"); });
});

describe("old servers and empty plans", () => {
  it("a report with nothing to do shows one 'recorded' lane, with no counter", () => {
    const d = base({ type: "pain", plan: { source: null, steps: [] } });
    expect(lanesOf(d).lanes.map((l) => l.body)).toEqual(["record"]);
    expect(totalMs(d)).toBeNull();
  });
});

describe("splitHighlights", () => {
  it("marks words ignoring case and accents and keeps the original text", () => {
    expect(splitHighlights("Olha, Dipirona acabou.", ["dipirona"])).toEqual([{ text: "Olha, ", mark: false }, { text: "Dipirona", mark: true }, { text: " acabou.", mark: false }]);
    expect(splitHighlights("Socorro, eu caí", ["cai"]).find((p) => p.mark)?.text).toBe("caí");
  });
});
