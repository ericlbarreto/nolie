import { randomBytes } from "node:crypto";
import type mongoose from "mongoose";
import type { Option } from "./clarify/choice.js";
import type { ProposalKind } from "./tools.js";
import type { ConsultationNote } from "./data.js";

// The MongoDB driver comes through mongoose (already a dependency of the API), like the voice store.
type Db = mongoose.mongo.Db;

export interface Prefs { feed: boolean; whatsapp: boolean }
export const DEFAULT_PREFS: Prefs = { feed: true, whatsapp: false };

/** An action the agent offered a caregiver; it runs only when that caregiver confirms it. */
export interface Proposal {
  id: string; personId: string; caregiverId: string; kind: ProposalKind; payload: Record<string, string>; label: string;
  status: "open" | "done" | "cancelled"; createdAt: Date; expiresAt: Date;
}

/** A question about a held medicine that was put to one caregiver on WhatsApp. */
export interface Clarification {
  eventId: string; personId: string; caregiverId: string; options: Option[]; quote: string;
  status: "open" | "answered" | "skipped"; awaitingName: boolean; askedAt: Date;
}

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
  createProposal(p: Omit<Proposal, "id" | "status">): Promise<Proposal>;
  getProposal(id: string): Promise<Proposal | undefined>;
  /** The newest open proposal of this caregiver that has not expired. */
  openProposalFor(caregiverId: string, now: Date): Promise<Proposal | undefined>;
  /** Atomic: open -> `to`, only for the same caregiver and before expiry; undefined otherwise (taken, expired, or not theirs). */
  takeProposal(id: string, caregiverId: string, to: "done" | "cancelled", now: Date): Promise<Proposal | undefined>;
  /** True the first time this (event, caregiver) is claimed; false for a repeat. */
  claimClarification(c: Omit<Clarification, "status" | "awaitingName">): Promise<boolean>;
  /** The newest clarification of this caregiver that is still open and was asked less than 24 h before `now`. */
  openClarificationFor(caregiverId: string, now: Date): Promise<Clarification | undefined>;
  updateClarification(eventId: string, caregiverId: string, patch: Partial<Pick<Clarification, "status" | "awaitingName">>): Promise<void>;
  /** Puts the caregiver in a mode (for example "consultation") until `expiresAt`; replaces any earlier mode. */
  setMode(caregiverId: string, mode: string, expiresAt: Date): Promise<void>;
  /** The caregiver's mode, whether or not it has expired (the caller compares `expiresAt` with its clock). */
  getMode(caregiverId: string): Promise<{ mode: string; expiresAt: Date } | undefined>;
  clearMode(caregiverId: string): Promise<void>;
  /** Keeps the transcript of a consultation (never the audio). `appointmentId` is for a later link; the tool matches by time. */
  saveConsultation(c: { personId: string; caregiverId: string; appointmentId?: string | null; transcript: string; at: Date }): Promise<{ id: string }>;
  /** The person's consultation notes from `fromIso` on, oldest first. `appointmentTitle` is always null here: the caller links titles. */
  consultationsSince(personId: string, fromIso: string): Promise<ConsultationNote[]>;
  /** True when a note of this person was removed; false when there was none (so a second delete is false). */
  deleteConsultation(personId: string, id: string): Promise<boolean>;
  /**
   * Evaluator mode, when a demo person is retired: removes the person's proposals, clarifications, nudges and
   * consultation notes, and the windows, preferences and modes of the given caregivers (theirs alone).
   */
  deletePersonData(personId: string, caregiverIds: string[]): Promise<void>;
}

const PREFIX = "agent_";
/** An unanswered question stops counting as open after this long. */
export const CLARIFICATION_TTL_MS = 24 * 3600_000;
const SEVEN_DAYS_S = 7 * 24 * 3600;

const isDuplicateKey = (e: unknown): boolean => (e as { code?: number })?.code === 11000;

interface ProposalDoc {
  _id: string; person_id: string; caregiver_id: string; kind: ProposalKind; payload: Record<string, string>; label: string;
  status: Proposal["status"]; created_at: Date; expires_at: Date;
}
const toProposal = (d: ProposalDoc | null): Proposal | undefined =>
  d ? { id: d._id, personId: d.person_id, caregiverId: d.caregiver_id, kind: d.kind, payload: d.payload, label: d.label, status: d.status, createdAt: d.created_at, expiresAt: d.expires_at } : undefined;

interface ClarificationDoc {
  _id: string; event_id: string; person_id: string; caregiver_id: string; options: Option[]; quote: string;
  status: Clarification["status"]; awaiting_name: boolean; asked_at: Date;
}
const toClarification = (d: ClarificationDoc | null): Clarification | undefined =>
  d ? { eventId: d.event_id, personId: d.person_id, caregiverId: d.caregiver_id, options: d.options, quote: d.quote, status: d.status, awaitingName: d.awaiting_name, askedAt: d.asked_at } : undefined;

