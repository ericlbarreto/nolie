import type { DeviceEvent } from "@nolie/shared";
import { applyCaregiverAction, applyDeviceEvent } from "../alerts/incident/state-machine.js";
import type { Repository } from "../db/repository.js";
import type { Incident, NewIncident, Resolution } from "../db/types.js";
import type { ActionKind, EventType } from "../voice/contract.js";
import { shortWhen } from "../voice/datetime.js";
import { VOICE_PREFIX } from "../voice/paths.js";
import { newId, type MedRow, type Store } from "../voice/store.js";
import { friendlyAlias } from "../voice/text.js";

/**
 * Evaluator mode: the week a new evaluator's Seu José already lived before the signup, so the Painel diary, its week
 * strip and the Insights screen open filled and every item opens its normal detail. Synthetic, like everything in the
 * demo (the footer "Dados sintéticos. Não substitui o 192." covers it; no extra badge, rule D14).
 *
 * The LLM pipeline is never called at signup: the same documents the active listening and the incident side write
 * are written directly, through the stores' own insert methods, already in their final state (every action done,
 * nothing pending, nothing held, the fall resolved). So no worker, conductor or proactive pass has anything to
 * send about them:
 * - no action is `pending` or `needs_confirmation` (the worker runs only due pending actions; no caregiver check);
 * - no reminder row and no outbox row (nothing was sent);
 * - the appointment is marked as already announced (`eve_sent`), so the eve reminder never goes out;
 * - the medicine-out task is done (the proactive "medicine pending" nudge reads open tasks only);
 * - each symptom or pain label appears at most twice (the proactive "recurring" nudge needs three);
 * - the fall is resolved, with no escalation timer left.
 * The family WhatsApp step a real medicine message would have is left out on purpose: it would claim a message the
 * evaluator never got. Without it the server says "Registrado." or "Agente criou uma tarefa.", which is true here.
 *
 * Edit the copy below freely: every quote must stay a literal piece of its transcript, and the shapes are checked by
 * test/onboarding/seed-history.test.ts.
 */

/** One recado: what Seu José said, when, what was understood and what the agent already did with it. */
export interface SeedRecado {
  /** Days before the signup's São Paulo date (1 = yesterday). */
  daysAgo: number;
  /** São Paulo time, "HH:MM". */
  time: string;
  /** Everything that was heard. `{dia}` is replaced by the day of the month of `appointment`. */
  transcript: string;
  /** The literal part of the transcript this recado is about (what the diary shows). Same `{dia}` rule. */
  quote: string;
  type: EventType;
  /** What the extraction wrote, besides the medicine (body part, symptom, exam, specialty, when...). */
  details?: Record<string, string>;
  /**
   * The registered medicine he meant. `by: "name"`: he said its name; `by: "purpose"`: he described it ("o remédio da
   * pressão") and the purpose the family registered picked it.
   */
  medication?: { name: string; by: "name" | "purpose" };
  /** A task the agent created. `doneAt`: the owner marked it done that same day at this time (São Paulo). */
  task?: { kind: "buy_medication" | "schedule_exam"; doneAt?: string };
  /** The agent put it in the Nolie agenda: `inDays` after the signup's São Paulo date, at `time`. */
  appointment?: { inDays: number; time: string };
}

