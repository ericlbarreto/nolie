import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { bearerAuthorizer } from "../routes/authorize.js";
import type { AppointmentRow, PeopleDirectory } from "../voice/store.js";
import type { ConsultationNote } from "./data.js";
import type { AgentStore } from "./store.js";

/** A note belongs to the nearest appointment starting within this long of it. */
export const LINK_WINDOW_MS = 12 * 3600_000;
/** The audio of one consultation: about 5 minutes of 16 kHz WAV is 10 MB; compressed audio is far smaller. */
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

/** Fills `appointmentTitle` with the title of the nearest appointment within 12 hours of each note, else null. */
export function linkAppointments(notes: ConsultationNote[], appointments: Pick<AppointmentRow, "title" | "starts_at_utc">[]): ConsultationNote[] {
  return notes.map((n) => {
    const at = Date.parse(n.at);
    let best: { title: string; gap: number } | undefined;
    for (const a of appointments) {
      const gap = Math.abs(Date.parse(a.starts_at_utc) - at);
      if (gap <= LINK_WINDOW_MS && (!best || gap < best.gap)) best = { title: a.title, gap };
    }
    return { ...n, appointmentTitle: best?.title ?? null };
  });
}

const Who = z.object({ caregiver_id: z.string().min(1) });
const Upload = Who.extend({ consent: z.string().optional() });

export interface ConsultationRoutesOptions {
  store: AgentStore;
  directory: PeopleDirectory;
  /** The speech-to-text the WhatsApp voice notes use. */
  transcribe: (audio: Buffer, mime: string) => Promise<string>;
  /** The person's appointments from a moment on; titles are linked to the notes. Absent = no title. */
  appointmentsFrom?: (personId: string, fromIso: string) => Promise<AppointmentRow[]>;
  demoToken?: string;
  now?: () => Date;
}

/**
 * Recording a consultation from the web: the audio is the request body, it is transcribed in memory and only the
 * text is kept. Without consent nothing is read, transcribed or stored.
 */
export function registerConsultationRoutes(app: FastifyInstance, o: ConsultationRoutesOptions): void {
  const authorized = bearerAuthorizer(o.demoToken);
  const now = o.now ?? (() => new Date());
  app.register(async (scope) => {
    // Scoped: the audio parser exists only here, so the rest of the API keeps its JSON parser.
    scope.addContentTypeParser(/^audio\//, { parseAs: "buffer", bodyLimit: MAX_AUDIO_BYTES }, (_req, body, done) => done(null, body));
    scope.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
      if (err instanceof z.ZodError) return reply.code(400).send({ error: "invalid_request", issues: err.issues });
      return reply.code(err.statusCode ?? 500).send({ error: err.statusCode && err.statusCode < 500 ? err.message : "internal_error" });
    });
    scope.addHook("onRequest", async (req, reply) => { if (req.method !== "OPTIONS" && !authorized(req)) return reply.code(401).send({ error: "unauthorized" }); });
    const member = async (personId: string, caregiverId: string) => (await o.directory.caregivers(personId)).some((c) => c.id === caregiverId);
    const titled = async (personId: string, notes: ConsultationNote[]) => {
      if (!o.appointmentsFrom || !notes.length) return notes;
      const first = Math.min(...notes.map((n) => Date.parse(n.at)));
      return linkAppointments(notes, await o.appointmentsFrom(personId, new Date(first - LINK_WINDOW_MS).toISOString()));
    };

    scope.post<{ Params: { personId: string }; Querystring: unknown }>("/api/persons/:personId/consultations", async (req, reply) => {
      const q = Upload.parse(req.query);
      if (!(await member(req.params.personId, q.caregiver_id))) return reply.code(400).send({ error: "unknown_caregiver" });
      if (q.consent !== "1") return reply.code(400).send({ error: "consent_required" });
      const audio = Buffer.isBuffer(req.body) ? req.body : null;
      if (!audio || audio.length === 0) return reply.code(400).send({ error: "audio_required" });
      const mime = String(req.headers["content-type"] ?? "audio/wav").split(";")[0]!.trim();
      const transcript = (await o.transcribe(audio, mime)).trim();
      if (!transcript) return reply.code(422).send({ error: "no_speech" });
      const { id } = await o.store.saveConsultation({ personId: req.params.personId, caregiverId: q.caregiver_id, transcript, at: now() });
      return reply.code(201).send({ id, length: transcript.length });
    });

    scope.get<{ Params: { personId: string }; Querystring: unknown }>("/api/persons/:personId/consultations", async (req, reply) => {
      const { caregiver_id } = Who.parse(req.query);
      if (!(await member(req.params.personId, caregiver_id))) return reply.code(400).send({ error: "unknown_caregiver" });
      const notes = await titled(req.params.personId, await o.store.consultationsSince(req.params.personId, new Date(0).toISOString()));
      return { consultations: notes.map((n) => ({ id: n.id, at: n.at, title: n.appointmentTitle, length: n.transcript.length })).reverse() };
    });

    scope.delete<{ Params: { personId: string; cid: string }; Querystring: unknown }>("/api/persons/:personId/consultations/:cid", async (req, reply) => {
      const { caregiver_id } = Who.parse(req.query);
      if (!(await member(req.params.personId, caregiver_id))) return reply.code(400).send({ error: "unknown_caregiver" });
      if (!(await o.store.deleteConsultation(req.params.personId, req.params.cid))) return reply.code(404).send({ error: "not_found" });
      return { ok: true };
    });
  });
}
