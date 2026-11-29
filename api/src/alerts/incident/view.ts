import type { IncidentView } from "@nolie/shared";
import type { Incident } from "../../db/types.js";

const iso = (date: Date): string => date.toISOString();
const isoOrUndefined = (date: Date | undefined): string | undefined => (date ? date.toISOString() : undefined);

/** The incident as the dashboard receives it: ISO times, no internal fields (`key`, `version`), the clip as a URL. */
export function toIncidentView(incident: Incident, clipUrl: (clipId: string, incident: Incident) => string): IncidentView {
  return {
    id: incident.id,
    person_id: incident.person_id,
    device_id: incident.device_id,
    type: incident.type,
    status: incident.status,
    opened_at: iso(incident.opened_at),
    updated_at: iso(incident.updated_at),
    closed_at: isoOrUndefined(incident.closed_at),
    resolution: incident.resolution,
    resolved_by: incident.resolved_by,
    note: incident.note,
    sensor_trace: incident.sensor_trace,
    clip: incident.clip
      ? {
          clip_id: incident.clip.clip_id,
          seconds: incident.clip.seconds,
          url: clipUrl(incident.clip.clip_id, incident),
          received_at: iso(incident.clip.received_at),
        }
      : undefined,
    triage: incident.triage ? { ...incident.triage, at: iso(incident.triage.at) } : undefined,
    location: incident.location
      ? { ...incident.location, captured_at: iso(incident.location.captured_at) }
      : undefined,
    repeats: incident.repeats.map((r) => ({ at: iso(r.at), impact_g: r.impact_g })),
    timeline: incident.timeline.map((t) => ({
      at: iso(t.at),
      kind: t.kind,
      actor: t.actor,
      caregiver_id: t.caregiver_id,
      text: t.text,
      data: t.data,
    })),
    escalation: incident.escalation
      ? {
          started_at: iso(incident.escalation.started_at),
          next_due_at: isoOrUndefined(incident.escalation.next_due_at),
          samu_guidance_at: isoOrUndefined(incident.escalation.samu_guidance_at),
          steps: incident.escalation.steps.map((s) => ({
            order: s.order,
            caregiver_id: s.caregiver_id,
            channel: s.channel,
            wait_s: s.wait_s,
            status: s.status,
            sent_at: isoOrUndefined(s.sent_at),
            detail: s.detail,
          })),
        }
      : undefined,
  };
}
