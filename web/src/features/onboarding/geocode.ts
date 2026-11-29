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

export async function fetchAddress(apiUrl: string, coords: { lat: number; lon: number }, fetchImpl: FetchLike): Promise<AddressAnswer> {
  try {
    const res = await fetchImpl(`${apiUrl}/api/onboarding/geocode`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ lat: coords.lat, lon: coords.lon }),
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
