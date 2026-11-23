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
