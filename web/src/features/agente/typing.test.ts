import { describe, expect, it } from "vitest";
import type { Conversation } from "./data";
import { agenteReducer, initialAgenteState, type AgenteAction } from "./state";

describe("typing indicator on a new conversation", () => {
  it("is empty after the first answer is saved and typing is turned off (as the provider does)", () => {
    const saved: Conversation = { id: "conv_1", title: "Oi", day: "Hoje", meta: "15h02 · Maria", sideMeta: "Hoje, 15h02 · Maria", messages: [] };
    const steps: AgenteAction[] = [
      { type: "newChat", id: "c-1" },
      { type: "typing", conversationId: "c-1", on: true },
      { type: "saveChat", conversation: saved, replaces: "c-1" },
      { type: "typing", conversationId: "c-1", on: false },
      { type: "typing", conversationId: "conv_1", on: false },
    ];
    const end = steps.reduce(agenteReducer, { ...initialAgenteState, conversations: [] });
    expect(end.typing).toEqual([]);
    expect(end.openConversation).toBe("conv_1");
  });
});

describe("failed delete", () => {
  it("syncChats from the cached list puts the deleted chat back", () => {
    const chat: Conversation = { id: "conv_9", title: "Oi", day: "Hoje", meta: "m", sideMeta: "s", messages: [] };
    const start = { ...initialAgenteState, conversations: [chat] };
    const deleted = agenteReducer(start, { type: "deleteChat", id: "conv_9" });
    expect(deleted.conversations).toEqual([]);
    const back = agenteReducer(deleted, { type: "syncChats", list: [chat] });
    expect(back.conversations.map((c) => c.id)).toEqual(["conv_9"]);
  });
});
