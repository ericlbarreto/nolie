// DRAFT contracts: shapes agreed in docs/09-architecture-and-data.md.
// Additive changes only, announced to the team (docs/13-working-rules.md).

import { z } from "zod";

/** Fields every message from a wristband carries. */
const deviceBase = z.object({
  /** Unique id so the server can ignore a duplicate after a reconnect. */
  id: z.string().min(1).optional(),
  device_id: z.string().min(1),
  /** Wristband uptime in ms. The server stamps the real time itself. */
  device_ms: z.number().int().nonnegative().optional(),
});

export const deviceEventSchema = z.discriminatedUnion("type", [
  deviceBase.extend({ type: z.literal("fall_detected"), impact_g: z.number() }),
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

/** What the server pushes to dashboards. */
export const liveMessageSchema = z.object({
  source: z.enum(["device", "phone"]),
  /** Server clock, ISO 8601. */
  received_at: z.string().datetime(),
  event: z.union([deviceEventSchema, phoneLocationSchema]),
});
export type LiveMessage = z.infer<typeof liveMessageSchema>;
