import type { NearbyPharmacy } from "./data";

export type LatLon = { lat: number; lon: number };
export type Located = NearbyPharmacy & LatLon;

export const isLocated = (p: NearbyPharmacy): p is Located => typeof p.lat === "number" && typeof p.lon === "number";

/** Bounding box [[south, west], [north, east]] of the given points, or null when there are none. */
export function boundsOf(points: LatLon[]): [[number, number], [number, number]] | null {
  if (!points.length) return null;
  const lats = points.map((p) => p.lat);
  const lons = points.map((p) => p.lon);
  return [
    [Math.min(...lats), Math.min(...lons)],
    [Math.max(...lats), Math.max(...lons)],
  ];
}
