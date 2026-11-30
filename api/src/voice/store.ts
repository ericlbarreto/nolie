import mongoose from "mongoose";
import { autoAlias } from "./text.js";
import { randomBytes } from "node:crypto";
import type { Autonomy, Doctor } from "./tools.js";
import type { Sealed } from "./secrets.js";
import type { Block } from "../agent/blocks.js";

// The MongoDB driver comes through mongoose (already a dependency of the API), so the module shares the
// API's connection and driver version instead of adding a second copy.
type Db = mongoose.mongo.Db;
type Collection<T extends mongoose.mongo.Document = mongoose.mongo.Document> = mongoose.mongo.Collection<T>;
type Document = mongoose.mongo.Document;
type MongoClient = mongoose.mongo.MongoClient;
const MongoClient = mongoose.mongo.MongoClient;

/** Every collection of this module starts with `voice_`, so it never collides with the incident collections. */
export const COLLECTION_PREFIX = "voice_";

/**
 * Where people and caregivers come from. In the API they come from the incident `Repository` (one source of truth);
 * without a directory (tests, standalone use) the module reads its own `voice_elders` and `voice_contacts`.
 */
export interface PeopleDirectory {
  person(personId: string): Promise<{ id: string; name: string; age?: number | null; address?: string | null } | undefined>;
  /** Already ordered: the first checker is the first one asked. */
  caregivers(personId: string): Promise<ContactRow[]>;
  /** What the caregiver can edit about themselves (name and phone live with the incident side; the label is the relation, e.g. "filha"). */
  profile(personId: string, caregiverId: string): Promise<{ caregiver_id: string; name: string; phone: string; label: string } | undefined>;
  /** Returns false when the caregiver does not belong to the person. */
  updateProfile(personId: string, caregiverId: string, patch: { name?: string; phone?: string; label?: string }): Promise<boolean>;
  /** The registered home address on the incident side (it is what a fall report shows). Returns false when the person is unknown. */
  updateHomeAddress?(personId: string, address: string): Promise<boolean>;
}

/**
 * Camada de dados em MongoDB (Atlas ou local). Documentos usam `_id` string; as leituras devolvem `id`.
 * Datas sao strings ISO (Z) para comparar lexicograficamente; `starts_at_utc` serve para faixas de agenda.
 * Operacoes que disputam estado (claim de acao, lembrete enviado, "visperas" da consulta) sao atomicas
 * (updateOne com condicao), entao a API e N workers podem rodar ao mesmo tempo sem duplicar envios.
 */
/** The geocoding cache key of a home (the pharmacy search, `osm.ts`). */
export const geoCacheKey = (address: string, city: string): string => `${address}|${city}`.toLowerCase();

export const newId = (prefix: string): string => `${prefix}_${randomBytes(5).toString("hex")}`;
/** An id that is also a credential (the caregiver's one-time `/c/` link): 128 random bits. Older 40-bit ones still work. */
export const newToken = (prefix: string): string => `${prefix}_${randomBytes(16).toString("hex")}`;
let counter = 0;
/** Ordem de insercao monotonica por processo (substitui o rowid). */
export const seq = (): number => Date.now() * 1000 + (counter++ % 1000);

