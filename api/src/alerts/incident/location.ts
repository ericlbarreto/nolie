import type { Repository } from "../../db/repository.js";
import type { IncidentLocation } from "../../db/types.js";
import type { LocationStore } from "../../services/locations.js";

/** A phone reading older than this is not used: it would mislead more than help. */
export const PHONE_LOCATION_MAX_AGE_S = 6 * 60 * 60;

/** Finds where the person is when an incident opens. */
export type Locator = (personId: string, now: Date) => Promise<IncidentLocation | undefined>;

/**
 * The phone's last known location, with its age, if there is one that is recent enough;
 * otherwise the registered place (the person's first room); otherwise nothing.
 * The wristband has no GPS, so this is where the phone was, not where the person fell.
 */
export function createLocator(deps: { store: LocationStore; repo: Repository }): Locator {
  return async (personId, now) => {
    const phone = deps.store.get(personId);
    if (phone) {
      const capturedAt = new Date(phone.captured_at);
      const age = Math.max(0, Math.round((now.getTime() - capturedAt.getTime()) / 1000));
      if (!Number.isNaN(capturedAt.getTime()) && age <= PHONE_LOCATION_MAX_AGE_S) {
        const location: IncidentLocation = { source: "phone", lat: phone.lat, lng: phone.lng, captured_at: capturedAt, age_s_at_open: age };
        if (phone.accuracy_m !== undefined) location.accuracy_m = phone.accuracy_m;
        return location;
      }
    }
    const room = (await deps.repo.getPerson(personId))?.rooms?.[0];
    return room ? { source: "registered", room, captured_at: now, age_s_at_open: 0 } : undefined;
  };
}

export interface LocationDescription {
  /** Short and speakable: it is read aloud on a phone call. */
  text: string;
  /** A map link, for written messages only. */
  link?: string;
}

const ROOM_PREPOSITION: Record<string, string> = { sala: "na", cozinha: "na", quarto: "no", banheiro: "no" };

function ageText(seconds: number): string {
  if (seconds < 60) return "agora há pouco";
  if (seconds < 3600) return `há ${Math.round(seconds / 60)} min`;
  return `há ${Math.round(seconds / 3600)} h`;
}

/** What the family reads or hears about where it happened. */
export function describeLocation(location: IncidentLocation | undefined, now?: Date): LocationDescription {
  if (!location) return { text: "local desconhecido" };
  const age = now
    ? Math.max(0, Math.round((now.getTime() - new Date(location.captured_at).getTime()) / 1000))
    : location.age_s_at_open;
  if (location.source === "phone" && location.lat !== undefined && location.lng !== undefined) {
    return {
      text: `última localização do celular, ${ageText(age)}`,
      link: `https://maps.google.com/?q=${location.lat},${location.lng}`,
    };
  }
  if (location.room) return { text: `${ROOM_PREPOSITION[location.room] ?? "em"} ${location.room}` };
  return { text: "local desconhecido" };
}
