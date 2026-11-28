import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { DayTimeline, IncidentView, Overview } from "@nolie/shared";
import { ApiError, API_URL, apiGet, connectDashboard, PERSON_ID } from "../../lib/api";
import type { ApiInsights } from "../agente/live";
import { applyIncidentUpdate, type ApiMessage, type ApiTask } from "./map";

/**
 * The Painel and the incident detail on real data. Without `VITE_API_URL` none of this runs and the screens
 * keep their fixtures.
 */

const base = `/api/persons/${PERSON_ID}`;
const enabled = API_URL !== undefined;

export const useOverview = () =>
  useQuery({ queryKey: ["painel", "overview"], enabled, refetchInterval: 30_000, queryFn: () => apiGet<Overview>(`${base}/overview`) });

/** `date` is YYYY-MM-DD in São Paulo time; omitted means today. */
export const useTimeline = (date?: string) =>
  useQuery({
    queryKey: ["painel", "timeline", date],
    enabled,
    refetchInterval: 60_000,
    queryFn: () => apiGet<DayTimeline>(`${base}/timeline${date ? `?date=${date}` : ""}`),
  });

export const useIncident = (id: string) =>
  useQuery({
    queryKey: ["painel", "incident", id],
    enabled: enabled && !!id,
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 2,
    queryFn: () => apiGet<IncidentView>(`/api/incidents/${id}`),
  });

/** A voice route that answers 404 (the API runs without MongoDB) is "not available", not an error. */
async function voiceGet<T>(path: string): Promise<T | null> {
  try {
    return await apiGet<T>(path);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}
const voiceQuery = <T,>(key: string, path: string) => ({
  queryKey: ["voice", "painel", key],
  enabled,
  retry: false,
  refetchInterval: 60_000,
  queryFn: () => voiceGet<T>(`${base}${path}`),
});

export interface VoiceDay { messages: ApiMessage[]; tasks: ApiTask[]; insights: ApiInsights }

/** Today's recados, the open tasks and the week's insights; `undefined` while loading or when the voice side is off. */
export function useVoiceDay(): VoiceDay | undefined {
  const messages = useQuery(voiceQuery<{ items: ApiMessage[] }>("messages", "/messages?range=day"));
  const tasks = useQuery(voiceQuery<{ items: ApiTask[] }>("tasks", "/tasks?status=open"));
  const insights = useQuery(voiceQuery<ApiInsights>("insights", "/insights"));
  return useMemo(
    () => (messages.data && tasks.data && insights.data ? { messages: messages.data.items, tasks: tasks.data.items, insights: insights.data } : undefined),
    [messages.data, tasks.data, insights.data],
  );
}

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

/** Recados of one day: today shares the cache with `useVoiceDay`, other days ask `?date=`. */
export const useDayMessages = (date: string, today: string) =>
  useQuery(voiceQuery<{ items: ApiMessage[] }>(date === today ? "messages" : `messages-${date}`, date === today ? "/messages?range=day" : `/messages?date=${date}`));

/** The last 7 days of recados: the calendar's dots and the "waiting for a check" count. */
export const useWeekMessages = () => useQuery(voiceQuery<{ items: ApiMessage[] }>("messages-week", "/messages?range=week"));