/** Seu José's week, oldest first. Each symptom or pain label at most twice (see above). */
export const SEED_RECADOS: SeedRecado[] = [
  {
    daysAgo: 6, time: "09:10", type: "appointment",
    transcript: "A consulta com a doutora Helena, a cardiologista, ficou para o dia {dia}, às duas da tarde.",
    quote: "A consulta com a doutora Helena, a cardiologista, ficou para o dia {dia}, às duas da tarde.",
    details: { specialty: "cardiologista", when_text: "dia {dia}, às duas da tarde" },
    appointment: { inDays: 4, time: "14:00" },
  },
  {
    daysAgo: 6, time: "19:30", type: "pain",
    transcript: "Tô com uma dor no joelho quando subo a escada.",
    quote: "Tô com uma dor no joelho quando subo a escada.",
    details: { body_part: "joelho" },
  },
  {
    daysAgo: 5, time: "08:50", type: "medication_missed",
    transcript: "Hoje de manhã esqueci de tomar a Losartana.",
    quote: "Hoje de manhã esqueci de tomar a Losartana.",
    medication: { name: "Losartana", by: "name" },
  },
  {
    daysAgo: 5, time: "16:00", type: "symptom",
    transcript: "Fui na feira a pé e voltei muito cansado.",
    quote: "Fui na feira a pé e voltei muito cansado.",
    details: { symptom: "cansaço" },
  },
  {
    daysAgo: 4, time: "07:40", type: "symptom",
    transcript: "Levantei da cama e fiquei meio tonto.",
    quote: "Levantei da cama e fiquei meio tonto.",
    details: { symptom: "tontura" },
  },
  {
    daysAgo: 4, time: "10:20", type: "pain",
    transcript: "O joelho tá doendo de novo, mais na hora de levantar da cadeira.",
    quote: "O joelho tá doendo de novo, mais na hora de levantar da cadeira.",
    details: { body_part: "joelho" },
  },
  {
    daysAgo: 3, time: "20:15", type: "medication_missed",
    transcript: "Acho que pulei o remédio da pressão hoje, não lembro de ter tomado.",
    quote: "Acho que pulei o remédio da pressão hoje, não lembro de ter tomado.",
    medication: { name: "Losartana", by: "purpose" },
  },
  {
    daysAgo: 2, time: "07:45", type: "symptom",
    transcript: "Dormi mal essa noite, acordei várias vezes.",
    quote: "Dormi mal essa noite, acordei várias vezes.",
    details: { symptom: "sono ruim" },
  },
  {
    daysAgo: 2, time: "17:30", type: "question_for_doctor",
    transcript: "Quero perguntar pra doutora Helena se posso tomar a Losartana à noite.",
    quote: "Quero perguntar pra doutora Helena se posso tomar a Losartana à noite.",
  },
  // Yesterday: one recado of each kind (and the fall below).
  {
    daysAgo: 1, time: "08:40", type: "medication_out",
    transcript: "O remédio da pressão tá acabando, só tem mais dois comprimidos.",
    quote: "O remédio da pressão tá acabando, só tem mais dois comprimidos.",
    medication: { name: "Losartana", by: "purpose" },
    task: { kind: "buy_medication", doneAt: "18:10" },
  },
  {
    daysAgo: 1, time: "10:15", type: "exam_to_schedule",
    transcript: "O doutor Carlos pediu um exame de sangue. Preciso marcar.",
    quote: "O doutor Carlos pediu um exame de sangue.",
    details: { exam_text: "exame de sangue" },
    task: { kind: "schedule_exam" },
  },
  {
    daysAgo: 1, time: "13:30", type: "symptom",
    transcript: "Acordei com uma tontura hoje, passou depois do café.",
    quote: "Acordei com uma tontura hoje, passou depois do café.",
    details: { symptom: "tontura", context: "depois do café" },
  },
];

/**
 * Yesterday's fall: the wristband felt it in the afternoon, Seu José did not answer the countdown, the WhatsApp went
 * to the evaluator, who tapped "Estou indo" (the call never went out) and then closed it with a note. Seconds count
 * from the impact; the countdown and the waits come from the person's own alert order.
 */
export const SEED_FALL = {
  daysAgo: 1,
  time: "16:20",
  impact_g: 6.4,
  free_fall_ms: 320,
  /** The stillness check ends about 3 s after the impact. */
  checkedAfterS: 4,
  /** "Estou indo", this long after the WhatsApp went out (always before the call is due: the shortest wait is 30 s). */
  ackAfterSentS: 18,
  resolvedAfterS: 14 * 60,
  resolution: "ok_confirmed" as Resolution,
  note: "Escorregou no tapete da sala. Ajudei a levantar e ele está bem.",
};

/* ------------------------------------------------------------------ time */

const SP_OFFSET_MS = 3 * 3_600_000; // Brasília, UTC-3 all year
/** The São Paulo date (YYYY-MM-DD) of an instant. */
export const spDateOf = (at: Date): string => new Date(at.getTime() - SP_OFFSET_MS).toISOString().slice(0, 10);
const shiftYmd = (ymd: string, days: number): string => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
/** The instant `days` after (negative: before) the São Paulo date of `signup`, at the São Paulo time `hhmm`. */
export function spAt(signup: Date, days: number, hhmm: string): Date {
  return new Date(`${shiftYmd(spDateOf(signup), days)}T${hhmm}:00-03:00`);
}
/** The same, as the ISO with the -03:00 offset that the agenda keeps ("2026-12-03T14:00:00-03:00"). */
const spLocalIso = (signup: Date, days: number, hhmm: string): string => `${shiftYmd(spDateOf(signup), days)}T${hhmm}:00-03:00`;
const plusS = (at: Date, seconds: number): Date => new Date(at.getTime() + seconds * 1000);

/* ------------------------------------------------------------- recados */

const ACTIONABLE: EventType[] = ["medication_out", "medication_missed", "exam_to_schedule", "appointment", "appointment_to_schedule"];
const RULE_REASON = "Regra padrão para este tipo de relato.";

