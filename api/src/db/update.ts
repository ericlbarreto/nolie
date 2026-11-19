import type { Repository } from "./repository.js";
import type { Incident } from "./types.js";

const MAX_ATTEMPTS = 5;

/**
 * Read, change, store. If someone else stored a change first (the repository refuses a stale
 * version), read again and retry. `mutate` returns the changed copy, or undefined to store nothing.
 * Returns the stored incident, or undefined if it does not exist or nothing was stored.
 */
export async function updateIncidentWithRetry(
  repo: Repository,
  id: string,
  mutate: (current: Incident) => Incident | undefined,
): Promise<Incident | undefined> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const current = await repo.getIncident(id);
    if (!current) return undefined;
    const next = mutate(current);
    if (!next) return undefined;
    const stored = await repo.replaceIncident(next);
    if (stored) return stored;
  }
  throw new Error("could not store the incident: too many concurrent changes");
}
