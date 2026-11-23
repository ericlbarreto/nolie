import { z } from "zod";

/**
 * Pushed to dashboards on `/ws/dashboard` when something the active-listening module records for a person
 * changed: a phrase was analysed, an action finished, an event was confirmed or rejected, a task was taken.
 * It carries no data on purpose: the web app refetches what it shows (messages, tasks, insights).
 */
export const voiceUpdatedSchema = z.object({
  type: z.literal("voice_updated"),
  person_id: z.string(),
});
export type VoiceUpdated = z.infer<typeof voiceUpdatedSchema>;
