// Domain types stored by the Repository (docs/superpowers/specs/2026-11-19-fall-incident-system-design.md, section 5).
// Times are Date objects in the SERVER clock.

export type IncidentType = "fall" | "sos";

export type IncidentStatus =
  | "detected"
  | "alarm"
  | "escalating"
  | "acknowledged"
  | "resolved"
  | "dismissed"
  | "cancelled";

export const FINAL_STATUSES: readonly IncidentStatus[] = ["resolved", "dismissed", "cancelled"];

export function isFinal(status: IncidentStatus): boolean {
  return FINAL_STATUSES.includes(status);
}

export type Resolution = "false_alarm" | "ok_confirmed" | "help_arrived" | "emergency_called";

/** `whatsapp_call` is @deprecated: it is no longer offered; the value stays only to read old databases. */
export type Channel = "whatsapp_message" | "whatsapp_call" | "phone_call";

export type StepStatus =
  | "pending"
  | "sending"
  | "sent"
  | "delivered"
  | "read"
  | "answered"
  | "failed"
  | "skipped";

export type TimelineKind =
  | "detected"
  | "checked"
  | "alarm_started"
  | "cancelled"
  | "confirmed"
  | "sos"
  | "clip_attached"
  | "triage"
  | "repeat"
  | "escalation_started"
  | "step_sent"
  | "step_delivered"
  | "step_read"
  | "step_answered"
  | "step_failed"
  | "step_skipped"
  | "acknowledged"
  | "samu_guidance"
  | "resolved"
  | "note";

export interface TimelineEntry {
  at: Date;
  kind: TimelineKind;
  actor: "device" | "system" | "caregiver";
  caregiver_id?: string;
  text?: string;
  data?: Record<string, unknown>;
}

export interface SensorTrace {
  thresholds_version?: string;
  trigger?: "strong" | "free_fall_impact";
  impact_g?: number;
  free_fall_ms?: number;
  detected_device_ms?: number;
  checked?: {
    mad_g: number;
    gyro_median_dps: number;
    calm: boolean;
    checked_device_ms?: number;
  };
}

export interface IncidentClip {
  clip_id: string;
  seconds: number;
  received_at: Date;
}

export type TriageVerdict = "ok" | "needs_help" | "no_response" | "unclear";

/** What the voice side made of the clip. Advisory: it never changes the status. */
export interface IncidentTriage {
  verdict: TriageVerdict;
  transcript?: string;
  explanation?: string;
  at: Date;
}

export interface IncidentLocation {
  source: "phone" | "registered";
  /** The registered home address (source "registered"). The system never knows the room. */
  address?: string;
  lat?: number;
  lng?: number;
  accuracy_m?: number;
  captured_at: Date;
  age_s_at_open: number;
}

export interface EscalationStep {
  order: number;
  caregiver_id: string;
  channel: Channel;
  wait_s: number;
  status: StepStatus;
  claimed_at?: Date;
  sent_at?: Date;
  provider_ref?: string;
  detail?: string;
}

export interface Escalation {
  started_at: Date;
  /** Copied from the policy when the escalation starts. */
  failure_retry_s?: number;
  /** Copied from the policy when the escalation starts. */
  samu_guidance_after_s?: number;
  next_due_at?: Date;
  samu_guidance_at?: Date;
  samu_guidance_done?: boolean;
  steps: EscalationStep[];
}

export interface Incident {
  id: string;
  /** `${device_id}:${event_id}` of the fall_detected (or sos) event. Unique. */
  key: string;
  person_id: string;
  device_id: string;
  type: IncidentType;
  status: IncidentStatus;
  /** Optimistic-concurrency counter: starts at 0 and grows by 1 on every stored change. */
  version: number;
  opened_at: Date;
  updated_at: Date;
  closed_at?: Date;
  resolution?: Resolution;
  resolved_by?: string;
  note?: string;
  sensor_trace: SensorTrace;
  clip?: IncidentClip;
  triage?: IncidentTriage;
  location?: IncidentLocation;
  repeats: { at: Date; impact_g?: number }[];
  timeline: TimelineEntry[];
  escalation?: Escalation;
}

/** What a caller supplies to create an incident (the repository adds `id` and `version`). */
export type NewIncident = Omit<Incident, "id" | "version">;

/**
 * What makes a person a demonstration one: an evaluator's own Seu José, created at sign-up in evaluator mode
 * (ONBOARDING_REQUIRED=1). Codes are never stored, only their HMAC (ACCESS_SECRET).
 */
export interface DemoInfo {
  /** HMACs of the access codes that open this person. Several can be active at once. */
  access_hashes: string[];
  /** `phoneKey` of the verified WhatsApp number of the evaluator. At most one ACTIVE demo person per key. */
  owner_phone_key: string;
  created_at: Date;
  last_used_at: Date;
  /** False once the evaluator left or the demo expired; the access codes then no longer open anything. */
  active: boolean;
  deactivated_at?: Date;
}

export interface Person {
  person_id: string;
  display_name: string;
  age?: number;
  phone?: string;
  address?: string;
  rooms?: string[];
  /** Only on demonstration persons (evaluator mode). */
  demo?: DemoInfo;
}

/** The name a caregiver of a removed demo person gets, so no evaluator data is left behind. */
export const REMOVED_EVALUATOR_NAME = "Avaliador removido";

export interface Caregiver {
  caregiver_id: string;
  name: string;
  phone: string;
}

export type CaregiverKind = "family" | "friend" | "neighbor" | "professional";

export interface Membership {
  person_id: string;
  caregiver_id: string;
  /** Free text: "filha", "vizinho", "enfermeira". */
  label: string;
  kind: CaregiverKind;
  role: "owner" | "caregiver" | "viewer";
  channels: Channel[];
  accepts_ai_calls: boolean;
  /** When the family added this person in the app. Seeded members have none. */
  created_at?: Date;
  /** Last time a channel was switched on. */
  consented_at?: Date;
  /** Who switched it on: a caregiver id, or "app" while there is no login. */
  consented_by?: string;
}

export interface Device {
  device_id: string;
  person_id: string;
  token_hash: string;
  last_seen_at?: Date;
  battery?: number;
  wifi_rssi?: number;
  firmware?: string;
  boot_id?: string;
}

export interface PolicyStep {
  order: number;
  caregiver_id: string;
  channel: Channel;
  wait_s: number;
}

export interface EscalationPolicy {
  person_id: string;
  /** Seconds the wristband waits for the person's answer before it counts as "no response". */
  triage_wait_s: number;
  /** Seconds to wait before the next step when a send fails. */
  failure_retry_s: number;
  /** Seconds after the last step before the SAMU 192 guidance is shown. */
  samu_guidance_after_s: number;
  steps: PolicyStep[];
}