/** "remédio da pressão (Losartana 50 mg)": how the engine names a medicine in a task. */
const medLabel = (m: MedRow) => `${friendlyAlias(m.alias)} (${m.name}${m.dose ? ` ${m.dose}` : ""})`;

function medicationDetails(med: MedRow, by: "name" | "purpose"): Record<string, unknown> {
  const base = { medication_text: med.alias, medication_id: med.id, alias: med.alias, medication_name: med.name, medication_dose: med.dose };
  return by === "name" ? base : { ...base, medication_spoken: friendlyAlias(med.alias), medication_source: "purpose" };
}

/**
 * Writes the week of recados of a new demo person: what was heard, what it became, and what the agent did (tasks and
 * the agenda entry), in their final state. `ownerId` is the evaluator's caregiver id (who marked the done task).
 */
export async function seedVoiceHistory(store: Store, personId: string, o: { ownerId: string; now: Date }): Promise<void> {
  const meds = await store.medsOf(personId);
  for (const r of SEED_RECADOS) {
    const at = spAt(o.now, -r.daysAgo, r.time);
    const atIso = at.toISOString();
    const dia = r.appointment ? String(Number(shiftYmd(spDateOf(o.now), r.appointment.inDays).slice(8, 10))) : "";
    const fill = (s: string) => s.replaceAll("{dia}", dia);
    const details: Record<string, unknown> = Object.fromEntries(Object.entries(r.details ?? {}).map(([k, v]) => [k, fill(v)]));
    const med = r.medication ? meds.find((m) => m.name === r.medication!.name) : undefined;
    // A medicine the registry no longer has (it is seeded just before): the recado still shows, without the medicine.
    if (med) Object.assign(details, medicationDetails(med, r.medication!.by));
    const whenIso = r.appointment ? spLocalIso(o.now, r.appointment.inDays, r.appointment.time) : undefined;
    if (whenIso) Object.assign(details, { when_iso: whenIso, when_assumed: false });

    const utteranceId = newId("utt");
    await store.insertUtterance({
      id: utteranceId, elder_id: personId, source: "watch", trigger: "button", recorded_at: atIso, transcript: fill(r.transcript),
      corrects_utterance_id: null, created_at: atIso, analysis_status: "done",
    });
    const eventId = newId("evt");
    await store.insertEvent({
      id: eventId, utterance_id: utteranceId, elder_id: personId, type: r.type, raw_quote: fill(r.quote), confidence: 0.9,
      urgent: false, details, status: "pending", occurred_at: atIso, held: false,
    });

    const steps: Array<{ kind: ActionKind; result: Record<string, unknown> }> = [];
    if (r.task) {
      const todoId = newId("todo");
      const text = r.task.kind === "buy_medication" && med ? `Comprar ${medLabel(med)}` : r.task.kind === "buy_medication" ? "Comprar remédio" : `Marcar ${String(details.exam_text ?? "exame")}`;
      await store.insertTodo({ id: todoId, elder_id: personId, text, kind: r.task.kind, source_event_id: eventId, created_at: plusS(at, 10).toISOString() });
      if (r.task.doneAt) {
        const doneAt = spAt(o.now, -r.daysAgo, r.task.doneAt).toISOString();
        await store.patchTodo(todoId, { owner_kind: "person", owner_id: o.ownerId, owner_since: doneAt, owner_via: "panel", done: true, done_by: o.ownerId, done_at: doneAt });
      }
      steps.push({ kind: "todo", result: { todo_id: todoId, text } });
    }
    if (r.appointment && whenIso) {
      const appointmentId = newId("appt");
      await store.insertAppointment({ id: appointmentId, elder_id: personId, title: "Consulta", starts_at: whenIso, source_event_id: eventId, created_at: plusS(at, 10).toISOString() });
      // Already announced: the eve reminder (policies.ts) must not message anyone about a seeded appointment.
      await store.claimAppointmentEve(appointmentId);
      steps.push({ kind: "calendar", result: { appointment_id: appointmentId, starts_at: whenIso, label: shortWhen(whenIso), ics: `${VOICE_PREFIX}/v1/appointments/${appointmentId}.ics` } });
    }
    if (ACTIONABLE.includes(r.type)) {
      await store.setEventPlan(eventId, { source: "rules", steps: steps.map((s) => ({ tool: s.kind, reason: RULE_REASON, stop_on_failure: false })), notes: [] });
    }
    for (const s of steps) {
      const actionId = newId("act");
      await store.insertAction({
        id: actionId, event_id: eventId, elder_id: personId, kind: s.kind, status: "done", payload: {}, execute_at: plusS(at, 10).toISOString(),
        check_token: null, idempotency_key: `${eventId}:${s.kind}`, created_at: atIso, reason: RULE_REASON, stop_on_failure: false,
      });
      await store.bumpAttempts(actionId);
      await store.finishAction(actionId, "done", { result: s.result });
    }
  }
}

