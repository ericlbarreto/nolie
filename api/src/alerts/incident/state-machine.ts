import type { DeviceEvent } from "@nolie/shared";
import {
  isFinal,
  type Incident,
  type NewIncident,
  type Resolution,
  type TimelineEntry,
  type TimelineKind,
} from "../../db/types.js";

/**
 * The incident state machine (spec section 7). Pure: it never touches the database,
 * the clock or the network. The service (service.ts) stores what these functions return.
 */

export interface EventContext {
  now: Date;
  person_id: string;
}

/** Things the service must do after storing the new state. */
export type Effect = { type: "start_escalation" };

export type Transition =
  /** A new incident must be stored. */
  | { kind: "create"; draft: NewIncident; effects: Effect[] }
  /** The given incident (a modified copy) must be stored. */
  | { kind: "update"; incident: Incident; effects: Effect[] }
  /** Nothing to store. */
  | { kind: "none"; reason: string };

/** `via` says where the caregiver acted when it was not the Painel (recorded in the timeline). */
export type CaregiverAction =
  | { type: "ack"; caregiver_id: string; via?: "whatsapp" }
  | { type: "resolve"; caregiver_id: string; resolution: Resolution; note?: string; via?: "whatsapp" }
  | { type: "false_alarm"; caregiver_id: string; note?: string; via?: "whatsapp" };

export type ActionResult =
  | { ok: true; incident: Incident }
  | { ok: false; error: "invalid_transition" };

const TEXT: Record<string, string> = {
  detected: "Possível queda percebida pela pulseira",
  checked_calm: "Ficou imóvel depois do impacto",
  checked_active: "Voltou a se mexer: descartado",
  alarm_started: "Alarme tocando na pulseira",
  cancelled: "Disse que está bem",
  confirmed: "Ninguém cancelou: avisando a família",
  help: "Pediu ajuda na pulseira: avisando a família",
  sos: "Pedido de ajuda (SOS) na pulseira",
  repeat: "Nova queda percebida enquanto o alerta estava aberto",
  acknowledged: "Um cuidador viu o alerta",
  resolved: "Alerta resolvido",
  ok_on_device: "Disse na pulseira que está bem: alerta encerrado",
  false_alarm: "Marcado como falso alarme",
  step_skipped: "Passos restantes cancelados",
};

function entry(
  now: Date,
  kind: TimelineKind,
  actor: TimelineEntry["actor"],
  text: string | undefined,
  data?: Record<string, unknown>,
  caregiver_id?: string,
): TimelineEntry {
  const result: TimelineEntry = { at: now, kind, actor };
  if (text !== undefined) result.text = text;
  if (data !== undefined) result.data = data;
  if (caregiver_id !== undefined) result.caregiver_id = caregiver_id;
  return result;
}

/** A modified copy of the incident with the entries appended and `updated_at` set. */
function touch(incident: Incident, now: Date, entries: TimelineEntry[]): Incident {
  const next = structuredClone(incident);
  next.updated_at = now;
  next.timeline.push(...entries);
  return next;
}

function close(next: Incident, now: Date): void {
  next.closed_at = now;
}

function startEscalation(
  next: Incident,
  now: Date,
  entries: TimelineEntry[],
  effects: Effect[],
): Transition {
  next.status = "escalating";
  next.updated_at = now;
  next.timeline.push(...entries);
  effects.push({ type: "start_escalation" });
  return { kind: "update", incident: next, effects };
}

function keyFor(event: DeviceEvent, ctx: EventContext): string {
  return `${event.device_id}:${event.id ?? `t${ctx.now.getTime()}`}`;
}

/** Impacts this close to the alert's last one are the same fall, not a new one. */
export const SAME_FALL_MS = 30_000;
/** An SOS this soon after an alert opened belongs to it. */
export const SOS_JOINS_MS = 5 * 60_000;

/** When the alert's last impact happened: its opening, or its latest repeat. */
function lastImpactMs(incident: Incident): number {
  const times = [new Date(incident.opened_at).getTime(), ...incident.repeats.map((r) => new Date(r.at).getTime())];
  return Math.max(...times);
}

