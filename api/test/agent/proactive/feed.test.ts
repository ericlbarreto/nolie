import { describe, expect, it } from "vitest";
import { FEED_TITLE, storeFeed } from "../../../src/agent/proactive/feed.js";
import type { ConversationMessage, ConversationRow, Store } from "../../../src/voice/store.js";

function fakeStore() {
  const rows: ConversationRow[] = [];
  const store = {
    conversationsOf: async (elderId: string) => rows.filter((r) => r.elder_id === elderId),
    insertConversation: async (r: ConversationRow) => { rows.push(r); },
    appendConversationMessages: async (_e: string, id: string, messages: ConversationMessage[], set: { updated_at: string }) => {
      const r = rows.find((x) => x.id === id);
      if (!r) return false;
      r.messages.push(...messages);
      r.updated_at = set.updated_at;
      return true;
    },
  } as unknown as Store;
  return { store, rows };
}

describe("storeFeed", () => {
  it("creates the conversation once, appends agent messages and notifies", async () => {
    const { store, rows } = fakeStore();
    const notified: string[] = [];
    const feed = storeFeed(store, (p) => notified.push(p));
    await feed.append("p1", "cg_maria", "um", new Date("2026-11-23T15:00:00Z"));
    await feed.append("p1", "cg_maria", "dois", new Date("2026-11-23T16:00:00Z"));
    await feed.append("p1", "cg_pedro", "tres", new Date("2026-11-23T16:00:00Z"));
    expect(rows).toHaveLength(2);
    const maria = rows.find((r) => r.caregiver_id === "cg_maria")!;
    expect(maria.title).toBe(FEED_TITLE);
    expect(maria.messages.map((m) => [m.from, m.paragraphs])).toEqual([["agent", ["um"]], ["agent", ["dois"]]]);
    expect(maria.updated_at).toBe("2026-11-23T16:00:00.000Z");
    expect(notified).toEqual(["p1", "p1", "p1"]);
  });
});
