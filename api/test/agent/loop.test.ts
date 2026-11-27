import { describe, expect, it } from "vitest";
import { chartBlock } from "../../src/agent/blocks.js";
import { runLoop, type Complete, type CompleteRequest, type CompleteResponse } from "../../src/agent/loop.js";
import type { Tool } from "../../src/agent/tools.js";
import { fakeData, NOW } from "./helpers.js";

const env = { data: fakeData(), now: NOW };
const chart = chartBlock({ title: "t", unit: "u", points: [{ label: "a", value: 1 }] });
const ok: Tool = { name: "ok", description: "d".repeat(30), input_schema: { type: "object" }, run: async () => ({ text: "resultado <b>", blocks: [chart] }) };
const boom: Tool = { name: "boom", description: "d".repeat(30), input_schema: { type: "object" }, run: async () => { throw new Error("x"); } };

const script = (...steps: CompleteResponse[]) => {
  const requests: CompleteRequest[] = [];
  const complete: Complete = async (req) => {
    requests.push(structuredClone(req));
    const next = steps[requests.length - 1];
    if (!next) throw new Error("script exhausted");
    return next;
  };
  return { complete, requests };
};
const text = (t: string): CompleteResponse => ({ stop_reason: "end_turn", content: [{ type: "text", text: t }] });
const use = (name: string, id = "tu_1"): CompleteResponse => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id, name, input: {} }] });
const base = { system: "s", env, messages: [{ role: "user" as const, content: "oi" }] };

describe("runLoop", () => {
  it("returns the text when the model asks for no tool", async () => {
    const { complete } = script(text("Olá"));
    expect(await runLoop({ ...base, complete, tools: [ok] })).toEqual({ text: "Olá", blocks: [], rounds: 1 });
  });

  it("runs a tool, sends its result inside <dados>, and collects its blocks", async () => {
    const { complete, requests } = script(use("ok"), text("Pronto"));
    const r = await runLoop({ ...base, complete, tools: [ok] });
    expect(r).toEqual({ text: "Pronto", blocks: [chart], rounds: 2 });
    const second = requests[1]!.messages;
    expect(second.at(-2)).toMatchObject({ role: "assistant" });
    expect(second.at(-1)).toEqual({ role: "user", content: [{ type: "tool_result", tool_use_id: "tu_1", content: "<dados>\nresultado <b>\n</dados>" }] });
    expect(requests[0]!.tools.map((t) => t.name)).toEqual(["ok"]);
  });

  it("answers an unknown tool and a failing tool with an error result and goes on", async () => {
    const { complete, requests } = script(use("nope", "a"), use("boom", "b"), text("Segue"));
    const r = await runLoop({ ...base, complete, tools: [boom] });
    expect(r.text).toBe("Segue");
    expect(requests[1]!.messages.at(-1)).toMatchObject({ content: [{ tool_use_id: "a", is_error: true }] });
    expect(requests[2]!.messages.at(-1)).toMatchObject({ content: [{ tool_use_id: "b", is_error: true }] });
  });

  it("keeps at most 2 blocks", async () => {
    const { complete } = script(use("ok", "1"), use("ok", "2"), use("ok", "3"), text("fim"));
    expect((await runLoop({ ...base, complete, tools: [ok] })).blocks).toHaveLength(2);
  });

  it("stops after the maximum number of rounds", async () => {
    const { complete } = script(use("ok", "1"), use("ok", "2"), use("ok", "3"));
    await expect(runLoop({ ...base, complete, tools: [ok], maxRounds: 3 })).rejects.toThrow("agent_too_many_rounds");
  });

  it("stops when the deadline has passed", async () => {
    const { complete } = script(text("x"));
    await expect(runLoop({ ...base, complete, tools: [ok], deadlineMs: -1 })).rejects.toThrow("agent_deadline");
  });
});