/* ---------------------------------------------------------------- fall */

/**
 * Writes yesterday's fall of a new demo person, already resolved by the evaluator (`owner`), through the same state
 * machine the wristband events and the Painel go through. The escalation part is what the conductor would have
 * recorded: started, the first step sent, the rest skipped by the "Estou indo". Nothing is scheduled: the stored
 * incident is final, so the conductor never picks it up, and nothing is published (no screen is open yet).
 */
export async function seedFallHistory(repo: Repository, o: { personId: string; deviceId: string; owner: { caregiverId: string; name: string }; now: Date }): Promise<Incident> {
  const f = SEED_FALL;
  const t0 = spAt(o.now, -f.daysAgo, f.time);
  const policy = await repo.getPolicy(o.personId);
  const address = (await repo.getPerson(o.personId))?.address;
  const ctx = (now: Date) => ({ now, person_id: o.personId });
  const eventId = "historico-queda";

  const detected = applyDeviceEvent(null, { type: "fall_detected", device_id: o.deviceId, id: eventId, impact_g: f.impact_g, trigger: "free_fall_impact", free_fall_ms: f.free_fall_ms, thresholds_version: "v2" }, ctx(t0));
  if (detected.kind !== "create") throw new Error("seed fall: not created");
  // Only to run the state machine; the repository gives the real id and version.
  let incident: Incident = { ...detected.draft, ...(address ? { location: { source: "registered" as const, address, captured_at: t0, age_s_at_open: 0 } } : {}), id: "seed", version: 0 };
  const device = (event: DeviceEvent, at: Date) => {
    const t = applyDeviceEvent(incident, event, ctx(at));
    if (t.kind !== "update") throw new Error(`seed fall: ${event.type} not applied`);
    incident = t.incident;
  };
  const checkedAt = plusS(t0, f.checkedAfterS);
  device({ type: "fall_checked", device_id: o.deviceId, incident_ref: eventId, mad_g: 0.02, gyro_median_dps: 3.1, calm: true }, checkedAt);
  // Nobody pressed "Estou bem" during the countdown.
  const confirmedAt = plusS(checkedAt, policy?.triage_wait_s ?? 20);
  device({ type: "fall_confirmed", device_id: o.deviceId, incident_ref: eventId, impact_g: f.impact_g }, confirmedAt);

  // What the conductor records: the escalation starts, the first step (the evaluator's WhatsApp) goes out.
  const steps = [...(policy?.steps ?? [{ order: 1, caregiver_id: o.owner.caregiverId, channel: "whatsapp_message" as const, wait_s: 60 }])].sort((a, b) => a.order - b.order);
  const sentAt = plusS(confirmedAt, 1);
  incident.escalation = {
    started_at: confirmedAt, failure_retry_s: policy?.failure_retry_s, samu_guidance_after_s: policy?.samu_guidance_after_s,
    next_due_at: plusS(sentAt, steps[0]!.wait_s),
    steps: steps.map((s, i) => (i === 0
      ? { ...s, status: "sent" as const, claimed_at: sentAt, sent_at: sentAt, detail: `WhatsApp enviado para ${o.owner.name}` }
      : { ...s, status: "pending" as const })),
  };
  incident.timeline.push(
    { at: confirmedAt, kind: "escalation_started", actor: "system", text: "Avisando a família" },
    { at: sentAt, kind: "step_sent", actor: "system", text: `WhatsApp enviado para ${o.owner.name}`, data: { order: steps[0]!.order, channel: steps[0]!.channel }, caregiver_id: steps[0]!.caregiver_id },
  );
  incident.updated_at = sentAt;

  // "Estou indo" on the Painel (the remaining steps are skipped), then closed with a note.
  const caregiver = (action: Parameters<typeof applyCaregiverAction>[1], at: Date) => {
    const r = applyCaregiverAction(incident, action, { now: at });
    if (!r.ok) throw new Error(`seed fall: ${action.type} not applied`);
    incident = r.incident;
  };
  caregiver({ type: "ack", caregiver_id: o.owner.caregiverId }, plusS(sentAt, f.ackAfterSentS));
  caregiver({ type: "resolve", caregiver_id: o.owner.caregiverId, resolution: f.resolution, note: f.note }, plusS(t0, f.resolvedAfterS));

  const { id: _id, version: _version, ...draft } = incident;
  return repo.createIncident(draft satisfies NewIncident);
}
