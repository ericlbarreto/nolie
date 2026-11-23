import type { IncidentView, Overview } from "@nolie/shared";

const FINAL: ReadonlyArray<IncidentView["status"]> = ["resolved", "cancelled", "dismissed"];
export const isFinal = (status: IncidentView["status"]) => FINAL.includes(status);

/**
 * Applies an `incident_updated` push to the cached overview: the card shows the incident while it is open and
 * clears when it ends. An update about another incident than the one shown never clears the card.
 */
export function applyIncidentUpdate(overview: Overview, incident: IncidentView): Overview {
  if (!isFinal(incident.status)) return { ...overview, active_incident: incident };
  if (overview.active_incident && overview.active_incident.id !== incident.id) return overview;
  return { ...overview, active_incident: null };
}

/* ---------------------------------------------- voice shapes (the parts the Painel reads) */

/** `GET /messages`: the fields the Painel uses (the full shape lives in features/agente/live.ts). */
export interface ApiMessage { id: string; at: string; quote: string; category: string; urgent?: boolean }
/** `GET /tasks`: the fields the Painel uses. */
export interface ApiTask {
  id: string;
  category: string;
  title: string;
  owner: { kind: "none" } | { kind: "person"; caregiver_id: string; name: string } | { kind: "group" };
  done: unknown | null;
}