/**
 * Applies one wristband event.
 *
 * `current` is the incident the event belongs to. For `fall_detected` and `sos` the service passes the
 * person's latest NON-FINAL incident (or null). For other events it passes the incident named by
 * `incident_ref` (any status) or, failing that, the device's latest non-final one (or null).
 */
export function applyDeviceEvent(
  current: Incident | null,
  event: DeviceEvent,
  ctx: EventContext,
): Transition {
  const { now } = ctx;

  if (event.type === "heartbeat") {
    return { kind: "none", reason: "a heartbeat is not an incident event" };
  }

  if (event.type === "fall_detected") {
    // Only the same fall (the body hitting the floor again within seconds) joins an open alert; any later fall gets a
    // new alert of its own, even when an older one was never closed (an alert left open must not hide a new fall).
    if (current && !isFinal(current.status) && now.getTime() - lastImpactMs(current) < SAME_FALL_MS) {
      const next = touch(current, now, [
        entry(now, "repeat", "device", TEXT.repeat, { impact_g: event.impact_g }),
      ]);
      next.repeats.push({ at: now, impact_g: event.impact_g });
      return { kind: "update", incident: next, effects: [] };
    }
    const draft: NewIncident = {
      key: keyFor(event, ctx),
      person_id: ctx.person_id,
      device_id: event.device_id,
      type: "fall",
      status: "detected",
      opened_at: now,
      updated_at: now,
      sensor_trace: {
        thresholds_version: event.thresholds_version,
        trigger: event.trigger,
        impact_g: event.impact_g,
        free_fall_ms: event.free_fall_ms,
        detected_device_ms: event.device_ms,
      },
      repeats: [],
      timeline: [
        entry(now, "detected", "device", TEXT.detected, {
          impact_g: event.impact_g,
          trigger: event.trigger,
          free_fall_ms: event.free_fall_ms,
        }),
      ],
    };
    return { kind: "create", draft, effects: [] };
  }

  if (event.type === "sos") {
    // An SOS soon after an alert opened is the person asking for help in it; a later one is a new alert.
    if (!current || isFinal(current.status) || now.getTime() - new Date(current.opened_at).getTime() >= SOS_JOINS_MS) {
      const draft: NewIncident = {
        key: keyFor(event, ctx),
        person_id: ctx.person_id,
        device_id: event.device_id,
        type: "sos",
        status: "escalating",
        opened_at: now,
        updated_at: now,
        sensor_trace: {},
        repeats: [],
        timeline: [entry(now, "sos", "device", TEXT.sos)],
      };
      return { kind: "create", draft, effects: [{ type: "start_escalation" }] };
    }
    const next = structuredClone(current);
    const sosEntry = entry(now, "sos", "device", TEXT.sos);
    if (next.status === "detected" || next.status === "alarm") {
      return startEscalation(next, now, [sosEntry], []);
    }
    next.updated_at = now;
    next.timeline.push(sosEntry);
    return { kind: "update", incident: next, effects: [] };
  }

  // The remaining events belong to an incident that already exists.
  if (!current) return { kind: "none", reason: `no incident for ${event.type}` };

  if (isFinal(current.status)) {
    const next = touch(current, now, [
      entry(now, "note", "system", `Evento tardio ignorado: ${event.type}`, { event_type: event.type }),
    ]);
    return { kind: "update", incident: next, effects: [] };
  }

  const waiting = current.status === "detected" || current.status === "alarm";

  switch (event.type) {
    case "fall_checked": {
      if (current.status !== "detected") return { kind: "none", reason: "not waiting for a check" };
      const next = structuredClone(current);
      next.updated_at = now;
      next.sensor_trace.checked = {
        mad_g: event.mad_g,
        gyro_median_dps: event.gyro_median_dps,
        calm: event.calm,
        checked_device_ms: event.device_ms,
      };
      const data = { mad_g: event.mad_g, gyro_median_dps: event.gyro_median_dps, calm: event.calm };
      if (event.calm) {
        next.status = "alarm";
        next.timeline.push(
          entry(now, "checked", "device", TEXT.checked_calm, data),
          entry(now, "alarm_started", "device", TEXT.alarm_started),
        );
      } else {
        next.status = "dismissed";
        close(next, now);
        next.timeline.push(entry(now, "checked", "device", TEXT.checked_active, data));
      }
      return { kind: "update", incident: next, effects: [] };
    }

    case "fall_cancelled": {
      if (!waiting) return { kind: "none", reason: "nothing to cancel" };
      const next = structuredClone(current);
      next.status = "cancelled";
      next.updated_at = now;
      close(next, now);
      next.timeline.push(entry(now, "cancelled", "device", TEXT.cancelled));
      return { kind: "update", incident: next, effects: [] };
    }

    case "fall_confirmed": {
      if (!waiting) return { kind: "none", reason: "already escalating" };
      return startEscalation(structuredClone(current), now, [entry(now, "confirmed", "device", TEXT.confirmed)], []);
    }

    case "triage_answer": {
      // "Tô bem" on the wristband after the family was already being alerted: the person says they are fine, so the
      // alert ends and the remaining steps are not sent. A "help" answer at that point changes nothing.
      if (!waiting && event.answer === "ok" && (current.status === "escalating" || current.status === "acknowledged")) {
        const next = structuredClone(current);
        next.status = "resolved";
        next.updated_at = now;
        close(next, now);
        next.resolution = "ok_confirmed";
        next.resolved_by = "device";
        next.timeline.push(entry(now, "resolved", "device", TEXT.ok_on_device, { resolution: "ok_confirmed", via: "device" }));
        next.timeline.push(...skipPendingSteps(next, now));
        return { kind: "update", incident: next, effects: [] };
      }
      if (!waiting) return { kind: "none", reason: "no longer waiting for the answer" };
      const next = structuredClone(current);
      if (event.answer === "ok") {
        next.status = "cancelled";
        next.updated_at = now;
        close(next, now);
        next.timeline.push(entry(now, "cancelled", "device", TEXT.cancelled, { via: "triage" }));
        return { kind: "update", incident: next, effects: [] };
      }
      return startEscalation(next, now, [entry(now, "confirmed", "device", TEXT.help, { via: "triage" })], []);
    }
  }
}