export interface ElderRow {
  id: string; name: string; age?: number | null; address: string | null; city: string | null;
  /** Home address detail (UF and CEP), kept next to `address` (street, number, neighbourhood) and `city`. */
  state?: string | null; postal_code?: string | null;
  /** Configuracao do agente: o que ele PODE usar para este idoso. */
  doctors?: Doctor[];
  autonomy?: Autonomy;
  google_calendar_id?: string | null;
  /** Set once the demo medicines were seeded, so ones the family deleted are not seeded back on restart. */
  meds_seeded?: boolean;
  /** Set once the demo doctors were seeded (evaluator mode), so ones the family removed are not seeded back. */
  doctors_seeded?: boolean;
}
export interface ContactRow {
  id: string; elder_id: string; name: string; phone: string; role: string; is_checker: boolean; checker_order: number;
  /** False when the caregiver did not list WhatsApp as a channel: they are a member, but get no message from this module. Missing = yes. */
  consents_whatsapp?: boolean;
}
/** `purpose` is what the medicine is for ("pressão"); optional because older databases have none. */
export interface MedRow { id: string; elder_id: string; alias: string; name: string; dose: string | null; purpose?: string | null; stock_status: string }
export interface EventRow {
  id: string; utterance_id: string; elder_id: string; type: string; raw_quote: string; confidence: number;
  urgent: boolean; details: Record<string, unknown>; status: string; occurred_at: string; seq: number;
  /** Retido para conferencia (baixa confianca etc.). Enquanto "pending" nao entra nos resumos. */
  held?: boolean;
  /** Plano do agente para este relato (auditoria: fonte, passos, motivos, observacoes do sistema). */
  plan?: unknown;
}
export interface UtteranceRow {
  id: string; elder_id: string; source: string; trigger: string; recorded_at: string; transcript: string;
  corrects_utterance_id: string | null; created_at: string; seq: number;
  /** Fila de analise: pending -> running -> done | failed. */
  analysis_status: "pending" | "running" | "done" | "failed";
  analysis_started_at?: string | null;
  result?: unknown | null;
  error?: string | null;
}
export interface ActionRow {
  id: string; event_id: string; elder_id: string; kind: string; status: string; payload: Record<string, unknown>;
  result: unknown | null; execute_at: string | null; attempts: number; check_token: string | null;
  idempotency_key: string; created_at: string; error: string | null; reminded_at?: string | null; seq: number;
  /** Plano: por que o agente escolheu este passo; se a falha cancela os proximos; se so o cuidador pode liberar. */
  reason?: string | null; stop_on_failure?: boolean; needs_caregiver?: boolean; params?: Record<string, unknown> | null;
  /** When it started and ended: the panel animates each lane with these times (live and replay). */
  running_since?: string | null; finished_at?: string | null;
}
/** Integracao do Google Agenda configurada pela tela. A chave privada fica criptografada (`sealed`). */
export interface GoogleIntegrationRow {
  id: string; elder_id: string; sealed: Sealed; calendar_id: string; client_email: string; calendar_summary: string; verified_at: string; updated_at: string;
  /** service_account (chave colada) ou oauth (usuario conectou a conta). Antigas sem o campo = service_account. */
  mode?: "service_account" | "oauth";
  account_email?: string | null;
  oauth_mode?: "app_calendar" | "primary";
  /** Quando o usuario conectou (OAuth). */
  connected_at?: string | null;
  /** O Google recusou o refresh token (expirou ou foi revogado): precisa conectar de novo. O agente para de oferecer o Google. */
  needs_reconnect?: boolean;
  reconnect_since?: string | null;
}
export interface OAuthStateRow { id: string; elder_id: string; verifier: string; mode: "app_calendar" | "primary"; return_to: string; created_at: string }
/** A weekly insight a caregiver brought to an appointment ("to tell the doctor"). One per label. */
export interface AppointmentNote { label: string; text: string; caregiver_id: string; at: string }
export interface AppointmentRow { id: string; elder_id: string; title: string; starts_at: string; starts_at_utc: string; source_event_id: string | null; created_at: string; eve_sent: boolean; caregiver_notes?: AppointmentNote[] }
export interface ReminderRow { id: string; elder_id: string; text: string; remind_at: string; sent: boolean; source_event_id: string | null }
export interface TodoRow {
  id: string; elder_id: string; text: string; kind: string; done: boolean; source_event_id: string | null; created_at: string;
  /** Who took the task: one caregiver, the whole group ("asked in the group"), or nobody yet. */
  owner_kind?: "person" | "group" | null;
  owner_id?: string | null;
  owner_since?: string | null;
  /** How the caregiver got it: "panel" for the web app. */
  owner_via?: string | null;
  done_by?: string | null;
  done_at?: string | null;
}
/** One message of a conversation with the family agent: the caregiver's `text`, or the agent's `paragraphs`. */
export interface ConversationMessage { id: string; from: "user" | "agent"; at: string; text?: string; paragraphs?: string[]; /** A chart or other rich content that came with the agent's answer. */ blocks?: Block[] }
export interface ConversationRow { id: string; elder_id: string; caregiver_id: string; title: string; created_at: string; updated_at: string; messages: ConversationMessage[] }
export interface OutboxRow { id: string; elder_id: string; action_id: string | null; to_name: string; to_phone: string; text: string; status: string; provider_id: string | null; created_at: string }

const row = <T>(d: Document | null | undefined): T | undefined => {
  if (!d) return undefined;
  const { _id, ...rest } = d;
  return { id: _id, ...rest } as T;
};
const rows = <T>(ds: Document[]): T[] => ds.map((d) => row<T>(d)!);
const doc = (r: { id: string } & Record<string, unknown>): Document => {
  const { id, ...rest } = r;
  return { _id: id, ...rest } as Document;
};

export class Store {
  private c: Record<"elders" | "contacts" | "medications" | "utterances" | "events" | "actions" | "appointments" | "reminders" | "todo_items" | "outbox" | "geo_cache" | "integrations" | "oauth_states" | "profiles" | "conversations", Collection<Document>>;

  private directory?: PeopleDirectory;

  private constructor(private client: MongoClient | null, readonly db: Db, directory?: PeopleDirectory) {
    this.directory = directory;
    const n = (x: string) => db.collection(COLLECTION_PREFIX + x);
    this.c = {
      elders: n("elders"), contacts: n("contacts"), medications: n("medications"), utterances: n("utterances"), events: n("events"),
      actions: n("actions"), appointments: n("appointments"), reminders: n("reminders"), todo_items: n("todo_items"),
      outbox: n("outbox"), geo_cache: n("geo_cache"), integrations: n("integrations"), oauth_states: n("oauth_states"), profiles: n("profiles"), conversations: n("conversations"),
    };
  }

  /** Uses a database that is already open (the API shares the connection of mongoose; closing it stays with the API). */
  static async fromDb(db: Db, o: { directory?: PeopleDirectory } = {}): Promise<Store> {
    const s = new Store(null, db, o.directory);
    await s.init();
    return s;
  }

