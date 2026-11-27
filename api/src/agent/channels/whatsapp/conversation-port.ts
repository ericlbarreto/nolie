import { newId, type Store } from "../../../voice/store.js";
import type { ConversationPort } from "./router.js";

const WINDOW_MS = 24 * 3_600_000;

/** The caregiver's conversations on WhatsApp live in the same collection as the web chat. */
export function storeConversations(store: Store): ConversationPort {
  return {
    async open(personId, caregiverId, now) {
      const recent = (await store.conversationsOf(personId)).find(
        (c) => c.caregiver_id === caregiverId && now.getTime() - Date.parse(c.updated_at) <= WINDOW_MS,
      );
      if (recent) return recent;
      const at = now.toISOString();
      const row = { id: newId("conv"), elder_id: personId, caregiver_id: caregiverId, title: "Nova conversa", created_at: at, updated_at: at, messages: [] };
      await store.insertConversation(row);
      return row;
    },
    async append(personId, conversationId, messages, at, title) {
      await store.appendConversationMessages(personId, conversationId, messages, { updated_at: at, ...(title ? { title } : {}) });
    },
  };
}
