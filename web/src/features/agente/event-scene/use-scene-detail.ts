import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet, API_URL, PERSON_ID } from "../../../lib/api";
import { useMessageDetail } from "../agent-steps";
import { enrichFromActions, type ActionRow, type OutboxRow } from "./enrich";
import type { SceneDetail } from "./model";

/**
 * The message detail plus the times and results of its steps (from the actions route and the outbox of today's API).
 * Every query lives under ["voice"], so the live updates (`voice_updated`) refresh the scene while the agent works.
 */
export function useSceneDetail(eventId: string | undefined): { scene: SceneDetail | undefined; ready: boolean; failed: boolean } {
  const detail = useMessageDetail(eventId);
  const d = detail.data as unknown as SceneDetail | undefined;
  const ids = d?.plan?.steps.map((s) => s.id).filter(Boolean).join(",") ?? "";
  const actions = useQuery({
    queryKey: ["voice", "scene-actions", eventId, ids],
    enabled: API_URL !== undefined && ids.length > 0,
    queryFn: () => apiGet<ActionRow[] | { items: ActionRow[] }>(`/api/voice/v1/elders/${PERSON_ID}/actions?ids=${encodeURIComponent(ids)}`).then((r) => (Array.isArray(r) ? r : r.items ?? [])),
  });
  const hasFamily = d?.plan?.steps.some((s) => s.kind === "whatsapp") ?? false;
  const outbox = useQuery({
    queryKey: ["voice", "scene-outbox"],
    enabled: API_URL !== undefined && hasFamily,
    queryFn: () => apiGet<OutboxRow[] | { items: OutboxRow[] }>(`/api/voice/v1/elders/${PERSON_ID}/outbox`).then((r) => (Array.isArray(r) ? r : r.items ?? [])),
  });
  const scene = useMemo(() => {
    if (!d?.plan) return undefined;
    // Without the times the scene still works (states only, no counter and no replay).
    return actions.data ? enrichFromActions(d, actions.data, outbox.data ?? []) : d;
  }, [d, actions.data, outbox.data]);
  // Ready when the times arrived (or cannot): the scene shows once, whole, instead of the counter popping in later.
  const timesSettled = !ids || actions.isSuccess || actions.isError;
  const outboxSettled = !hasFamily || outbox.isSuccess || outbox.isError;
  return { scene, ready: !!scene && timesSettled && outboxSettled, failed: detail.isError };
}