  /** onCommand: opcional, chamado a cada comando enviado ao Mongo (medir consultas por requisicao). */
  static async connect(uri: string, dbName = "nolie", o: { onCommand?: (name: string) => void } = {}): Promise<Store> {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000, monitorCommands: !!o.onCommand });
    if (o.onCommand) client.on("commandStarted", (e: { commandName: string }) => o.onCommand!(e.commandName));
    await client.connect();
    const s = new Store(client, client.db(dbName));
    await s.init();
    return s;
  }
  async close(): Promise<void> { await this.client?.close(); }
  async ping(): Promise<boolean> { try { await this.db.command({ ping: 1 }); return true; } catch { return false; } }

  private async init(): Promise<void> {
    const { c } = this;
    await Promise.all([
      c.actions.createIndex({ idempotency_key: 1 }, { unique: true }),
      c.actions.createIndex({ status: 1, execute_at: 1 }),
      c.actions.createIndex({ event_id: 1, seq: 1 }),
      c.actions.createIndex({ elder_id: 1, seq: -1 }),
      c.actions.createIndex({ check_token: 1 }, { sparse: true }),
      c.events.createIndex({ elder_id: 1, occurred_at: -1 }),
      c.events.createIndex({ utterance_id: 1 }),
      c.utterances.createIndex({ analysis_status: 1, seq: 1 }),
      c.contacts.createIndex({ elder_id: 1, checker_order: 1 }),
      c.medications.createIndex({ elder_id: 1 }),
      c.appointments.createIndex({ elder_id: 1, starts_at_utc: 1 }),
      c.reminders.createIndex({ sent: 1, remind_at: 1 }),
      c.todo_items.createIndex({ elder_id: 1, created_at: -1 }),
      c.outbox.createIndex({ elder_id: 1, created_at: -1 }),
      c.conversations.createIndex({ elder_id: 1, updated_at: -1 }),
    ]);
  }

  // ---------- idosos, contatos, remedios ----------
  /** Settings kept by this module (address override, doctors, autonomy, calendar) merged with the person that the API knows. */
  async getElder(id: string): Promise<ElderRow | undefined> {
    const settings = row<ElderRow>(await this.c.elders.findOne({ _id: id as never }));
    if (!this.directory) return settings;
    const p = await this.directory.person(id);
    if (!p) return undefined;
    return { id, name: p.name, age: p.age ?? null, address: settings?.address ?? p.address ?? null, city: settings?.city ?? null, state: settings?.state ?? null, postal_code: settings?.postal_code ?? null, doctors: settings?.doctors, autonomy: settings?.autonomy, google_calendar_id: settings?.google_calendar_id, meds_seeded: settings?.meds_seeded, doctors_seeded: settings?.doctors_seeded };
  }
  async insertElder(r: ElderRow) { await this.c.elders.insertOne(doc(r as never)); }
  async updateElder(id: string, patch: Partial<Pick<ElderRow, "name" | "address" | "city" | "state" | "postal_code" | "autonomy" | "google_calendar_id">>) { await this.c.elders.updateOne({ _id: id as never }, { $set: patch }, { upsert: true }); }
  async setMedsSeeded(elderId: string): Promise<void> { await this.c.elders.updateOne({ _id: elderId as never }, { $set: { meds_seeded: true } }, { upsert: true }); }
  async setDoctorsSeeded(elderId: string): Promise<void> { await this.c.elders.updateOne({ _id: elderId as never }, { $set: { doctors_seeded: true } }, { upsert: true }); }
  async addDoctor(elderId: string, d: Doctor) { await this.c.elders.updateOne({ _id: elderId as never }, { $push: { doctors: d } } as never, { upsert: true }); }
  async removeDoctor(elderId: string, doctorId: string): Promise<boolean> { return (await this.c.elders.updateOne({ _id: elderId as never }, { $pull: { doctors: { id: doctorId } } } as never)).modifiedCount === 1; }
  async updateDoctor(elderId: string, doctorId: string, patch: Partial<Pick<Doctor, "name" | "specialty" | "phone">>): Promise<Doctor | null> {
    const set: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) set[`doctors.$.${k}`] = v;
    if (!Object.keys(set).length) return ((await this.c.elders.findOne({ _id: elderId as never, "doctors.id": doctorId } as never)) as unknown as ElderRow | null)?.doctors?.find((d) => d.id === doctorId) ?? null;
    const r = (await this.c.elders.findOneAndUpdate({ _id: elderId as never, "doctors.id": doctorId } as never, { $set: set } as never, { returnDocument: "after" })) as unknown as ElderRow | null;
    return r?.doctors?.find((d) => d.id === doctorId) ?? null;
  }
  /** Who may be messaged: with a directory, only the caregivers that accepted WhatsApp (the same consent the fall alert uses). */
  async contactsOf(elderId: string): Promise<ContactRow[]> { if (this.directory) return (await this.directory.caregivers(elderId)).filter((c) => c.consents_whatsapp !== false); return rows<ContactRow>(await this.c.contacts.find({ elder_id: elderId }).sort({ checker_order: 1, _id: 1 }).toArray()); }
  async checkersOf(elderId: string) { return (await this.contactsOf(elderId)).filter((x) => x.is_checker); }
  async insertContact(r: ContactRow) { await this.c.contacts.insertOne(doc(r as never)); }
  async medsOf(elderId: string) { return rows<MedRow>(await this.c.medications.find({ elder_id: elderId }).sort({ _id: 1 }).toArray()); }
  async insertMed(r: MedRow) { await this.c.medications.insertOne(doc(r as never)); }
  /** Applies a change; the alias the speech is matched against always follows the name and the purpose. */
  async updateMed(elderId: string, id: string, patch: Partial<Pick<MedRow, "name" | "dose" | "purpose" | "stock_status">>): Promise<MedRow | null> {
    const cur = row<MedRow>(await this.c.medications.findOne({ _id: id as never, elder_id: elderId }));
    if (!cur) return null;
    const changes = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as typeof patch;
    // Nothing to change: no write (MongoDB before 5.0 refuses an empty $set).
    if (!Object.keys(changes).length) return cur;
    const next: MedRow = { ...cur, ...changes };
    const set: Partial<MedRow> = { ...changes };
    if ("name" in changes || "purpose" in changes) set.alias = next.alias = autoAlias(next.purpose, next.name);
    await this.c.medications.updateOne({ _id: id as never }, { $set: set });
    return next;
  }
  /** Fills the purpose only where the field does not exist (old databases); a purpose the family cleared (null) stays. */
  async fillMedPurpose(elderId: string, id: string, purpose: string): Promise<void> { await this.c.medications.updateOne({ _id: id as never, elder_id: elderId, purpose: { $exists: false } }, { $set: { purpose } }); }
  async deleteMed(elderId: string, id: string): Promise<boolean> { return (await this.c.medications.deleteOne({ _id: id as never, elder_id: elderId })).deletedCount === 1; }

  // ---------- falas e eventos ----------
  async insertUtterance(r: Omit<UtteranceRow, "seq" | "analysis_started_at" | "result" | "error">) {
    await this.c.utterances.insertOne(doc({ ...r, seq: seq(), analysis_started_at: r.analysis_status === "running" ? new Date().toISOString() : null, result: null, error: null } as never));
  }
  /** The most recent phrases heard (newest first), whatever the analysis made of them. */
  async utterancesOf(elderId: string, limit: number) { return rows<UtteranceRow>(await this.c.utterances.find({ elder_id: elderId }).sort({ seq: -1 }).limit(limit).toArray()); }
  async getUtterance(id: string) { return row<UtteranceRow>(await this.c.utterances.findOne({ _id: id as never })); }
  /**
   * Pega a proxima fala a analisar (atomico: so um processo ganha). Uma fala que CORRIGE outra espera
   * a analise da corrigida terminar, para conseguir invalidar os eventos dela.
   */
  async claimNextAnalysis(): Promise<UtteranceRow | undefined> {
    const cands = rows<UtteranceRow>(await this.c.utterances.find({ analysis_status: "pending" }).sort({ seq: 1 }).limit(25).toArray());
    for (const u of cands) {
      if (u.corrects_utterance_id) {
        const target = await this.getUtterance(u.corrects_utterance_id);
        if (target && (target.analysis_status === "pending" || target.analysis_status === "running")) continue;
      }
      const got = await this.c.utterances.findOneAndUpdate({ _id: u.id as never, analysis_status: "pending" }, { $set: { analysis_status: "running", analysis_started_at: new Date().toISOString() } }, { returnDocument: "after" });
      if (got) return row<UtteranceRow>(got);
    }
    return undefined;
  }
  async finishAnalysis(id: string, status: "done" | "failed", v: { result?: unknown; error?: string }) {
    await this.c.utterances.updateOne({ _id: id as never }, { $set: { analysis_status: status, result: v.result ?? null, error: v.error ?? null } });
  }
  /** Analises presas em "running" (processo caiu) voltam para a fila depois do prazo. */
  async recoverStuckAnalyses(olderThanIso: string): Promise<number> {
    return (await this.c.utterances.updateMany({ analysis_status: "running", analysis_started_at: { $lte: olderThanIso } }, { $set: { analysis_status: "pending" } })).modifiedCount;
  }
  async insertEvent(r: Omit<EventRow, "seq">) { await this.c.events.insertOne(doc({ held: false, ...r, seq: seq() } as never)); }
  async getEvent(id: string) { return row<EventRow>(await this.c.events.findOne({ _id: id as never })); }
  /** Atualiza campos de `details` (ex.: o remedio identificado pelo cuidador). */
  async setEventPlan(id: string, plan: unknown) { await this.c.events.updateOne({ _id: id as never }, { $set: { plan } }); }
  async setEventDetails(id: string, patch: Record<string, unknown>) {
    const $set: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch)) $set[`details.${k}`] = v;
    await this.c.events.updateOne({ _id: id as never }, { $set });
  }
  async eventsOfUtterance(utteranceId: string) { return rows<EventRow>(await this.c.events.find({ utterance_id: utteranceId }).toArray()); }
  /** Single winner: moves a still-pending event to `status` (and writes `details` in the same update). False when someone else got there first. */
  async claimPendingEvent(id: string, status: string, details: Record<string, unknown> = {}): Promise<boolean> {
    const $set: Record<string, unknown> = { status };
    for (const [k, v] of Object.entries(details)) $set[`details.${k}`] = v;
    return (await this.c.events.updateOne({ _id: id as never, status: "pending" }, { $set })).modifiedCount === 1;
  }
  /** Undo of a claim whose follow-up failed: back to pending, only if still confirmed and its actions are still held. */
  async revertClaimedToPending(id: string): Promise<boolean> {
    if (!(await this.c.actions.countDocuments({ event_id: id, status: "needs_confirmation" }))) return false;
    return (await this.c.events.updateOne({ _id: id as never, status: "confirmed" }, { $set: { status: "pending" } })).modifiedCount === 1;
  }
  async setEventStatus(id: string, status: string, exceptRejected = false): Promise<boolean> {
    const r = await this.c.events.updateOne(exceptRejected ? { _id: id as never, status: { $ne: "rejected" } } : { _id: id as never }, { $set: { status } });
    return r.matchedCount > 0;
  }
  async eventsOf(elderId: string, limit: number) {
    return rows<EventRow>(await this.c.events.find({ elder_id: elderId, status: { $ne: "rejected" } }).sort({ occurred_at: -1, seq: -1 }).limit(limit).toArray());
  }
  /** Eventos em uma faixa de datas (usa o indice idoso+data). Evita ler o historico inteiro. */
  async eventsBetween(elderId: string, fromIso: string, toIso: string) {
    return rows<EventRow>(await this.c.events.find({ elder_id: elderId, status: { $ne: "rejected" }, occurred_at: { $gte: fromIso, $lte: toIso } }).sort({ occurred_at: 1, seq: 1 }).toArray());
  }
  async eventsAsc(elderId: string) {
    return rows<EventRow>(await this.c.events.find({ elder_id: elderId, status: { $ne: "rejected" } }).sort({ occurred_at: 1, seq: 1 }).toArray());
  }

  // ---------- acoes ----------
  /** false se a chave de idempotencia ja existe (nao duplica). */
  async insertAction(r: Omit<ActionRow, "seq" | "attempts" | "result" | "error" | "reminded_at" | "reason" | "stop_on_failure" | "needs_caregiver" | "params"> & Partial<Pick<ActionRow, "reason" | "stop_on_failure" | "needs_caregiver" | "params">>): Promise<boolean> {
    try {
      await this.c.actions.insertOne(doc({ reason: null, stop_on_failure: false, needs_caregiver: false, params: null, ...r, attempts: 0, result: null, error: null, reminded_at: null, seq: seq() } as never));
      return true;
    } catch (e) {
      if ((e as { code?: number }).code === 11000) return false;
      throw e;
    }
  }
  async getAction(id: string) { return row<ActionRow>(await this.c.actions.findOne({ _id: id as never })); }
  async actionsOfEvent(eventId: string) { return rows<ActionRow>(await this.c.actions.find({ event_id: eventId }).sort({ seq: 1 }).toArray()); }
  /** Acoes de varios eventos em UMA consulta (evita N+1). */
  async actionsOfEvents(eventIds: string[]) {
    if (!eventIds.length) return [];
    return rows<ActionRow>(await this.c.actions.find({ event_id: { $in: eventIds } }).sort({ seq: 1 }).toArray());
  }
  async actionsByIds(elderId: string, ids: string[]) {
    if (!ids.length) return [];
    return rows<ActionRow>(await this.c.actions.find({ elder_id: elderId, _id: { $in: ids as never[] } }).sort({ seq: -1 }).toArray());
  }
  async actionsOfElder(elderId: string, limit = 200) { return rows<ActionRow>(await this.c.actions.find({ elder_id: elderId }).sort({ seq: -1 }).limit(limit).toArray()); }
  async actionByToken(token: string) { return row<ActionRow>(await this.c.actions.findOne({ check_token: token })); }
  async failedAction(id: string) { return row<ActionRow>(await this.c.actions.findOne({ _id: id as never, status: "failed" })); }
  async claimFailedAction(id: string): Promise<boolean> { return (await this.c.actions.updateOne({ _id: id as never, status: "failed" }, { $set: { status: "running", running_since: new Date().toISOString() } })).modifiedCount === 1; }
  async doneActionOfKind(eventId: string, kind: string) { return row<ActionRow>(await this.c.actions.findOne({ event_id: eventId, kind, status: "done" })); }

  /** Reivindica pending -> running de forma atomica. So um processo ganha. */
  async claimAction(id: string): Promise<boolean> {
    return (await this.c.actions.updateOne({ _id: id as never, status: "pending" }, { $set: { status: "running", running_since: new Date().toISOString() } })).modifiedCount === 1;
  }
  /** The step really starts now (it may have been claimed earlier, waiting for the rest of its report). */
  async markStarted(id: string) { await this.c.actions.updateOne({ _id: id as never, status: "running" }, { $set: { running_since: new Date().toISOString() } }); }
  async finishAction(id: string, status: "done" | "failed", v: { result?: unknown; error?: string }) {
    await this.c.actions.updateOne({ _id: id as never }, { $set: { status, result: v.result ?? null, error: v.error ?? null, finished_at: new Date().toISOString() } });
  }
  /** Merges fields into the stored result of an action (e.g. a later pharmacy search). */
  async mergeActionResult(id: string, patch: Record<string, unknown>) {
    const $set = Object.fromEntries(Object.entries(patch).map(([k, v]) => [`result.${k}`, v]));
    await this.c.actions.updateOne({ _id: id as never }, { $set });
  }
  async bumpAttempts(id: string) { await this.c.actions.updateOne({ _id: id as never }, { $inc: { attempts: 1 } }); }

  /** Acoes vencidas e prontas: evento nao rejeitado e nenhuma outra acao do evento em execucao. */
  async findDueActions(nowIso: string): Promise<ActionRow[]> {
    const cands = await this.c.actions.find({ status: "pending", execute_at: { $ne: null, $lte: nowIso } }).sort({ seq: 1 }).toArray();
    if (!cands.length) return [];
    const evIds = [...new Set(cands.map((a) => a.event_id as string))];
    const rejected = new Set((await this.c.events.find({ _id: { $in: evIds as never[] }, status: "rejected" }).project({ _id: 1 }).toArray()).map((e) => e._id as unknown as string));
    const running = new Set((await this.c.actions.distinct("event_id", { status: "running", event_id: { $in: evIds } })) as string[]);
    return rows<ActionRow>(cands.filter((a) => !rejected.has(a.event_id) && !running.has(a.event_id)));
  }
  /**
   * Devolve a fila acoes presas em "running" ha mais de `olderThanIso` (processo que caiu no meio).
   * O limite evita que um worker recem-iniciado roube acoes que outro worker vivo esta executando.
   */
  async recoverStuckActions(olderThanIso: string): Promise<number> {
    return (await this.c.actions.updateMany({ status: "running", $or: [{ running_since: { $lte: olderThanIso } }, { running_since: { $exists: false } }] }, { $set: { status: "pending" } })).modifiedCount;
  }

  async cancelActionsOfEvent(eventId: string, statuses: string[]) { await this.c.actions.updateMany({ event_id: eventId, status: { $in: statuses } }, { $set: { status: "cancelled" } }); }
  async cancelCheckerRequests(eventId: string) { await this.c.actions.updateMany({ event_id: eventId, kind: "checker_request", status: "pending" }, { $set: { status: "cancelled" } }); }
  async cancelAction(id: string, statuses: string[]): Promise<boolean> { return (await this.c.actions.updateOne({ _id: id as never, status: { $in: statuses } }, { $set: { status: "cancelled" } })).modifiedCount === 1; }
  /** "Certo": libera as acoes retidas/pendentes do evento para rodar agora. */
  async releaseEventActions(eventId: string, executeAt: string, fromChecker = true) {
    // passos que exigem o CUIDADOR (ex.: mensagem a um medico) nao sao liberados pelo "Certo" do idoso
    const guard = fromChecker ? {} : { needs_caregiver: { $ne: true } };
    await this.c.actions.updateMany({ event_id: eventId, status: { $in: ["pending", "needs_confirmation"] }, kind: { $ne: "checker_request" }, ...guard }, { $set: { status: "pending", execute_at: executeAt } });
  }
  /** Passos ja reivindicados (running) que serao descartados porque um passo anterior mandou parar. */
  async cancelClaimed(ids: string[]) {
    if (ids.length) await this.c.actions.updateMany({ _id: { $in: ids as never[] }, status: "running" }, { $set: { status: "cancelled" } });
  }
  /** Falha de um passo "stop_on_failure": cancela os passos seguintes do mesmo relato. */
  async cancelLaterActions(eventId: string, afterSeq: number) {
    await this.c.actions.updateMany({ event_id: eventId, seq: { $gt: afterSeq }, status: { $in: ["pending", "needs_confirmation"] }, kind: { $ne: "checker_request" } }, { $set: { status: "cancelled" } });
  }
  /** Conferencias que o cuidador ainda nao respondeu depois de `olderThanIso`. */
  async staleCheckerRequests(olderThanIso: string): Promise<ActionRow[]> {
    const cands = rows<ActionRow>(await this.c.actions.find({ kind: "checker_request", status: "done", reminded_at: null, created_at: { $lte: olderThanIso } }).toArray());
    const out: ActionRow[] = [];
    for (const a of cands) {
      const ev = await this.getEvent(a.event_id);
      if (!ev || ev.status !== "pending") continue; // ja confirmado ou rejeitado
      if (await this.c.actions.countDocuments({ event_id: a.event_id, status: "needs_confirmation" })) out.push(a);
    }
    return out;
  }
  async claimCheckerReminder(id: string, nowIso: string): Promise<boolean> {
    return (await this.c.actions.updateOne({ _id: id as never, reminded_at: null }, { $set: { reminded_at: nowIso } })).modifiedCount === 1;
  }

  // ---------- agenda, lembretes, tarefas, mensagens ----------
  async insertAppointment(r: Omit<AppointmentRow, "starts_at_utc" | "eve_sent">) {
    await this.c.appointments.insertOne(doc({ ...r, starts_at_utc: new Date(r.starts_at).toISOString(), eve_sent: false } as never));
  }
  async appointmentsFrom(elderId: string, fromUtcIso: string) { return rows<AppointmentRow>(await this.c.appointments.find({ elder_id: elderId, starts_at_utc: { $gte: fromUtcIso } }).sort({ starts_at_utc: 1 }).toArray()); }
  async getAppointment(id: string) { return row<AppointmentRow>(await this.c.appointments.findOne({ _id: id as never })); }
  /** Adds the note unless one with the same label is already there. Returns whether it was added. */
  async addAppointmentNote(id: string, note: AppointmentNote): Promise<boolean> {
    return (await this.c.appointments.updateOne({ _id: id as never, "caregiver_notes.label": { $ne: note.label } }, { $push: { caregiver_notes: note } } as never)).modifiedCount === 1;
  }
  /** Names of every caregiver of the person (also those who get no WhatsApp message), by id. */
  async caregiverNames(elderId: string): Promise<Map<string, string>> {
    const people = this.directory ? await this.directory.caregivers(elderId) : await this.contactsOf(elderId);
    return new Map(people.map((c) => [c.id, c.name]));
  }
  async appointmentsOf(elderId: string) { return rows<AppointmentRow>(await this.c.appointments.find({ elder_id: elderId }).sort({ starts_at_utc: 1 }).toArray()); }
  async previousAppointment(elderId: string, beforeUtcIso: string) { return row<AppointmentRow>(await this.c.appointments.find({ elder_id: elderId, starts_at_utc: { $lt: beforeUtcIso } }).sort({ starts_at_utc: -1 }).limit(1).next()); }
  /** Consultas nas proximas horas cujo aviso de vespera ainda nao saiu. */
  async appointmentsDueEve(nowUtcIso: string, untilUtcIso: string) { return rows<AppointmentRow>(await this.c.appointments.find({ eve_sent: false, starts_at_utc: { $gt: nowUtcIso, $lte: untilUtcIso } }).toArray()); }
  async claimAppointmentEve(id: string): Promise<boolean> { return (await this.c.appointments.updateOne({ _id: id as never, eve_sent: false }, { $set: { eve_sent: true } })).modifiedCount === 1; }

  async insertReminder(r: Omit<ReminderRow, "sent">) { await this.c.reminders.insertOne(doc({ ...r, sent: false } as never)); }
  async remindersOf(elderId: string) { return rows<ReminderRow>(await this.c.reminders.find({ elder_id: elderId }).sort({ remind_at: 1 }).toArray()); }
  async dueReminders(nowIso: string) { return rows<ReminderRow>(await this.c.reminders.find({ sent: false, remind_at: { $lte: nowIso } }).toArray()); }
  async claimReminder(id: string): Promise<boolean> { return (await this.c.reminders.updateOne({ _id: id as never, sent: false }, { $set: { sent: true } })).modifiedCount === 1; }

  /** Extra profile data of a caregiver that the incident side does not keep (today: the e-mail). */
  async getProfileExtra(caregiverId: string): Promise<{ email: string | null }> {
    const d = await this.c.profiles.findOne({ _id: caregiverId as never });
    return { email: typeof d?.email === "string" ? d.email : null };
  }
  async saveProfileExtra(caregiverId: string, extra: { email: string | null }): Promise<void> {
    await this.c.profiles.updateOne({ _id: caregiverId as never }, { $set: { email: extra.email } }, { upsert: true });
  }
  async getTodo(id: string) { return row<TodoRow>(await this.c.todo_items.findOne({ _id: id as never })); }
  /** Returns false when the task does not exist. */
  async patchTodo(id: string, patch: Partial<Omit<TodoRow, "id">>): Promise<boolean> { return (await this.c.todo_items.updateOne({ _id: id as never }, { $set: patch })).matchedCount === 1; }
  async insertTodo(r: Omit<TodoRow, "done">) { await this.c.todo_items.insertOne(doc({ ...r, done: false } as never)); }
  /** Open tasks this caregiver had go back to nobody (they left the family). Returns how many. */
  async unassignTasksOf(elderId: string, caregiverId: string): Promise<number> {
    const r = await this.c.todo_items.updateMany({ elder_id: elderId, done: false, owner_kind: "person", owner_id: caregiverId }, { $set: { owner_kind: null, owner_id: null, owner_since: null, owner_via: null } });
    return r.modifiedCount;
  }
  async todosOf(elderId: string, limit = 100) { return rows<TodoRow>(await this.c.todo_items.find({ elder_id: elderId }).sort({ created_at: -1, _id: -1 }).limit(limit).toArray()); }

  // ---------- conversations with the family agent ----------
  async insertConversation(r: ConversationRow) { await this.c.conversations.insertOne(doc(r as never)); }
  async getConversation(elderId: string, id: string) { return row<ConversationRow>(await this.c.conversations.findOne({ _id: id as never, elder_id: elderId })); }
  async conversationsOf(elderId: string) { return rows<ConversationRow>(await this.c.conversations.find({ elder_id: elderId }).sort({ updated_at: -1, _id: -1 }).toArray()); }
  async appendConversationMessages(elderId: string, id: string, messages: ConversationMessage[], set: { updated_at: string; title?: string }): Promise<boolean> {
    return (await this.c.conversations.updateOne({ _id: id as never, elder_id: elderId }, { $push: { messages: { $each: messages } }, $set: set } as never)).matchedCount === 1;
  }
  async deleteConversation(elderId: string, id: string): Promise<boolean> { return (await this.c.conversations.deleteOne({ _id: id as never, elder_id: elderId })).deletedCount === 1; }

  async insertOutbox(r: Omit<OutboxRow, "provider_id">) { await this.c.outbox.insertOne(doc({ ...r, provider_id: null } as never)); }
  async updateOutbox(id: string, status: string, providerId: string | null) { await this.c.outbox.updateOne({ _id: id as never }, { $set: { status, provider_id: providerId } }); }
  async outboxOf(elderId: string, limit = 50) { return rows<OutboxRow>(await this.c.outbox.find({ elder_id: elderId }).sort({ created_at: -1, _id: -1 }).limit(limit).toArray()); }

  // ---------- integracoes (credenciais criptografadas) ----------
  async getGoogleIntegration(elderId: string) { return row<GoogleIntegrationRow>(await this.c.integrations.findOne({ _id: `${elderId}:google` as never })); }
  async saveGoogleIntegration(r: Omit<GoogleIntegrationRow, "id">) {
    await this.c.integrations.replaceOne({ _id: `${r.elder_id}:google` as never }, { sealed: r.sealed, elder_id: r.elder_id, calendar_id: r.calendar_id, client_email: r.client_email, calendar_summary: r.calendar_summary, verified_at: r.verified_at, updated_at: r.updated_at, mode: r.mode ?? "service_account", account_email: r.account_email ?? null, oauth_mode: r.oauth_mode ?? null, connected_at: r.connected_at ?? null, needs_reconnect: false, reconnect_since: null } as never, { upsert: true });
  }
  /** Marca "precisa reconectar" (so a primeira vez grava a data). */
  async markGoogleNeedsReconnect(elderId: string, at: string) {
    await this.c.integrations.updateOne({ _id: `${elderId}:google` as never, needs_reconnect: { $ne: true } } as never, { $set: { needs_reconnect: true, reconnect_since: at } } as never);
  }
  /** Estado do OAuth: uso unico e validade de 10 min (protege contra CSRF e repeticao). */
  async saveOAuthState(r: OAuthStateRow) {
    await this.c.oauth_states.deleteMany({ created_at: { $lt: new Date(Date.now() - 3600_000).toISOString() } }); // limpeza
    await this.c.oauth_states.insertOne(doc(r as never));
  }
  async consumeOAuthState(id: string, nowMs: number, maxAgeMs = 600_000): Promise<OAuthStateRow | null> {
    const d = await this.c.oauth_states.findOneAndDelete({ _id: id as never });
    if (!d) return null;
    const r = row<OAuthStateRow>(d)!;
    return nowMs - Date.parse(r.created_at) > maxAgeMs ? null : r;
  }
  async deleteGoogleIntegration(elderId: string): Promise<boolean> { return (await this.c.integrations.deleteOne({ _id: `${elderId}:google` as never })).deletedCount === 1; }

  // ---------- cache de geocodificacao e utilidades ----------
  async getGeo(key: string) { return (await this.c.geo_cache.findOne({ _id: key as never })) as { lat: number; lon: number } | null; }
  async putGeo(key: string, lat: number, lon: number, createdAt: string) { await this.c.geo_cache.replaceOne({ _id: key as never }, { lat, lon, created_at: createdAt } as never, { upsert: true }); }

  /** So desenvolvimento: apaga relatos, acoes e derivados do idoso (cadastros ficam). */
  async deleteElderData(elderId: string) {
    for (const k of ["actions", "events", "utterances", "todo_items", "reminders", "appointments", "outbox"] as const) await this.c[k].deleteMany({ elder_id: elderId });
  }
  /**
   * Evaluator mode, when a demo person is retired: removes everything this module keeps about the elder (the
   * settings document, whose doctors carry the evaluator's phone, the address, city and seeded marks; what was
   * heard and everything derived from it; conversations; Google; the geocoded home) and the profile extras of its
   * caregivers.
   */
  async retireElder(elderId: string, caregiverIds: string[] = []): Promise<void> {
    // The geocoded home (the address text is the cache key), read before the settings that hold it are gone:
    // both the module's own address and the one merged from the incident side.
    const homes = [row<ElderRow>(await this.c.elders.findOne({ _id: elderId as never })), await this.getElder(elderId)];
    const geoKeys = [...new Set(homes.filter((h) => h?.address && h.city).map((h) => geoCacheKey(h!.address!, h!.city!)))];
    if (geoKeys.length) await this.c.geo_cache.deleteMany({ _id: { $in: geoKeys as never[] } });
    for (const k of ["actions", "events", "utterances", "todo_items", "reminders", "appointments", "outbox", "medications", "contacts", "conversations", "integrations", "oauth_states"] as const) {
      await this.c[k].deleteMany({ elder_id: elderId });
    }
    if (caregiverIds.length) await this.c.profiles.deleteMany({ _id: { $in: caregiverIds as never[] } });
    // Last: a retry after a crash still finds nothing else left behind.
    await this.c.elders.deleteOne({ _id: elderId as never });
  }
  async count(name: keyof Store["c"], filter: Document = {}) { return this.c[name].countDocuments(filter); }
}

