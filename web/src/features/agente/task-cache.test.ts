import { describe, expect, it } from "vitest";
import { applyTaskAction, toTask, type ApiTask } from "./live";
import { CAREGIVER_ID } from "../../lib/api";

const task = (id: string, over: Partial<ApiTask> = {}): ApiTask => ({
  id,
  category: "Remédio",
  requested_at: "2026-11-24T16:34:00.000Z",
  title: "Comprar Sinvastatina 20 mg",
  quote: null,
  place: null,
  prices: null,
  event_id: null,
  importance: { level: 1 },
  owner: { kind: "none" },
  done: null,
  ...over,
});
const now = new Date("2026-11-24T16:35:00.000Z");

describe("applyTaskAction", () => {
  it("gives the asked person the task in the cached list, so a stale rebuild keeps the new owner", () => {
    const out = applyTaskAction([task("a"), task("b")], { type: "assign", taskId: "a", person: "cg_pedro" }, now);
    expect(toTask(out[0]!).owner).toMatchObject({ kind: "person", person: "cg_pedro" });
    expect(out[1]!.owner).toEqual({ kind: "none" });
  });

  it("takes, asks the group and marks done", () => {
    expect(applyTaskAction([task("a")], { type: "take", taskId: "a" }, now)[0]!.owner).toMatchObject({ kind: "person", caregiver_id: CAREGIVER_ID });
    expect(applyTaskAction([task("a")], { type: "askGroup", taskId: "a" }, now)[0]!.owner).toEqual({ kind: "group", since: now.toISOString() });
    const owned = task("a", { owner: { kind: "person", caregiver_id: "cg_ana", name: "Ana", since: now.toISOString(), via: null } });
    expect(applyTaskAction([owned], { type: "done", taskId: "a" }, now)[0]!.done).toMatchObject({ by: "cg_ana", at: now.toISOString() });
  });

  it("never takes a task that is already done, and leaves other actions alone", () => {
    const done = task("a", { done: { by: "cg_ana", name: "Ana", at: now.toISOString() } });
    expect(applyTaskAction([done], { type: "take", taskId: "a" }, now)[0]).toBe(done);
    const list = [task("a")];
    expect(applyTaskAction(list, { type: "closeChat" }, now)).toBe(list);
  });
});
