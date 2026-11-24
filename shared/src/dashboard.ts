// What the dashboard reads for the home screen, the day timeline and the escalation settings.
// Draft contracts for the front end (docs/20-ui-to-api-map.md); additive changes only.

import { z } from "zod";
import { incidentStatusSchema, incidentViewSchema } from "./incident.js";

const iso = z.string().datetime();
const channelSchema = z.enum(["whatsapp_message", "whatsapp_call", "phone_call"]);

export const memberViewSchema = z.object({
  caregiver_id: z.string(),
  name: z.string(),
  /** Free text: "filha", "vizinho", "enfermeira". */
  label: z.string(),
  kind: z.enum(["family", "friend", "neighbor", "professional"]),
  role: z.enum(["owner", "caregiver", "viewer"]),
  channels: z.array(channelSchema),
  accepts_ai_calls: z.boolean(),
});
export type MemberView = z.infer<typeof memberViewSchema>;

export const policyViewSchema = z.object({
  triage_wait_s: z.number(),
  failure_retry_s: z.number(),
  samu_guidance_after_s: z.number(),
  steps: z.array(
    z.object({
      order: z.number().int(),
      caregiver_id: z.string(),
      caregiver_name: z.string(),
      channel: channelSchema,
      wait_s: z.number(),
    }),
  ),
});
export type PolicyView = z.infer<typeof policyViewSchema>;

/** What a caregiver may change: who is told, by which channel, and how long to wait. It applies to the next incident. */
export const policyUpdateSchema = z.object({
  steps: z
    .array(z.object({ caregiver_id: z.string().min(1), channel: channelSchema, wait_s: z.number().int().min(10).max(900) }))
    .min(1)
    .max(6),
  failure_retry_s: z.number().int().min(5).max(300).optional(),
  samu_guidance_after_s: z.number().int().min(0).max(900).optional(),
});
export type PolicyUpdate = z.infer<typeof policyUpdateSchema>;

/** The last 7 days. A false alarm is an incident cancelled, dismissed or closed as false alarm. */
export const weekStatsSchema = z.object({
  falls: z.number().int(),
  sos: z.number().int(),
  false_alarms: z.number().int(),
  total: z.number().int(),
});
export type WeekStats = z.infer<typeof weekStatsSchema>;

export const overviewSchema = z.object({
  person: z.object({
    person_id: z.string(),
    display_name: z.string(),
    age: z.number().optional(),
    rooms: z.array(z.string()).optional(),
  }),
  device: z
    .object({
      device_id: z.string(),
      online: z.boolean(),
      battery: z.number().optional(),
      wifi_rssi: z.number().optional(),
      last_seen_at: iso.optional(),
    })
    .nullable(),
  active_incident: incidentViewSchema.nullable(),
  members: z.array(memberViewSchema),
  policy: policyViewSchema.nullable(),
  last_7_days: weekStatsSchema,
});
export type Overview = z.infer<typeof overviewSchema>;

export const timelineItemSchema = z.object({
  at: iso,
  kind: z.literal("incident"),
  incident_id: z.string(),
  type: z.enum(["fall", "sos"]),
  status: incidentStatusSchema,
  resolution: z.enum(["false_alarm", "ok_confirmed", "help_arrived", "emergency_called"]).optional(),
  /** For example "Possível queda: avisando a família". */
  title: z.string(),
  /** The registered address of the person, when the incident has no phone location. */
  address: z.string().optional(),
});
export const dayTimelineSchema = z.object({
  /** The day shown, YYYY-MM-DD, in Brasília time. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z.array(timelineItemSchema),
});
export type DayTimeline = z.infer<typeof dayTimelineSchema>;
