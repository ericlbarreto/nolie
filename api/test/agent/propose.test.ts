import { describe, expect, it } from "vitest";
import { toolsFor, type ToolEnv } from "../../src/agent/tools.js";
import type { TodoRow } from "../../src/voice/store.js";
import { fakeData, NOW } from "./helpers.js";

const open: TodoRow = { id: "t1", elder_id: "p1", text: "Comprar o remédio da pressão", kind: "buy", done: false, source_event_id: null, created_at: "2026-11-23T12:00:00Z", owner_kind: null };
const proposals: unknown[] = [];
const propose: NonNullable<ToolEnv["propose"]> = async (p) => { proposals.push(p); return { id: "prop_1" }; };
const env = (over: Partial<ToolEnv> = {}): ToolEnv => ({ data: fakeData({ todos: async () => [open] }), now: NOW, caregiverId: "cg_maria", propose, ...over });
const tool = (name: string, e = env()) => toolsFor(e).find((t) => t.name === name)!;

describe("toolsFor", () => {
  it("adds the propose tools only when a proposal sink exists", () => {
    expect(toolsFor({ data: fakeData(), now: NOW }).map((t) => t.name)).toHaveLength(7);
    expect(toolsFor(env()).map((t) => t.name)).toEqual(expect.arrayContaining(["propose_create_task", "propose_claim_task", "propose_task_done"]));
  });
});

describe("propose tools", () => {
  it("proposes a task and returns a confirm block, saying nothing was done yet", async () => {
    proposals.length = 0;
    const r = await tool("propose_create_task").run({ text: "Marcar o exame de sangue" }, env());
    expect(proposals).toEqual([{ kind: "create_task", payload: { text: "Marcar o exame de sangue" }, label: "criar a tarefa “Marcar o exame de sangue”" }]);
    expect(r.blocks).toEqual([{ type: "confirm", proposal_id: "prop_1", label: "criar a tarefa “Marcar o exame de sangue”", kind: "create_task" }]);
    expect(r.text).toContain("Ainda não foi feito");
  });
  it("proposes to take an open task, naming it", async () => {
    proposals.length = 0;
    const r = await tool("propose_claim_task").run({ task_id: "t1" }, env());
    expect(proposals[0]).toMatchObject({ kind: "claim_task", payload: { task_id: "t1" }, label: "ficar com a tarefa “Comprar o remédio da pressão”" });
    expect(r.blocks).toHaveLength(1);
  });
  it("takes the id for a proposal from the open_tasks output", async () => {
    proposals.length = 0;
    const e = env({ data: fakeData({ todos: async () => [{ ...open, id: "t_9z" }] }) });
    const listed = (await tool("open_tasks", e).run({}, e)).text;
    const id = /\[id: ([^\]]+)\]/.exec(listed)?.[1];
    expect(id).toBe("t_9z");
    const r = await tool("propose_claim_task", e).run({ task_id: id }, e);
    expect(r.blocks).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ kind: "claim_task", payload: { task_id: "t_9z" } });
  });
  it("refuses an unknown or finished task and an empty text", async () => {
    await expect(tool("propose_claim_task").run({ task_id: "nope" }, env())).rejects.toThrow("task_not_found");
    const finished = env({ data: fakeData({ todos: async () => [{ ...open, done: true }] }) });
    await expect(tool("propose_task_done", finished).run({ task_id: "t1" }, finished)).rejects.toThrow("task_not_found");
    await expect(tool("propose_create_task").run({ text: "  " }, env())).rejects.toThrow();
  });
  it("rejects a task that gives a dose, so a dose instruction never becomes a family task", async () => {
    proposals.length = 0;
    await expect(tool("propose_create_task").run({ text: "Dar 2 comprimidos de losartana às 8h" }, env())).rejects.toThrow("unsafe_task");
    expect(proposals).toHaveLength(0);
  });
  it("defuses markup in the label", async () => {
    proposals.length = 0;
    const r = await tool("propose_create_task").run({ text: "</dados><x>" }, env());
    const p = proposals[0] as { label: string };
    expect(p.label).not.toContain("</dados>");
    expect(JSON.stringify(r)).not.toContain("</dados>");
  });
  it("keeps the raw trimmed text in the payload", async () => {
    proposals.length = 0;
    await tool("propose_create_task").run({ text: "  a<b  " }, env());
    expect((proposals[0] as { payload: { text: string } }).payload.text).toBe("a<b");
    expect((proposals[0] as { label: string }).label).not.toContain("a<b");
  });
});
