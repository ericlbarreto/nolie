import { useLayoutEffect, useRef, useState } from "react";
import type { NearbyPharmacy } from "./data";

/**
 * The home and the pharmacies around it on an OpenStreetMap background, drawn with plain tiles (no map library).
 * Only the tile images go to OpenStreetMap: they reveal the neighbourhood shown, the same area the pharmacy search
 * already sent to it. The map is a picture to orient the family; the list below has the links.
 */

const TILE = 256;
/** Room around the points: labels sit above the pins and spread sideways. */
const PAD_X = 110;
const PAD_Y = 34;

function worldPx(lat: number, lon: number, z: number) {
  const scale = TILE * 2 ** z;
  const r = (lat * Math.PI) / 180;
  return { x: ((lon + 180) / 360) * scale, y: ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * scale };
}

/** The closest zoom that fits every point in the box, with some room for the labels. */
export function fitZoom(points: Array<{ lat: number; lon: number }>, width: number, height: number): number {
  const padX = Math.min(PAD_X, width * 0.25); // a phone is too narrow for the full side room
  for (let z = 18; z >= 3; z--) {
    const px = points.map((p) => worldPx(p.lat, p.lon, z));
    const w = Math.max(...px.map((p) => p.x)) - Math.min(...px.map((p) => p.x));
    const h = Math.max(...px.map((p) => p.y)) - Math.min(...px.map((p) => p.y));
    if (w <= width - 2 * padX && h <= height - 2 * PAD_Y) return z;
  }
  return 3;
}

type Located = NearbyPharmacy & { lat: number; lon: number };
const located = (p: NearbyPharmacy): p is Located => typeof p.lat === "number" && typeof p.lon === "number";

export function PharmacyMap({ home, pharmacies, height = 280 }: { home: { lat: number; lon: number }; pharmacies: NearbyPharmacy[]; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pins = pharmacies.filter(located);
  const points = [home, ...pins];
  const z = width ? fitZoom(points, width, height) : 15;
  const px = points.map((p) => worldPx(p.lat, p.lon, z));
  const cx = (Math.min(...px.map((p) => p.x)) + Math.max(...px.map((p) => p.x))) / 2;
  // A bit lower than the middle: the labels stand above their pins.
  const cy = (Math.min(...px.map((p) => p.y)) + Math.max(...px.map((p) => p.y))) / 2 - 12;
  const left = cx - width / 2;
  const top = cy - height / 2;
  const tiles: Array<{ x: number; y: number }> = [];
  if (width)
    for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + width) / TILE); tx++)
      for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + height) / TILE); ty++) tiles.push({ x: tx, y: ty });
  const at = (p: { lat: number; lon: number }) => {
    const w = worldPx(p.lat, p.lon, z);
    return { left: w.x - left, top: w.y - top };
  };
  const label = pins.map((p) => p.name).join(", ");

  return (
    <div ref={ref} role="img" aria-label={`Mapa: a casa do Seu José e ${pins.length === 1 ? "a farmácia" : "as farmácias"} perto (${label}).`} className="relative overflow-hidden rounded-xl bg-[#EEF1F4]" style={{ height }}>
      {tiles.map((t) => {
        const n = 2 ** z;
        const x = ((t.x % n) + n) % n;
        return (
          <img
            key={`${t.x}-${t.y}`}
            src={`https://tile.openstreetmap.org/${z}/${x}/${t.y}.png`}
            alt=""
            draggable={false}
            className="pointer-events-none absolute max-w-none select-none [filter:saturate(0.35)_contrast(0.95)]"
            style={{ left: t.x * TILE - left, top: t.y * TILE - top, width: TILE, height: TILE }}
          />
        );
      })}
      {pins.map((p, i) => {
        const pos = at(p);
        const first = i === 0;
        return (
          <span key={`${p.name}-${i}`} className="absolute flex -translate-x-1/2 -translate-y-full flex-col items-center" style={pos}>
            <span className={`max-w-[150px] truncate rounded-full px-2.5 py-1 text-[12px] leading-4 font-semibold whitespace-nowrap shadow-[0_2px_6px_rgba(29,23,41,0.2)] ${first ? "bg-ink text-white" : "border border-rule bg-white text-ink"}`}>{p.name}</span>
            <span className={`mt-0.5 size-2 rounded-full ring-2 ring-white ${first ? "bg-ink" : "bg-ink-muted"}`} />
          </span>
        );
      })}
      <span className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-full border-2 border-ink bg-white px-2.5 py-1 text-[12px] leading-4 font-semibold whitespace-nowrap text-ink shadow-[0_2px_6px_rgba(29,23,41,0.2)]" style={at(home)}>
        Casa do Seu José
      </span>
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="absolute right-0 bottom-0 rounded-tl bg-white/85 px-1.5 py-0.5 text-[10px] leading-3 text-ink-muted">
        © OpenStreetMap
      </a>
    </div>
  );
}

/** Whether there is enough to draw the map: the home and at least one pharmacy with coordinates. */
export const canMap = (home: { lat: number; lon: number } | undefined, pharmacies: NearbyPharmacy[] | undefined): home is { lat: number; lon: number } =>
  !!home && !!pharmacies?.some(located);
