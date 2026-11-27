import { describe, expect, it } from "vitest";
import { toConversation, type ApiConversation } from "./chat-live";

const base: ApiConversation = {
  id: "conv_1", title: "Tem alguma pendência?", created_at: "2026-11-23T18:00:00Z", updated_at: "2026-11-23T18:02:00Z",
  caregiver_id: "cg_maria", caregiver_name: "Maria",
  messages: [
    { id: "m1", from: "user", at: "2026-11-23T18:00:00Z", text: "Tem alguma pendência?" },
    { id: "m2", from: "agent", at: "2026-11-23T18:00:02Z", paragraphs: ["Há 2 tarefas abertas."] },
  ],
};
const now = new Date("2026-11-23T20:00:00Z");

describe("toConversation", () => {
  it("keeps the chart that came with an agent answer and ignores unknown blocks", () => {
    const chart = { type: "chart", kind: "bars", title: "Dor por dia", unit: "vezes", points: [{ label: "21/11", value: 1 }] } as const;
    const c = toConversation({ ...base, messages: [{ id: "m2", from: "agent", at: "2026-11-23T18:00:02Z", paragraphs: ["Veja."], blocks: [chart, { type: "image" } as never] }] }, now);
    expect(c.messages).toEqual([{ id: "m2", from: "agent", paragraphs: ["Veja."], blocks: [chart] }]);
  });
  it("keeps a confirm block and still drops unknown block types", () => {
    const confirm = { type: "confirm", proposal_id: "prop_1", label: "criar a tarefa" } as const;
    const c = toConversation({ ...base, messages: [{ id: "m2", from: "agent", at: "2026-11-23T18:00:02Z", paragraphs: ["Posso?"], blocks: [confirm, { type: "image" } as never] }] }, now);
    expect(c.messages).toEqual([{ id: "m2", from: "agent", paragraphs: ["Posso?"], blocks: [confirm] }]);
  });
  it("groups today's conversation and formats the time in São Paulo", () => {
    const c = toConversation(base, now);
    expect(c.day).toBe("Hoje");
    expect(c.meta).toBe("15h02 · Maria");
    expect(c.sideMeta).toBe("Hoje, 15h02 · Maria");
    expect(c.messages).toEqual([
      { id: "m1", from: "user", text: "Tem alguma pendência?" },
      { id: "m2", from: "agent", paragraphs: ["Há 2 tarefas abertas."] },
    ]);
  });
  it("groups the previous day as Ontem", () => {
    const c = toConversation({ ...base, updated_at: "2026-11-22T18:02:00Z" }, now);
    expect(c.day).toBe("Ontem");
    expect(c.sideMeta).toBe("Ontem, 15h02 · Maria");
  });
  it("groups older ones as Esta semana and tolerates a summary without messages", () => {
    const { messages: _m, ...summary } = base;
    const c = toConversation({ ...summary, updated_at: "2026-11-19T18:02:00Z" }, now);
    expect(c.day).toBe("Esta semana");
    expect(c.messages).toEqual([]);
  });
});

import { canSend } from "./chat-live";

describe("canSend", () => {
  it("blocks an empty draft and a pending answer", () => {
    expect(canSend("  ", false)).toBe(false);
    expect(canSend("Oi", true)).toBe(false);
    expect(canSend("Oi", false)).toBe(true);
  });
});
