import { useQuery } from "@tanstack/react-query";
import { apiGet, API_URL, CAREGIVER_ID, PERSON_ID } from "../../lib/api";

/** The caregiver's profile as the server keeps it. Name and phone are shared with the fall alerts. */
export interface Profile {
  caregiver_id: string;
  name: string;
  email: string | null;
  phone: string;
  /** The relation to the person, free text: "filha", "vizinho". */
  label: string;
  person: { id: string; name: string };
  /** For display: "Filha do Seu José". */
  relation: string;
}

export const profilePath = (caregiverId: string) => `/api/persons/${PERSON_ID}/caregivers/${encodeURIComponent(caregiverId)}/profile`;

/** The profile of one caregiver (the `:userId` of the settings page). Defaults to the caregiver who uses the app. */
export function useProfile(caregiverId: string = CAREGIVER_ID) {
  return useQuery({
    queryKey: ["voice", "profile", caregiverId],
    enabled: API_URL !== undefined,
    retry: (count, error) => !(error instanceof Error && /HTTP 404/.test(error.message)) && count < 2,
    queryFn: () => apiGet<Profile>(profilePath(caregiverId)),
  });
}

/**
 * Who the top bar shows. Mode "0" keeps today's caregiver ("Maria") until, or without, the saved profile;
 * evaluator mode shows nothing until it arrives, so an evaluator never sees "Maria" as themselves.
 */
export function topBarIdentity(saved: Pick<Profile, "name" | "relation"> | undefined, evaluator: boolean): { name: string; relation: string; initial: string } {
  const name = saved?.name ?? (evaluator ? "" : "Maria");
  const relation = saved?.relation ?? (evaluator ? "" : "Filha do Seu José");
  return { name, relation, initial: (name.trim()[0] ?? (evaluator ? "" : "M")).toUpperCase() };
}
