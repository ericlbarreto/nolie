/**
 * "Usar minha localização atual" on `/comecar` (pure logic; the button is in `routes/comecar.tsx`). The coordinates
 * go to `POST /api/onboarding/geocode` (public, no access code) and come back as an address and a city. Coordinates
 * and answers are never logged.
 */

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type AddressAnswer = { kind: "ok"; address: string; city: string } | { kind: "not_found" | "busy" | "error" };

/** What can go wrong, from the browser's position or from the API. */
export type LocationFailure = "denied" | "position" | "not_found" | "busy" | "error";

/** The note under the fields once they were filled. */
export const CHECK_NUMBER_HINT = "Confira o número da casa.";

/** The address comes from OpenStreetMap (Nominatim): its attribution, next to the note, after a fill. */
export const OSM_ATTRIBUTION = { label: "Endereço: © OpenStreetMap", href: "https://www.openstreetmap.org/copyright" } as const;

/** The API call gives up after this long (the server's own Nominatim timeout is shorter). */
export const ADDRESS_FETCH_TIMEOUT_MS = 12_000;
/** One tap never takes longer than this, position and API together: some browsers never answer the position. */
export const LOCATE_GUARD_MS = 15_000;

export async function fetchAddress(
  apiUrl: string,
  coords: { lat: number; lon: number },
  fetchImpl: FetchLike,
  signal: AbortSignal = AbortSignal.timeout(ADDRESS_FETCH_TIMEOUT_MS),
): Promise<AddressAnswer> {
  try {
    const res = await fetchImpl(`${apiUrl}/api/onboarding/geocode`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ lat: coords.lat, lon: coords.lon }),
      signal,
    });
    if (res.status === 404) return { kind: "not_found" };
    if (res.status === 429) return { kind: "busy" };
    if (!res.ok) return { kind: "error" };
    const body = (await res.json()) as { address?: unknown; city?: unknown };
    const address = typeof body.address === "string" ? body.address : "";
    const city = typeof body.city === "string" ? body.city : "";
    return address || city ? { kind: "ok", address, city } : { kind: "not_found" };
  } catch {
    return { kind: "error" };
  }
}

/** The browser's `GeolocationPositionError.code`: 1 is "permission denied"; unavailable (2) and timeout (3) read the same. */
export function positionFailure(code: number): LocationFailure {
  return code === 1 ? "denied" : "position";
}

/** The failure of an API answer, in the screen's terms. A timeout or an upstream error reads like "not found". */
export function answerFailure(answer: Exclude<AddressAnswer, { kind: "ok" }>): LocationFailure {
  return answer.kind === "busy" ? "busy" : "not_found";
}

export function locationErrorMessage(failure: LocationFailure): string {
  switch (failure) {
    case "denied":
      return "Sem permissão para usar a localização. Digite o endereço.";
    case "position":
      return "Não consegui achar sua localização. Digite o endereço.";
    case "busy":
      return "Muitas buscas agora. Tente de novo em instantes.";
    default:
      return "Não achei o endereço deste lugar. Digite o endereço.";
  }
}

/** The button shows only where the browser can give a position: the API exists and the page is a secure context. */
export function canUseLocation(env: { geolocation: unknown; isSecureContext: boolean | undefined }): boolean {
  return Boolean(env.geolocation) && env.isSecureContext === true;
}

/** The form's address and city from an answer; a part the answer left empty keeps what was typed. */
export function fillAddress<T extends { address: string; city: string }>(form: T, answer: { address: string; city: string }): T {
  return { ...form, address: answer.address || form.address, city: answer.city || form.city };
}

export type LocateOutcome = { kind: "ok"; address: string; city: string } | { kind: "failed"; failure: LocationFailure };

/**
 * One tap of "Usar minha localização atual": the browser's position, then the API, under one guard timer. Some
 * browsers never call back (Firefox's "Agora não" calls neither callback), so after `guardMs` the tap ends as
 * "position" ("Não consegui achar sua localização.") and the button comes back. `onDone` runs exactly once; whatever
 * arrives after it, or after the returned cancel (the screen went away), is ignored.
 */
export function locateAddress(o: {
  getPosition: (ok: (coords: { lat: number; lon: number }) => void, fail: (code: number) => void) => void;
  fetchAddress: (coords: { lat: number; lon: number }) => Promise<AddressAnswer>;
  onDone: (outcome: LocateOutcome) => void;
  guardMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}): () => void {
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  let over = false;
  const stop = () => { over = true; clearTimer(guard); };
  const finish = (outcome: LocateOutcome) => {
    if (over) return;
    stop();
    o.onDone(outcome);
  };
  const guard = setTimer(() => finish({ kind: "failed", failure: "position" }), o.guardMs ?? LOCATE_GUARD_MS);
  try {
    o.getPosition(
      (coords) => {
        if (over) return;
        o.fetchAddress(coords).then(
          (answer) => finish(answer.kind === "ok" ? answer : { kind: "failed", failure: answerFailure(answer) }),
          () => finish({ kind: "failed", failure: "not_found" }),
        );
      },
      (code) => finish({ kind: "failed", failure: positionFailure(code) }),
    );
  } catch {
    finish({ kind: "failed", failure: "position" });
  }
  return stop;
}
