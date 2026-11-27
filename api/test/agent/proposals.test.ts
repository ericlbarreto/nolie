import { describe, expect, it } from "vitest";
import { executeProposal, type WritePort } from "../../src/agent/proposals.js";
import type { ProposalKind } from "../../src/agent/tools.js";
import { createMemoryAgentStore } from "./memory-store.js";

const NOW = new Date("2026-11-27T12:00:00Z");

function setup(ret: { claim?: boolean; done?: boolean; throws?: boolean } = {}) {
  const calls: string[] = [];
  const port: WritePort = {
    async createTask(p, t) { if (ret.throws) throw new Error("boom"); calls.push(`create:${p}:${t}`); },
    async claimTask(p, id, c) { calls.push(`claim:${p}:${id}:${c}`); return ret.claim ?? true; },
    async markDone(p, id, c) { calls.push(`done:${p}:${id}:${c}`); return ret.done ?? true; },
  };
  const store = createMemoryAgentStore();
  const offer = (kind: ProposalKind, payload: Record<string, string>, caregiverId = "cg_maria") =>
    store.createProposal({ personId: "p1", caregiverId, kind, payload, label: "x", createdAt: NOW, expiresAt: new Date(NOW.getTime() + 30 * 60_000) });
  return { calls, port, store, offer };
}

describe("executeProposal", () => {
  it("confirms a create_task once and runs the port once", async () => {
    const { calls, port, store, offer } = setup();
    const p = await offer("create_task", { text: "comprar pão" });
    expect(await executeProposal(store, port, p.id, "cg_maria", NOW, "confirm")).toEqual({ ok: true, label: "x", done: true });
    expect(calls).toEqual(["create:p1:comprar pão"]);
    expect(await executeProposal(store, port, p.id, "cg_maria", NOW, "confirm")).toEqual({ ok: false, error: "expired_or_taken" });
    expect(calls).toHaveLength(1);
  });
  it("confirms claim_task and task_done through the port", async () => {
    const { calls, port, store, offer } = setup();
    const a = await offer("claim_task", { task_id: "t1" });
    const b = await offer("task_done", { task_id: "t2" });
    expect((await executeProposal(store, port, a.id, "cg_maria", NOW, "confirm")).ok).toBe(true);
    expect((await executeProposal(store, port, b.id, "cg_maria", NOW, "confirm")).ok).toBe(true);
    expect(calls).toEqual(["claim:p1:t1:cg_maria", "done:p1:t2:cg_maria"]);
  });
  it("reports failed (no retry) when the port refuses or throws", async () => {
    const r1 = setup({ claim: false });
    const a = await r1.offer("claim_task", { task_id: "t1" });
    expect(await executeProposal(r1.store, r1.port, a.id, "cg_maria", NOW, "confirm")).toEqual({ ok: false, error: "failed" });
    expect(await executeProposal(r1.store, r1.port, a.id, "cg_maria", NOW, "confirm")).toEqual({ ok: false, error: "expired_or_taken" });
    const r2 = setup({ throws: true });
    const b = await r2.offer("create_task", { text: "x" });
    expect(await executeProposal(r2.store, r2.port, b.id, "cg_maria", NOW, "confirm")).toEqual({ ok: false, error: "failed" });
  });
  it("cancel runs nothing and closes the proposal", async () => {
    const { calls, port, store, offer } = setup();
    const p = await offer("create_task", { text: "x" });
    expect(await executeProposal(store, port, p.id, "cg_maria", NOW, "cancel")).toEqual({ ok: true, label: "x", done: false });
    expect(calls).toEqual([]);
    expect(await executeProposal(store, port, p.id, "cg_maria", NOW, "confirm")).toEqual({ ok: false, error: "expired_or_taken" });
  });
  it("refuses another caregiver, an expired proposal, and an unknown id", async () => {
    const { calls, port, store, offer } = setup();
    const p = await offer("create_task", { text: "x" });
    expect(await executeProposal(store, port, p.id, "cg_pedro", NOW, "confirm")).toEqual({ ok: false, error: "expired_or_taken" });
    expect(await executeProposal(store, port, p.id, "cg_maria", new Date(NOW.getTime() + 31 * 60_000), "confirm")).toEqual({ ok: false, error: "expired_or_taken" });
    expect(await executeProposal(store, port, "prop_nope", "cg_maria", NOW, "confirm")).toEqual({ ok: false, error: "not_found" });
    expect(calls).toEqual([]);
  });
});
