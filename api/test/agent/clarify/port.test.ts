import { describe, expect, it } from "vitest";
import { createClarifyPort } from "../../../src/agent/clarify/port.js";
import type { Deps } from "../../../src/voice/engine.js";
import type { EventRow, MedRow } from "../../../src/voice/store.js";

const NOW = new Date("2026-11-27T15:00:00Z");
const event = (id: string, over: Partial<EventRow> = {}): EventRow => ({
  id, utterance_id: "u1", elder_id: "p1", type: "medication_out", raw_quote: "Faltou o remédio", confidence: 0.5, urgent: false,
  details: {}, status: "pending", occurred_at: "2026-11-27T12:00:00Z", seq: 1, held: true, ...over,
});
const meds: MedRow[] = [{ id: "m1", elder_id: "p1", alias: "pressao", name: "Losartana", dose: "50 mg", stock_status: "ok" }];

function setup(events: EventRow[], o: { claim?: boolean; confirmFails?: boolean } = {}) {
  const calls: string[] = [];
  const store = {
    getEvent: async (id: string) => events.find((e) => e.id === id),
    eventsBetween: async (personId: string) => events.filter((e) => e.elder_id === personId),
    medsOf: async () => meds,
    claimPendingEvent: async (id: string, status: string, patch: Record<string, unknown>) => { calls.push(`claim ${id} ${status} ${String(patch.medication_name)}`); return o.claim ?? true; },
    revertClaimedToPending: async (id: string) => { calls.push(`revert ${id}`); return true; },
  };
  const deps = { store, now: () => NOW } as unknown as Deps;
  const confirm = async (_d: Deps, id: string, opts?: { fromChecker?: boolean; wait?: boolean }) => {
    calls.push(`confirm ${id} ${opts?.fromChecker} ${opts?.wait}`);
    if (o.confirmFails) throw new Error("boom");
    return true;
  };
  return { port: createClarifyPort(deps, { confirm }), calls };
}

describe("ClarifyPort.held", () => {
  it("lists only held, pending medication messages with no medicine yet, with the registered options", async () => {
    const { port } = setup([
      event("e1"),
      event("e2", { details: { medication_name: "Losartana" } }),
      event("e3", { held: false }),
      event("e4", { status: "confirmed" }),
      event("e5", { type: "pain" }),
      event("e6", { type: "medication_missed", raw_quote: "Esqueci" }),
    ]);
    const held = await port.held("p1");
    expect(held.map((h) => h.eventId)).toEqual(["e1", "e6"]);
    expect(held[0]).toEqual({ eventId: "e1", personId: "p1", quote: "Faltou o remédio", options: [{ id: "m1", name: "Losartana", dose: "50 mg", purpose: null }] });
  });
});

describe("ClarifyPort.resolve", () => {
  it("claims, then confirms through the same path as the one-time link", async () => {
    const s = setup([event("e1")]);
    expect(await s.port.resolve("e1", { medication_id: "m1" })).toBe("ok");
    expect(s.calls).toEqual(["claim e1 confirmed Losartana", "confirm e1 true false"]);
  });
  it("accepts a typed name", async () => {
    const s = setup([event("e1")]);
    expect(await s.port.resolve("e1", { medication_name: "Sinvastatina" })).toBe("ok");
    expect(s.calls[0]).toBe("claim e1 confirmed Sinvastatina");
  });
  it("is not_waiting when the event is gone, no longer pending, or the claim is lost", async () => {
    expect(await setup([]).port.resolve("e1", { medication_id: "m1" })).toBe("not_waiting");
    expect(await setup([event("e1", { status: "confirmed" })]).port.resolve("e1", { medication_id: "m1" })).toBe("not_waiting");
    const lost = setup([event("e1")], { claim: false });
    expect(await lost.port.resolve("e1", { medication_id: "m1" })).toBe("not_waiting");
    expect(lost.calls.some((c) => c.startsWith("confirm"))).toBe(false);
  });
  it("is invalid when nothing usable was chosen, and claims nothing", async () => {
    const s = setup([event("e1")]);
    expect(await s.port.resolve("e1", { medication_id: "nope" })).toBe("invalid");
    expect(s.calls).toEqual([]);
  });
  it("reverts to pending and rethrows when confirming fails", async () => {
    const s = setup([event("e1")], { confirmFails: true });
    await expect(s.port.resolve("e1", { medication_id: "m1" })).rejects.toThrow("boom");
    expect(s.calls).toContain("revert e1");
  });
});
