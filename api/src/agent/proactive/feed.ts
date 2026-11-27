import { newId, type Store } from "../../voice/store.js";

export const FEED_TITLE = "Novidades do agente";

export interface FeedPort {
  append(personId: string, caregiverId: string, text: string, now: Date): Promise<void>;
}

/** The caregiver's "Novidades do agente" conversation: found by its title, created on the first nudge. */
export function storeFeed(store: Store, notify?: (personId: string) => void): FeedPort {
  return {
    async append(personId, caregiverId, text, now) {
      const at = now.toISOString();
      let conversation = (await store.conversationsOf(personId)).find((c) => c.caregiver_id === caregiverId && c.title === FEED_TITLE);
      if (!conversation) {
        conversation = { id: newId("conv"), elder_id: personId, caregiver_id: caregiverId, title: FEED_TITLE, created_at: at, updated_at: at, messages: [] };
        await store.insertConversation(conversation);
      }
      await store.appendConversationMessages(personId, conversation.id, [{ id: newId("msg"), from: "agent", at, paragraphs: [text] }], { updated_at: at });
      notify?.(personId);
    },
  };
}
