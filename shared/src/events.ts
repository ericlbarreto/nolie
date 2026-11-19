// DRAFT contracts: shapes agreed in docs/09-architecture-and-data.md and
// docs/24-api-contract-draft.md. Additive changes only, announced to the
// team (docs/13-working-rules.md).

import { z } from "zod";

/** Fields every message from a wristband carries. */
const deviceBase = z.object({
  /** Unique id so the server can ignore a duplicate after a reconnect. */
  id: z.string().min(1).optional(),
  device_id: z.string().min(1),
  /** Wristband uptime in ms. The server stamps the real time itself. */
  device_ms: z.number().int().nonnegative().optional(),
});

/**
 * Events from the wristband. The fall fields mirror what the calibrated
 * detector (firmware fall_detector v2, docs/03-fall-detection.md) measures.
 */
export const deviceEventSchema = z.discriminatedUnion("type", [
  // An impact was detected (before the stillness check).
  deviceBase.extend({
    type: z.literal("fall_detected"),
    /** Peak total acceleration at the impact, in g. */
    impact_g: z.number(),
    /** "strong": at least 7.5 g on its own. "free_fall_impact": at least 5 g after free fall. */
    trigger: z.enum(["strong", "free_fall_impact"]).optional(),
    /** Time spent below 0.6 g in the 600 ms before the impact. */
    free_fall_ms: z.number().int().nonnegative().optional(),
    /** Which set of thresholds produced this (for example "v2"). */
    thresholds_version: z.string().optional(),
  }),
  // Result of the 2 s observation that starts 1 s after the impact.
  deviceBase.extend({
    type: z.literal("fall_checked"),
    /** Mean of |a| minus 1 g over the window (0 = perfectly still). */
    mad_g: z.number().nonnegative(),
    /** Median gyroscope rate over the window, in degrees per second. */
    gyro_median_dps: z.number().nonnegative(),
    /** True when the person is not vigorously active: the alarm starts. False: dismissed. */
    calm: z.boolean(),
  }),
  deviceBase.extend({ type: z.literal("fall_confirmed"), impact_g: z.number() }),
  deviceBase.extend({ type: z.literal("fall_cancelled") }),
  deviceBase.extend({ type: z.literal("sos") }),
  deviceBase.extend({
    type: z.literal("heartbeat"),
    battery: z.number().int().min(0).max(100),
    wifi_rssi: z.number().int().optional(),
  }),
]);
export type DeviceEvent = z.infer<typeof deviceEventSchema>;

/**
 * Audio clip protocol (docs/24-api-contract-draft.md): `audio_start`, then
 * binary frames of raw PCM (16-bit little-endian), then `audio_end`.
 * One clip at a time per connection.
 */
export const audioStartSchema = z.object({
  type: z.literal("audio_start"),
  device_id: z.string().min(1),
  /** Letters, digits, "_" and "-" only: the server uses it as a file name. */
  clip_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  /** Id of the fall event this clip belongs to, if any. */
  incident_ref: z.string().min(1).optional(),
  sample_rate: z.number().int().min(8000).max(48000),
  bits: z.literal(16),
  channels: z.literal(1),
  /** Audio included from before the trigger (0 when there is no pre-roll). */
  pre_ms: z.number().int().nonnegative().default(0),
  /** Audio recorded after the trigger. */
  post_ms: z.number().int().nonnegative(),
});
export type AudioStart = z.infer<typeof audioStartSchema>;

export const audioEndSchema = z.object({
  type: z.literal("audio_end"),
  clip_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  /** Total bytes of PCM sent, so the server can check nothing was lost. */
  bytes: z.number().int().nonnegative(),
});
export type AudioEnd = z.infer<typeof audioEndSchema>;

/** Anything a wristband may send as a text message. */
export const deviceMessageSchema = z.union([deviceEventSchema, audioStartSchema, audioEndSchema]);

/** Location sent by the phone (the wristband has no GPS). */
export const phoneLocationSchema = z.object({
  type: z.literal("location"),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy_m: z.number().nonnegative().optional(),
  /** ISO 8601 time the phone took the reading. */
  captured_at: z.string().datetime(),
});
export type PhoneLocation = z.infer<typeof phoneLocationSchema>;

/**
 * Location posted over plain HTTP, for example by an iPhone Shortcut.
 * Numbers are coerced because a Shortcut may send them as text.
 */
export const locationReportSchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  accuracy_m: z.coerce.number().nonnegative().optional(),
  /** ISO 8601. If missing, the server uses its own clock. */
  captured_at: z.string().datetime().optional(),
});
export type LocationReport = z.infer<typeof locationReportSchema>;

/** Pushed to dashboards when a full audio clip has arrived. */
export const clipReadySchema = z.object({
  type: z.literal("clip_ready"),
  clip_id: z.string(),
  device_id: z.string(),
  incident_ref: z.string().optional(),
  seconds: z.number().nonnegative(),
  bytes: z.number().int().nonnegative(),
});
export type ClipReady = z.infer<typeof clipReadySchema>;

/** What the server pushes to dashboards. */
export const liveMessageSchema = z.object({
  source: z.enum(["device", "phone"]),
  /** Server clock, ISO 8601. */
  received_at: z.string().datetime(),
  event: z.union([deviceEventSchema, phoneLocationSchema, clipReadySchema]),
});
export type LiveMessage = z.infer<typeof liveMessageSchema>;
