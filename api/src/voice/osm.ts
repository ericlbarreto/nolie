import { geoCacheKey, type Store } from "./store.js";
import type { Pharmacy, PharmacyProvider } from "./providers.js";

/**
 * Farmacias perto via OpenStreetMap: Nominatim (endereco -> coordenadas) + Overpass (amenity=pharmacy).
 * Politica do Nominatim: User-Agent que identifique o app e no maximo 1 requisicao por segundo,
 * por isso o geocoding fica em cache no banco. Privacidade: vai so "rua, cidade" (nunca o nome do idoso).
 * Cobertura do OSM e incompleta: o resultado pode nao listar todas as farmacias.
 */
const UA = "nolie-escuta-api/0.1 (hackathon PoC)";
/** Instancias publicas variam de disponibilidade: tenta em ordem, cada uma com tempo curto. */
export const OVERPASS_MIRRORS = [
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

export function haversineM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

interface OverpassEl {
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

export function parseOverpass(elements: OverpassEl[], origin: { lat: number; lon: number }, limit = 3): Pharmacy[] {
  const out: Array<Pharmacy & { _d: number }> = [];
  for (const e of elements) {
    const lat = e.lat ?? e.center?.lat;
    const lon = e.lon ?? e.center?.lon;
    if (lat === undefined || lon === undefined) continue;
    const t = e.tags ?? {};
    const street = t["addr:street"];
    const num = t["addr:housenumber"];
    const d = haversineM(origin, { lat, lon });
    out.push({
      name: t.name ?? t.brand ?? "Farmácia",
      address: street ? `${street}${num ? `, ${num}` : ""}` : "endereço não informado",
      distance_m: d,
      phone: t.phone ?? t["contact:phone"],
      opening_hours: t.opening_hours,
      route_url: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`,
      lat,
      lon,
      _d: d,
    });
  }
  return out
    .sort((a, b) => a._d - b._d)
    .slice(0, limit)
    .map(({ _d, ...p }) => p);
}

export function osmPharmacies(o: { store: Store; now: () => Date; fetchImpl?: typeof fetch; timeoutMs?: number; mirrors?: string[] }): PharmacyProvider {
  const f = o.fetchImpl ?? fetch;
  const timeoutMs = o.timeoutMs ?? 8000;
  const mirrors = o.mirrors ?? OVERPASS_MIRRORS;

  async function geocode(address: string, city: string): Promise<{ lat: number; lon: number } | null> {
    const key = geoCacheKey(address, city);
    const cached = await o.store.getGeo(key);
    if (cached) return { lat: cached.lat, lon: cached.lon };
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=br&q=${encodeURIComponent(`${address}, ${city}`)}`;
    const res = await f(url, { headers: { "user-agent": UA, "accept-language": "pt-BR" }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`nominatim_http_${res.status}`);
    const arr = (await res.json()) as Array<{ lat: string; lon: string }>;
    if (!arr.length) return null;
    const first = arr[0]!;
    const p = { lat: Number(first.lat), lon: Number(first.lon) };
    await o.store.putGeo(key, p.lat, p.lon, o.now().toISOString());
    return p;
  }

  async function overpass(p: { lat: number; lon: number }, radius: number): Promise<OverpassEl[]> {
    const q = `[out:json][timeout:15];nwr["amenity"="pharmacy"](around:${radius},${p.lat},${p.lon});out center tags 40;`;
    let last: unknown = new Error("overpass_unavailable");
    for (const url of mirrors) {
      try {
        const res = await f(url, {
          method: "POST",
          headers: { "user-agent": UA, "content-type": "application/x-www-form-urlencoded" },
          body: `data=${encodeURIComponent(q)}`,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) throw new Error(`overpass_http_${res.status}`);
        return ((await res.json()) as { elements?: OverpassEl[] }).elements ?? [];
      } catch (e) {
        last = e;
      }
    }
    throw last;
  }

  return {
    async nearby({ address, city }) {
      const origin = await geocode(address, city);
      if (!origin) throw new Error("address_not_found");
      let els = await overpass(origin, 1500);
      if (els.length === 0) els = await overpass(origin, 4000);
      return { source: "osm", pharmacies: parseOverpass(els, origin), origin: `${origin.lat.toFixed(5)},${origin.lon.toFixed(5)}`, home: origin };
    },
  };
}