/** The agent's own collections (prefix `agent_`), next to the voice and incident ones in the same database. */
export async function createAgentStore(db: Db): Promise<AgentStore> {
  const inbound = db.collection<{ _id: string; at: Date }>(`${PREFIX}inbound`);
  const unknown = db.collection<{ _id: string; at: Date }>(`${PREFIX}unknown`);
  const windows = db.collection<{ _id: string; last_inbound_at: Date }>(`${PREFIX}windows`);
  const nudges = db.collection<{ _id: string; caregiver_id: string; person_id: string; kind: string; day: string; at: Date }>(`${PREFIX}nudges`);
  const prefs = db.collection<{ _id: string; feed?: boolean; whatsapp?: boolean }>(`${PREFIX}prefs`);
  const proposals = db.collection<ProposalDoc>(`${PREFIX}proposals`);
  const clarifications = db.collection<ClarificationDoc>(`${PREFIX}clarifications`);
  const modes = db.collection<{ _id: string; mode: string; expires_at: Date }>(`${PREFIX}modes`);
  const consultations = db.collection<{ _id: string; person_id: string; caregiver_id: string; appointment_id: string | null; transcript: string; created_at: Date }>(`${PREFIX}consultations`);
  await consultations.createIndex({ person_id: 1, created_at: -1 });
  await clarifications.createIndex({ caregiver_id: 1, status: 1, asked_at: -1 });
  await proposals.createIndex({ caregiver_id: 1, status: 1, created_at: -1 });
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
    async createProposal(p) {
      const id = `prop_${randomBytes(5).toString("hex")}`;
      await proposals.insertOne({ _id: id, person_id: p.personId, caregiver_id: p.caregiverId, kind: p.kind, payload: p.payload, label: p.label, status: "open", created_at: p.createdAt, expires_at: p.expiresAt });
      return { ...p, id, status: "open" };
    },
    async getProposal(id) {
      return toProposal(await proposals.findOne({ _id: id }));
    },
    async openProposalFor(caregiverId, now) {
      return toProposal(await proposals.findOne({ caregiver_id: caregiverId, status: "open", expires_at: { $gt: now } }, { sort: { created_at: -1 } }));
    },
    async takeProposal(id, caregiverId, to, now) {
      return toProposal(await proposals.findOneAndUpdate({ _id: id, caregiver_id: caregiverId, status: "open", expires_at: { $gt: now } }, { $set: { status: to } }, { returnDocument: "after" }));
    },
    async claimClarification(c) {
      try {
        await clarifications.insertOne({ _id: `${c.eventId}|${c.caregiverId}`, event_id: c.eventId, person_id: c.personId, caregiver_id: c.caregiverId, options: c.options, quote: c.quote, status: "open", awaiting_name: false, asked_at: c.askedAt });
        return true;
      } catch (e) {
        if (isDuplicateKey(e)) return false;
        throw e;
      }
    },
    async openClarificationFor(caregiverId, now) {
      return toClarification(await clarifications.findOne({ caregiver_id: caregiverId, status: "open", asked_at: { $gt: new Date(now.getTime() - CLARIFICATION_TTL_MS) } }, { sort: { asked_at: -1 } }));
    },
    async updateClarification(eventId, caregiverId, patch) {
      const set: Partial<ClarificationDoc> = {};
      if (patch.status !== undefined) set.status = patch.status;
      if (patch.awaitingName !== undefined) set.awaiting_name = patch.awaitingName;
      if (Object.keys(set).length) await clarifications.updateOne({ _id: `${eventId}|${caregiverId}` }, { $set: set });
    },
    async setMode(caregiverId, mode, expiresAt) {
      await modes.updateOne({ _id: caregiverId }, { $set: { mode, expires_at: expiresAt } }, { upsert: true });
    },
    async getMode(caregiverId) {
      const d = await modes.findOne({ _id: caregiverId });
      return d ? { mode: d.mode, expiresAt: d.expires_at } : undefined;
    },
    async clearMode(caregiverId) {
      await modes.deleteOne({ _id: caregiverId });
    },
    async saveConsultation(c) {
      const id = `cons_${randomBytes(5).toString("hex")}`;
      await consultations.insertOne({ _id: id, person_id: c.personId, caregiver_id: c.caregiverId, appointment_id: c.appointmentId ?? null, transcript: c.transcript, created_at: c.at });
      return { id };
    },
    async consultationsSince(personId, fromIso) {
      const docs = await consultations.find({ person_id: personId, created_at: { $gte: new Date(fromIso) } }).sort({ created_at: 1 }).toArray();
      return docs.map((d) => ({ id: d._id, at: d.created_at.toISOString(), appointmentTitle: null, transcript: d.transcript }));
    },
    async deleteConsultation(personId, id) {
      return (await consultations.deleteOne({ _id: id, person_id: personId })).deletedCount === 1;
    },
    async deletePersonData(personId, caregiverIds) {
      await proposals.deleteMany({ person_id: personId });
      await clarifications.deleteMany({ person_id: personId });
      await nudges.deleteMany({ person_id: personId });
      await consultations.deleteMany({ person_id: personId });
      if (!caregiverIds.length) return;
      await windows.deleteMany({ _id: { $in: caregiverIds } });
      await prefs.deleteMany({ _id: { $in: caregiverIds } });
      await modes.deleteMany({ _id: { $in: caregiverIds } });
    },
  };
}
