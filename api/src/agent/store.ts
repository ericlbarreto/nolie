import type mongoose from "mongoose";

// The MongoDB driver comes through mongoose (already a dependency of the API), like the voice store.
type Db = mongoose.mongo.Db;

export interface AgentStore {
  /** True the first time a WhatsApp message id is seen (idempotency); false for a repeat. */
  claimInbound(messageId: string, at: Date): Promise<boolean>;
  /** True when this sender was not answered as "unknown" in the last `windowMs`; records the answer. */
  claimUnknownReply(waId: string, now: Date, windowMs: number): Promise<boolean>;
}

const PREFIX = "agent_";
const SEVEN_DAYS_S = 7 * 24 * 3600;

const isDuplicateKey = (e: unknown): boolean => (e as { code?: number })?.code === 11000;

/** The agent's own collections (prefix `agent_`), next to the voice and incident ones in the same database. */
export async function createAgentStore(db: Db): Promise<AgentStore> {
  const inbound = db.collection<{ _id: string; at: Date }>(`${PREFIX}inbound`);
  const unknown = db.collection<{ _id: string; at: Date }>(`${PREFIX}unknown`);
  await inbound.createIndex({ at: 1 }, { expireAfterSeconds: SEVEN_DAYS_S });
  return {
    async claimInbound(messageId, at) {
      try {
        await inbound.insertOne({ _id: messageId, at });
        return true;
      } catch (e) {
        if (isDuplicateKey(e)) return false;
        throw e;
      }
    },
    async claimUnknownReply(waId, now, windowMs) {
      const cutoff = new Date(now.getTime() - windowMs);
      // Driver 7 returns the document (or null) directly, not `{ value }`.
      const res = await unknown.findOneAndUpdate({ _id: waId, at: { $lte: cutoff } }, { $set: { at: now } });
      if (res) return true;
      try {
        await unknown.insertOne({ _id: waId, at: now });
        return true;
      } catch (e) {
        if (isDuplicateKey(e)) return false;
        throw e;
      }
    },
  };
}
