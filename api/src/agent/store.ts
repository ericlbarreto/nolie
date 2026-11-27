import type mongoose from "mongoose";

// The MongoDB driver comes through mongoose (already a dependency of the API), like the voice store.
type Db = mongoose.mongo.Db;

export interface Prefs { feed: boolean; whatsapp: boolean }
export const DEFAULT_PREFS: Prefs = { feed: true, whatsapp: false };

export interface AgentStore {
  /** True the first time a WhatsApp message id is seen (idempotency); false for a repeat. */
  claimInbound(messageId: string, at: Date): Promise<boolean>;
  /** True when this sender was not answered as "unknown" in the last `windowMs`; records the answer. */
  claimUnknownReply(waId: string, now: Date, windowMs: number): Promise<boolean>;
  /** Records an inbound message from a caregiver (keeps the latest time): the WhatsApp 24h window. */
  touchWindow(caregiverId: string, at: Date): Promise<void>;
  lastInbound(caregiverId: string): Promise<Date | undefined>;
  /** True the first time a nudge id is claimed (idempotency); false for a repeat. */
  claimNudge(n: { id: string; caregiverId: string; personId: string; kind: string; day: string; at: Date }): Promise<boolean>;
  recordNudge(id: string, outcome: { text: string; channels: string[]; results: Record<string, string> }): Promise<void>;
  countNudgesToday(caregiverId: string, day: string): Promise<number>;
  getPrefs(caregiverId: string): Promise<Prefs>;
  setPrefs(caregiverId: string, patch: Partial<Prefs>): Promise<Prefs>;
}

const PREFIX = "agent_";
const SEVEN_DAYS_S = 7 * 24 * 3600;

const isDuplicateKey = (e: unknown): boolean => (e as { code?: number })?.code === 11000;

/** The agent's own collections (prefix `agent_`), next to the voice and incident ones in the same database. */
export async function createAgentStore(db: Db): Promise<AgentStore> {
  const inbound = db.collection<{ _id: string; at: Date }>(`${PREFIX}inbound`);
  const unknown = db.collection<{ _id: string; at: Date }>(`${PREFIX}unknown`);
  const windows = db.collection<{ _id: string; last_inbound_at: Date }>(`${PREFIX}windows`);
  const nudges = db.collection<{ _id: string; caregiver_id: string; person_id: string; kind: string; day: string; at: Date }>(`${PREFIX}nudges`);
  const prefs = db.collection<{ _id: string; feed?: boolean; whatsapp?: boolean }>(`${PREFIX}prefs`);
  await nudges.createIndex({ caregiver_id: 1, day: 1 });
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
    async touchWindow(caregiverId, at) {
      await windows.updateOne({ _id: caregiverId }, { $max: { last_inbound_at: at } }, { upsert: true });
    },
    async lastInbound(caregiverId) {
      return (await windows.findOne({ _id: caregiverId }))?.last_inbound_at;
    },
    async claimNudge(n) {
      try {
        await nudges.insertOne({ _id: n.id, caregiver_id: n.caregiverId, person_id: n.personId, kind: n.kind, day: n.day, at: n.at });
        return true;
      } catch (e) {
        if (isDuplicateKey(e)) return false;
        throw e;
      }
    },
    async recordNudge(id, outcome) {
      await nudges.updateOne({ _id: id }, { $set: outcome });
    },
    countNudgesToday: (caregiverId, day) => nudges.countDocuments({ caregiver_id: caregiverId, day }),
    async getPrefs(caregiverId) {
      const p = await prefs.findOne({ _id: caregiverId });
      return { feed: p?.feed ?? DEFAULT_PREFS.feed, whatsapp: p?.whatsapp ?? DEFAULT_PREFS.whatsapp };
    },
    async setPrefs(caregiverId, patch) {
      await prefs.updateOne({ _id: caregiverId }, { $set: patch }, { upsert: true });
      const p = await prefs.findOne({ _id: caregiverId });
      return { feed: p?.feed ?? DEFAULT_PREFS.feed, whatsapp: p?.whatsapp ?? DEFAULT_PREFS.whatsapp };
    },
  };
}
