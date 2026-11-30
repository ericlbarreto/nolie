import type { SceneDetail, SceneStep } from "./model";

/**
 * The scene with the API that runs today. The message detail has the steps but not their times or results; the actions
 * route has, per step, when it was created and when it started to run, and its result; the outbox has when each WhatsApp
 * was written. From these the scene gets a start and an end for each lane:
 *  - start: `running_since` (before it, the step waited: the 10 s window to correct, or a caregiver);
 *  - end: the price search's `found_at`; the WhatsApp's last outbox message; quick steps (task, agenda, reminder) end
 *    where they start; a step with no end of its own ends when the family message starts (it waits for every lane).
 * Fields a newer server already sends (`started_at`, `finished_at`, `result`) win over these estimates.
 */

export interface ActionRow {
  id: string;
  event_id: string;
  kind: string;
  status: string;
  created_at?: string | null;
  running_since?: string | null;
  finished_at?: string | null;
  result?: Record<string, unknown> | null;
  error?: string | null;
}
export interface OutboxRow { action_id?: string | null; created_at: string; to_name?: string | null; status?: string; text?: string | null }

const QUICK = new Set(["todo", "calendar", "reminder", "checker_request"]);
const latest = (xs: Array<string | null | undefined>) => xs.filter((x): x is string => !!x).sort().pop() ?? null;

export function enrichFromActions(d: SceneDetail, actions: readonly ActionRow[], outbox: readonly OutboxRow[]): SceneDetail {
  const byId = new Map(actions.map((a) => [a.id, a]));
  const familyStart = actions.find((a) => a.kind === "whatsapp")?.running_since ?? null;

  const steps: SceneStep[] = d.plan.steps.map((s) => {
    const a = byId.get(s.id);
    if (!a) return s;
    const result = s.result ?? a.result ?? null;
    const started = s.started_at ?? a.running_since ?? null;
    let finished = s.finished_at ?? a.finished_at ?? null;
    if (!finished && (s.status === "done" || s.status === "failed") && started) {
      if (a.kind === "price_quote" && typeof result?.found_at === "string") finished = result.found_at;
      else if (a.kind === "whatsapp") finished = latest(outbox.filter((o) => o.action_id === a.id).map((o) => o.created_at)) ?? started;
      else if (QUICK.has(a.kind)) finished = started;
      else finished = familyStart && familyStart > started ? familyStart : started;
    }
    // The family message: what each person actually got, from the outbox.
    const sent = a.kind === "whatsapp" ? outbox.filter((o) => o.action_id === a.id && o.text).map((o) => ({ name: o.to_name ?? "", text: o.text!, status: o.status ?? "" })) : [];
    const withMessages = sent.length ? { ...(result ?? {}), messages: sent } : result;
    return { ...s, created_at: s.created_at ?? a.created_at ?? null, started_at: started, finished_at: finished, result: withMessages, error: s.error ?? a.error ?? null };
  });
  return { ...d, plan: { ...d.plan, steps } };
}
