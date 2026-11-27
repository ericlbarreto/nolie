import { ApiCodeError, CAREGIVER_ID, PERSON_ID, apiPostCoded } from "../../lib/api";

export interface ProposalResult { ok: boolean; label: string; done: boolean }
type Poster = <T>(path: string, body: unknown) => Promise<T>;

const answer = (id: string, verb: "confirm" | "cancel", post: Poster) =>
  post<ProposalResult>(`/api/persons/${PERSON_ID}/agent/proposals/${id}/${verb}`, { caregiver_id: CAREGIVER_ID });

export const confirmProposal = (id: string, post: Poster = apiPostCoded) => answer(id, "confirm", post);
export const cancelProposal = (id: string, post: Poster = apiPostCoded) => answer(id, "cancel", post);

/** What to tell the caregiver when answering a proposal failed. */
export function proposalOutcome(error: unknown): string {
  if (error instanceof ApiCodeError && error.code === "expired_or_taken") return "Essa proposta já foi respondida ou expirou.";
  return "Não consegui fazer isso agora.";
}

/** The API escapes `<` and `>` in labels it builds around model text (React shows text as is, so undo it for display). */
export const unescapeLabel = (s: string): string => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
