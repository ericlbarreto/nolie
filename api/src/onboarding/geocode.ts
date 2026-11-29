import { SlidingWindow } from "./limits.js";

/**
 * "Usar minha localização atual" on the signup: coordinates in, "rua, número" and city out (Nominatim reverse).
 * Nominatim's policy is one request per second for the whole app and a User-Agent that names it. Coordinates and
 * answers are personal: nothing here logs them.
 */

const ADDRESS_MAX = 200;
const CITY_MAX = 80;

export type ReverseResult =
  | { ok: true; address: string; city: string }
  | { ok: false; error: "not_found" | "timeout" | "unavailable" };

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** The signup's address and city from a Nominatim `addressdetails` answer; undefined when it names neither. */
export function parseReverse(body: unknown): { address: string; city: string } | undefined {
  const a = (body as { address?: Record<string, unknown> } | null)?.address;
  if (!a || typeof a !== "object") return undefined;
  const street = text(a.road) ?? text(a.pedestrian) ?? text(a.footway) ?? text(a.neighbourhood) ?? text(a.suburb);
  const number = text(a.house_number);
  const address = street ? `${street}${number ? `, ${number}` : ""}` : "";
  const city = text(a.city) ?? text(a.town) ?? text(a.village) ?? text(a.municipality) ?? text(a.county) ?? "";
  if (!address && !city) return undefined;
  return { address: address.slice(0, ADDRESS_MAX).trim(), city: city.slice(0, CITY_MAX).trim() };
}

export async function reverseGeocode(
  coords: { lat: number; lon: number },
  o: { fetch: FetchLike; timeoutMs?: number },
): Promise<ReverseResult> {
  // Six decimals (about 10 cm) is all Nominatim needs; never an exponent or a 17-digit float in the URL.
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${coords.lat.toFixed(6)}&lon=${coords.lon.toFixed(6)}&zoom=18&addressdetails=1`;
  try {
    const res = await o.fetch(url, {
      headers: { "user-agent": "nolie-demo", "accept-language": "pt-BR" },
      signal: AbortSignal.timeout(o.timeoutMs ?? 5000),
    });
    if (!res.ok) return { ok: false, error: "unavailable" };
    const parsed = parseReverse(await res.json());
    return parsed ? { ok: true, ...parsed } : { ok: false, error: "not_found" };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    return { ok: false, error: name === "TimeoutError" || name === "AbortError" ? "timeout" : "unavailable" };
  }
}

/**
 * One Nominatim request per `intervalMs` over the whole process. A caller takes the next free slot and waits for it;
 * with `maxWaiting` already waiting, the next one is refused instead of queueing without end.
 */
export class NominatimGate {
  private nextFree = 0;
  private waiting = 0;

  constructor(private readonly o: { intervalMs?: number; maxWaiting?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}) {}

  /** Resolves true when it is this caller's turn to call Nominatim; false when too many are already waiting. */
  async take(): Promise<boolean> {
    const now = (this.o.now ?? Date.now)();
    const slot = Math.max(this.nextFree, now);
    const wait = slot - now;
    if (wait > 0 && this.waiting >= (this.o.maxWaiting ?? 3)) return false;
    this.nextFree = slot + (this.o.intervalMs ?? 1000);
    if (wait > 0) {
      this.waiting++;
      try {
        await (this.o.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))))(wait);
      } finally {
        this.waiting--;
      }
    }
    return true;
  }
}

export interface GeocodeOptions {
  /** The Nominatim call; tests inject a fake. */
  fetch?: FetchLike;
  timeoutMs?: number;
  intervalMs?: number;
  maxWaiting?: number;
  /** Per client IP, per minute. */
  perIpPerMinute?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** What the route uses: the per-IP window, the global gate and the lookup. */
export function createGeocoder(o: GeocodeOptions = {}) {
  const perIp = new SlidingWindow(o.perIpPerMinute ?? 10, 60_000);
  const gate = new NominatimGate({ intervalMs: o.intervalMs, maxWaiting: o.maxWaiting, now: o.now, sleep: o.sleep });
  const clock = () => new Date((o.now ?? Date.now)());
  return async (ip: string, coords: { lat: number; lon: number }): Promise<ReverseResult | { ok: false; error: "busy" | "too_many" }> => {
    if (!perIp.allowed(ip, clock())) return { ok: false, error: "too_many" };
    perIp.record(ip, clock());
    if (!(await gate.take())) return { ok: false, error: "busy" };
    return reverseGeocode(coords, { fetch: o.fetch ?? fetch, timeoutMs: o.timeoutMs });
  };
}
