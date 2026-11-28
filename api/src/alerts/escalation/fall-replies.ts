import type { ReplyButton } from "./providers/whatsapp-client.js";

/** What a caregiver can answer to a fall from WhatsApp, and the title of its button (at most 20 characters). */
export const FALL_ACTIONS = { going: "Estou indo", false_alarm: "Alarme falso", resolved: "Já foi resolvido" } as const;
export type FallAction = keyof typeof FALL_ACTIONS;

/** The reply buttons of the fall message. The id carries the incident and the action: `fall:<incidentId>:<action>`. */
export const fallButtons = (incidentId: string): ReplyButton[] =>
  (Object.keys(FALL_ACTIONS) as FallAction[]).map((action) => ({ id: `fall:${incidentId}:${action}`, title: FALL_ACTIONS[action] }));

/** The incident and action of a button id, or undefined when it is not one of ours. */
export function parseFallButton(id: string | undefined): { incidentId: string; action: FallAction } | undefined {
  const m = /^fall:(.+):(going|false_alarm|resolved)$/.exec(id ?? "");
  return m ? { incidentId: m[1]!, action: m[2] as FallAction } : undefined;
}