/** Stops the escalation: every pending step is skipped and no more timers are set. */
function skipPendingSteps(next: Incident, now: Date): TimelineEntry[] {
  if (!next.escalation) return [];
  const skipped: number[] = [];
  for (const step of next.escalation.steps) {
    if (step.status === "pending") {
      step.status = "skipped";
      step.detail = "Interrompido: um cuidador agiu";
      skipped.push(step.order);
    }
  }
  next.escalation.next_due_at = undefined;
  next.escalation.samu_guidance_at = undefined;
  return skipped.length > 0
    ? [entry(now, "step_skipped", "system", TEXT.step_skipped, { orders: skipped })]
    : [];
}

/** Applies what a caregiver did (ack, resolve, false alarm). */
export function applyCaregiverAction(
  current: Incident,
  action: CaregiverAction,
  ctx: { now: Date },
): ActionResult {
  const { now } = ctx;
  const next = structuredClone(current);

  if (action.type === "ack") {
    if (current.status !== "escalating") return { ok: false, error: "invalid_transition" };
    next.status = "acknowledged";
    next.updated_at = now;
    next.timeline.push(entry(now, "acknowledged", "caregiver", TEXT.acknowledged, action.via ? { via: action.via } : undefined, action.caregiver_id));
    next.timeline.push(...skipPendingSteps(next, now));
    return { ok: true, incident: next };
  }

  if (current.status !== "escalating" && current.status !== "acknowledged") {
    return { ok: false, error: "invalid_transition" };
  }
  const resolution: Resolution = action.type === "false_alarm" ? "false_alarm" : action.resolution;
  next.status = "resolved";
  next.updated_at = now;
  close(next, now);
  next.resolution = resolution;
  next.resolved_by = action.caregiver_id;
  if (action.note !== undefined) next.note = action.note;
  const text = resolution === "false_alarm" ? TEXT.false_alarm : TEXT.resolved;
  next.timeline.push(entry(now, "resolved", "caregiver", text, { resolution, ...(action.via ? { via: action.via } : {}) }, action.caregiver_id));
  next.timeline.push(...skipPendingSteps(next, now));
  return { ok: true, incident: next };
}
