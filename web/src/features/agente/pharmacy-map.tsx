import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useMemo } from "react";
import { MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet";
import { mapsUrl, type NearbyPharmacy } from "./data";
import { boundsOf, isLocated, type LatLon } from "./map-points";

/**
 * The home and the pharmacies around it on Esri's light gray basemap (no API key), drawn with Leaflet.
 * Only the tile images go to Esri: they reveal the neighbourhood shown, the same area the pharmacy search already
 * sent out. Pins are numbered to match the list below the map.
 */

const pharmacyIcon = (n: number) =>
  L.divIcon({
    className: "",
    html: `<span style="display:flex;width:28px;height:28px;align-items:center;justify-content:center;border-radius:9999px;background:#4a2c82;color:#fff;border:2px solid #fff;box-shadow:0 2px 6px rgba(29,23,41,.3);font:600 13px/1 Onest,system-ui,sans-serif">${n}</span>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -16],
  });

const homeIcon = L.divIcon({
  className: "",
  html: `<span style="display:flex;width:28px;height:28px;align-items:center;justify-content:center;border-radius:9999px;background:#1d1729;color:#fff;border:2px solid #fff;box-shadow:0 2px 6px rgba(29,23,41,.3)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-8 9 8"/><path d="M5 10v10h5v-6h4v6h5V10"/></svg></span>`,
  iconSize: [28, 28],
  iconAnchor: [14, 14],
  popupAnchor: [0, -16],
});

function FitBounds({ points }: { points: LatLon[] }) {
  const map = useMap();
  const key = points.map((p) => `${p.lat},${p.lon}`).join("|");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    const b = boundsOf(points);
    if (b) map.fitBounds(b, { padding: [36, 36], maxZoom: 16 });
  }, [map, key]);
  return null;
}

export function PharmacyMap({ home, pharmacies }: { home: LatLon; pharmacies: NearbyPharmacy[] }) {
  // The number is the position in the full list, so the pins match the rows even when one lacks coordinates.
  const pins = useMemo(() => pharmacies.map((p, i) => ({ p, n: i + 1 })).filter((x) => isLocated(x.p)), [pharmacies]);
  const points = [home, ...pins.map((x) => x.p as LatLon)];
  const label = pins.map((x) => x.p.name).join(", ");

  return (
    <div role="group" aria-label={`Mapa das farmácias perto de casa: ${label}.`} className="relative z-0 h-[220px] overflow-hidden rounded-xl border border-rule isolate sm:h-[260px]">
      <MapContainer center={[home.lat, home.lon]} zoom={15} maxZoom={16} scrollWheelZoom={false} zoomControl dragging style={{ height: "100%", width: "100%" }}>
        <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}" attribution="© Esri · © OpenStreetMap" maxZoom={16} />
        <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}" maxZoom={16} />
        <FitBounds points={points} />
        <Marker position={[home.lat, home.lon]} icon={homeIcon} title="Casa" alt="Casa">
          <Popup>
            <strong style={{ fontWeight: 600 }}>Casa</strong>
          </Popup>
        </Marker>
        {pins.map(({ p, n }) => (
          <Marker key={`${p.name}-${n}`} position={[p.lat as number, p.lon as number]} icon={pharmacyIcon(n)} title={p.name} alt={`${n}. ${p.name}`}>
            <Popup>
              <div style={{ display: "flex", flexDirection: "column", gap: 2, font: "14px/20px Onest,system-ui,sans-serif" }}>
                <strong style={{ fontWeight: 600 }}>{p.name}</strong>
                {p.distance && <span style={{ color: "#5a5466" }}>{p.distance}</span>}
                <a href={p.routeUrl ?? mapsUrl(`${p.name}, ${p.address}`)} target="_blank" rel="noreferrer" style={{ color: "#4a2c82", fontWeight: 600 }}>
                  Ver rota →
                </a>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}

/** Whether there is enough to draw the map: the home and at least one pharmacy with coordinates. */
export const canMap = (home: LatLon | undefined, pharmacies: NearbyPharmacy[] | undefined): home is LatLon => !!home && !!pharmacies?.some(isLocated);
