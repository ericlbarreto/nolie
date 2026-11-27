import { API_URL, CAREGIVER_ID } from "../../lib/api";
import { people as demoPeople } from "./data";

/**
 * Who the screen can name. With the API on, ids are the server's caregiver ids (`cg_maria`...) and the names come
 * from `/members` and from task owners; without it, the demo fixtures (`maria`, `pedro`, `ana`).
 */
export interface PersonLabel { id: string; name: string; role: string; initial: string }
export interface PersonInput { id: string; name: string; role?: string }

const registry = new Map<string, PersonLabel>();

/** Adds or updates people. A missing role keeps the one already known. */
export function registerPeople(list: PersonInput[]): void {
  for (const p of list) {
    const name = p.name.trim();
    if (!name) continue;
    registry.set(p.id, { id: p.id, name, role: p.role ?? registry.get(p.id)?.role ?? "", initial: name.charAt(0).toUpperCase() });
  }
}

export function personLabel(id: string): PersonLabel {
  return registry.get(id) ?? { id, name: "Alguém", role: "", initial: "?" };
}

/** The person using the app: the signed-in caregiver with the API on, Maria in the demo. */
export function viewer(): string {
  return API_URL ? CAREGIVER_ID : "maria";
}

registerPeople(demoPeople.map((p) => ({ id: p.id, name: p.name, role: p.role })));
