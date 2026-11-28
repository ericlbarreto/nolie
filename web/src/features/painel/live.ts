import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { IncidentView, Overview } from "@nolie/shared";
import { ApiError, API_URL, apiGet, connectDashboard, PERSON_ID } from "../../lib/api";
import { applyIncidentUpdate } from "./map";

/**
 * The Painel and the incident detail on real data. Without `VITE_API_URL` none of this runs and the screens
 * keep their fixtures.
 */

const base = `/api/persons/${PERSON_ID}`;
const enabled = API_URL !== undefined;

export const useOverview = () =>
  useQuery({ queryKey: ["painel", "overview"], enabled, refetchInterval: 30_000, queryFn: () => apiGet<Overview>(`${base}/overview`) });


export const useIncident = (id: string) =>
  useQuery({
    queryKey: ["painel", "incident", id],
    enabled: enabled && !!id,
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 2,
    queryFn: () => apiGet<IncidentView>(`/api/incidents/${id}`),
  });

/** Keeps the cache fresh from `/ws/dashboard`: one connection for the Painel and the detail. */
export function usePainelLive(): void {
  const qc = useQueryClient();
  useEffect(
    () =>
      connectDashboard((event) => {
        if (event.type === "incident_updated") {
          const incident = event.incident as IncidentView;
          if (incident.person_id !== PERSON_ID) return;
          qc.setQueryData(["painel", "incident", incident.id], incident);
          qc.setQueryData<Overview>(["painel", "overview"], (o) => (o ? applyIncidentUpdate(o, incident) : o));
          void qc.invalidateQueries({ queryKey: ["painel", "timeline"] });
          void qc.invalidateQueries({ queryKey: ["painel", "incidents"] });
        } else if (event.type === "device_status") {
          // First report of a wristband we had no device for: refetch instead of guessing the rest.
          if (qc.getQueryData<Overview>(["painel", "overview"])?.device === null) void qc.invalidateQueries({ queryKey: ["painel", "overview"] });
          qc.setQueryData<Overview>(["painel", "overview"], (o) =>
            o && o.device && o.device.device_id === event.device_id
              ? {
                  ...o,
                  device: {
                    ...o.device,
                    ...(typeof event.online === "boolean" ? { online: event.online } : {}),
                    ...(typeof event.battery === "number" ? { battery: event.battery } : {}),
                    ...(typeof event.wifi_rssi === "number" ? { wifi_rssi: event.wifi_rssi } : {}),
                    ...(typeof event.last_seen_at === "string" ? { last_seen_at: event.last_seen_at } : {}),
                  },
                }
              : o,
          );
        } else if (event.type === "voice_updated") {
          void qc.invalidateQueries({ queryKey: ["voice"] });
        }
      }),
    [qc],
  );
}
