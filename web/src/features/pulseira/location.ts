import { useCallback, useEffect, useRef, useState } from "react";
import { ACCESS_CODE, API_URL, LOCATION_TOKEN, PERSON_ID } from "../../lib/api";
import { expireSession } from "../../lib/session";

/** The evaluator's access code (evaluator mode, where `LOCATION_TOKEN` is refused), or `LOCATION_TOKEN` (mode "0"). */
const BEARER = ACCESS_CODE ?? LOCATION_TOKEN;

/** "temporary": the phone could not get a fix right now (geo error 2 or 3); sharing goes on and the next reading recovers. */
export type LocationState = "off" | "asking" | "on" | "temporary" | "denied" | "unavailable";

export const MIN_INTERVAL_MS = 300_000;
export const MIN_DISTANCE_M = 50;
/** `sendNow` gives up after this, so a slow network never delays the alert flow. */
const SEND_TIMEOUT_MS = 2_500;

interface Point {
  at: number;
  lat: number;
  lng: number;
}

function distanceM(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Whether a new reading is worth posting: the first one, 5 minutes later, or 50 m away. */
export function shouldSend(last: Point | undefined, next: Point): boolean {
  if (!last) return true;
  return next.at - last.at >= MIN_INTERVAL_MS || distanceM(last, next) >= MIN_DISTANCE_M;
}

export function toReport(p: GeolocationPosition): { lat: number; lng: number; accuracy_m: number; captured_at: string } {
  return {
    lat: p.coords.latitude,
    lng: p.coords.longitude,
    accuracy_m: Math.round(p.coords.accuracy),
    captured_at: new Date(p.timestamp).toISOString(),
  };
}

/** Last geolocation error for the `?dev=1` diagnostics line. */
export const locationDebug = { lastError: "" };

export function geoErrorState(e: { code: number } | undefined): "denied" | "unavailable" {
  return e?.code === 1 ? "denied" : "unavailable";
}

async function post(report: ReturnType<typeof toReport>): Promise<boolean> {
  if (!API_URL) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_URL}/api/persons/${PERSON_ID}/location`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(BEARER ? { authorization: `Bearer ${BEARER}` } : {}) },
      body: JSON.stringify(report),
      signal: controller.signal,
    });
    if (res.status === 401 && ACCESS_CODE) expireSession();
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Best effort: the server forgets the last point. A failure (offline, old API) never blocks stopping. */
async function forget(): Promise<void> {
  if (!API_URL) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    await fetch(`${API_URL}/api/persons/${PERSON_ID}/location`, {
      method: "DELETE",
      headers: BEARER ? { authorization: `Bearer ${BEARER}` } : {},
      signal: controller.signal,
    });
  } catch {
    /* the point then ages out after 6 h, or goes with an API restart */
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Shares the wristband phone's location with the API. Only the /pulseira screen uses it, so it is always
 * the wearer's phone, never the caregiver's. `start` must come from a user tap (the browser asks consent).
 */
export function useLocationSharing(): {
  state: LocationState;
  lastSentAt?: Date;
  start(): void;
  stop(): void;
  sendNow(): Promise<void>;
} {
  const [state, setState] = useState<LocationState>("off");
  const [lastSentAt, setLastSentAt] = useState<Date | undefined>();
  const watchId = useRef<number | undefined>(undefined);
  const latest = useRef<GeolocationPosition | undefined>(undefined);
  const lastSent = useRef<Point | undefined>(undefined);
  /** A POST on the way: watch readings do not start another one before it succeeds or fails (offline). */
  const inFlight = useRef(false);
  /** The POST on the way, so a stop deletes only after it landed (or the point would come back). */
  const sending = useRef<Promise<unknown>>(Promise.resolve());
  /** Bumped on every stop: a POST that answers after a stop does not count as the last sent point. */
  const generation = useRef(0);

  const send = useCallback(async (p: GeolocationPosition) => {
    inFlight.current = true;
    const gen = generation.current;
    const request = post(toReport(p));
    sending.current = request.catch(() => {});
    try {
      const ok = await request;
      if (ok && gen === generation.current) {
        lastSent.current = { at: p.timestamp, lat: p.coords.latitude, lng: p.coords.longitude };
        setLastSentAt(new Date());
      }
    } finally {
      inFlight.current = false;
    }
  }, []);

  const stop = useCallback(() => {
    if (watchId.current !== undefined) navigator.geolocation?.clearWatch(watchId.current);
    watchId.current = undefined;
    latest.current = undefined;
    // Sharing again starts from scratch: the first reading is sent at once, not compared with an old point.
    lastSent.current = undefined;
    generation.current += 1;
    setState("off");
    void sending.current.then(forget);
  }, []);

  const start = useCallback(() => {
    if (watchId.current !== undefined) return;
    if (!("geolocation" in navigator) || !navigator.geolocation) {
      setState("unavailable");
      return;
    }
    setState("asking");
    watchId.current = navigator.geolocation.watchPosition(
      (p) => {
        latest.current = p;
        setState("on");
        const next = { at: p.timestamp, lat: p.coords.latitude, lng: p.coords.longitude };
        if (!inFlight.current && shouldSend(lastSent.current, next)) void send(p);
      },
      (e) => {
        // Only a refusal ends the sharing; no fix or a timeout is transient: keep watching.
        locationDebug.lastError = `${e.code} ${e.message}`.slice(0, 80);
        if (geoErrorState(e) === "denied") {
          if (watchId.current !== undefined) navigator.geolocation.clearWatch(watchId.current);
          watchId.current = undefined;
          setState("denied");
        } else {
          setState("temporary");
        }
      },
      { enableHighAccuracy: true },
    );
  }, [send]);

  const sendNow = useCallback(async () => {
    try {
      const p = latest.current;
      if (p) await send(p);
    } catch {
      /* never throws */
    }
  }, [send]);

  useEffect(() => () => {
    if (watchId.current !== undefined) navigator.geolocation?.clearWatch(watchId.current);
  }, []);

  return { state, lastSentAt, start, stop, sendNow };
}
