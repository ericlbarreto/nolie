import { sessionFromApi, type Session } from "../../lib/session";

/**
 * The two calls that change which Seu José a browser holds. They go straight to `fetch` (not `lib/api`): the code
 * here is not yet (or no longer) the session's, so a refusal must not run the "session expired" exit. The code is
 * never logged.
 */

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const post = (fetchImpl: FetchLike, url: string, code: string) =>
  fetchImpl(url, { method: "POST", headers: { authorization: `Bearer ${code}`, "content-type": "application/json" }, body: "{}" });

export type Exchange = { kind: "ok"; session: Session } | { kind: "refused" } | { kind: "error" };

/** A link's access code → the evaluator's session (`POST /api/onboarding/session`). */
export async function exchangeCode(apiUrl: string, code: string, fetchImpl: FetchLike): Promise<Exchange> {
  try {
    const res = await post(fetchImpl, `${apiUrl}/api/onboarding/session`, code);
    if (res.status === 401 || res.status === 403 || res.status === 404) return { kind: "refused" };
    if (!res.ok) return { kind: "error" };
    const session = sessionFromApi(await res.json(), code);
    return session ? { kind: "ok", session } : { kind: "error" };
  } catch {
    return { kind: "error" };
  }
}

/**
 * "Sair" / "Sair e recomeçar": the API retires this Seu José (`POST /api/onboarding/leave`). Any 2xx has left
 * (202: the code no longer opens anything and the server finishes the erase by itself). A code it no longer knows
 * (401) has already left. The caller then clears the session and does a full load of `/comecar`.
 */
export async function leaveSession(apiUrl: string | undefined, code: string, fetchImpl: FetchLike): Promise<"left" | "error"> {
  if (!apiUrl) return "left";
  try {
    const res = await post(fetchImpl, `${apiUrl}/api/onboarding/leave`, code);
    return res.ok || res.status === 401 ? "left" : "error";
  } catch {
    return "error";
  }
}
