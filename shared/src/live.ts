import { z } from "zod";
import { clipReadySchema, deviceEventSchema, phoneLocationSchema } from "./events.js";
import { deviceStatusSchema, incidentUpdatedSchema } from "./incident.js";

/** What the server pushes to dashboards on `/ws/dashboard`. */
export const liveMessageSchema = z.object({
  source: z.enum(["device", "phone", "system"]),
  /** Server clock, ISO 8601. */
  received_at: z.string().datetime(),
  event: z.union([
    deviceEventSchema,
    phoneLocationSchema,
    clipReadySchema,
    incidentUpdatedSchema,
    deviceStatusSchema,
  ]),
});
export type LiveMessage = z.infer<typeof liveMessageSchema>;