// ---------- dados de demonstracao (100% sinteticos; telefones ficticios) ----------
export const DEMO_ELDER_ID = "elder_jose";
export async function seedDemo(s: Store): Promise<void> {
  if (await s.getElder(DEMO_ELDER_ID)) return;
  await s.insertElder({ id: DEMO_ELDER_ID, name: "Seu José", age: 78, address: "Rua das Acácias, 120", city: "São Paulo" });
  await s.insertContact({ id: "ct_maria", elder_id: DEMO_ELDER_ID, name: "Maria", phone: "+5500000000001", role: "dependent", is_checker: true, checker_order: 1 });
  await s.insertContact({ id: "ct_pedro", elder_id: DEMO_ELDER_ID, name: "Pedro", phone: "+5500000000002", role: "dependent", is_checker: true, checker_order: 2 });
  await s.insertContact({ id: "ct_ana", elder_id: DEMO_ELDER_ID, name: "Ana", phone: "+5500000000003", role: "companion", is_checker: false, checker_order: 0 });
  await s.insertMed({ id: "md_pressao", elder_id: DEMO_ELDER_ID, alias: "o da pressão", name: "Losartana", dose: "50 mg", purpose: "pressão", stock_status: "ok" });
  await s.insertMed({ id: "md_diabetes", elder_id: DEMO_ELDER_ID, alias: "o da diabetes", name: "Metformina", dose: "850 mg", purpose: "diabetes", stock_status: "ok" });
}
