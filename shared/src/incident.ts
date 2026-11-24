// What the dashboard receives and reads: an incident as JSON (all times are ISO 8601 strings).
// Built by the API from the stored incident (api/src/alerts/incident/view.ts).

import { z } from "zod";

const iso = z.string().datetime();

export const incidentStatusSchema = z.enum([
  "detected",
  "alarm",
  "escalating",
  "acknowledged",
  "resolved",
  "dismissed",
  "cancelled",
]);
export type IncidentStatusView = z.infer<typeof incidentStatusSchema>;

export const timelineEntryViewSchema = z.object({
  at: iso,
  kind: z.string(),
  actor: z.enum(["device", "system", "caregiver"]),
  caregiver_id: z.string().optional(),
  text: z.string().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});

export const escalationStepViewSchema = z.object({
  order: z.number().int(),
  caregiver_id: z.string(),
  channel: z.enum(["whatsapp_message", "whatsapp_call", "phone_call"]),
  wait_s: z.number(),
  status: z.enum(["pending", "sending", "sent", "delivered", "read", "answered", "failed", "skipped"]),
  sent_at: iso.optional(),
  detail: z.string().optional(),
});

export const incidentViewSchema = z.object({
  id: z.string(),
  person_id: z.string(),
  device_id: z.string(),
  type: z.enum(["fall", "sos"]),
  status: incidentStatusSchema,
  opened_at: iso,
  updated_at: iso,
  closed_at: iso.optional(),
  resolution: z.enum(["false_alarm", "ok_confirmed", "help_arrived", "emergency_called"]).optional(),
  resolved_by: z.string().optional(),
  note: z.string().optional(),
  sensor_trace: z.object({
    thresholds_version: z.string().optional(),
    trigger: z.enum(["strong", "free_fall_impact"]).optional(),
    impact_g: z.number().optional(),
    free_fall_ms: z.number().optional(),
    detected_device_ms: z.number().optional(),
    checked: z
      .object({
        mad_g: z.number(),
        gyro_median_dps: z.number(),
        calm: z.boolean(),
        checked_device_ms: z.number().optional(),
      })
      .optional(),
  }),
  clip: z.object({ clip_id: z.string(), seconds: z.number(), url: z.string(), received_at: iso }).optional(),
  /** What the voice side made of the clip: advisory, "Triagem, não diagnóstico". */
  triage: z
    .object({
      verdict: z.enum(["ok", "needs_help", "no_response", "unclear"]),
      transcript: z.string().optional(),
      explanation: z.string().optional(),
      at: iso,
    })
    .optional(),
  location: z
    .object({
      source: z.enum(["phone", "registered"]),
      address: z.string().optional(),
      lat: z.number().optional(),
      lng: z.number().optional(),
      accuracy_m: z.number().optional(),
      captured_at: iso,
      age_s_at_open: z.number(),
    })
    .optional(),
  repeats: z.array(z.object({ at: iso, impact_g: z.number().optional() })),
  timeline: z.array(timelineEntryViewSchema),
  escalation: z
    .object({
      started_at: iso,
      next_due_at: iso.optional(),
      samu_guidance_at: iso.optional(),
      steps: z.array(escalationStepViewSchema),
    })
    .optional(),
});
export type IncidentView = z.infer<typeof incidentViewSchema>;

/** Pushed to dashboards whenever an incident changes. */
export const incidentUpdatedSchema = z.object({
  type: z.literal("incident_updated"),
  incident: incidentViewSchema,
});
export type IncidentUpdated = z.infer<typeof incidentUpdatedSchema>;

/** Pushed to dashboards when a wristband reports in. */
export const deviceStatusSchema = z.object({
  type: z.literal("device_status"),
  device_id: z.string(),
  online: z.boolean(),
  battery: z.number().int().min(0).max(100).optional(),
  wifi_rssi: z.number().int().optional(),
  last_seen_at: iso.optional(),
});
export type DeviceStatus = z.infer<typeof deviceStatusSchema>;
