import { useSyncExternalStore } from "react";

/**
 * Demo state shared by every screen in this browser (and across tabs, through
 * localStorage). Until the real server drives it, this is what links the
 * virtual wristband to the dashboard.
 */
export type IncidentState = "active" | "resolved" | "none";

export interface DemoState {
  incident: IncidentState;
  /** When the current incident started (ISO), for the "há N minutos" label. */
  startedAt: string;
  resolution?: "false_alarm" | "ok_confirmed";
}

const KEY = "nolie-demo-v1";
const initial: DemoState = { incident: "active", startedAt: new Date(Date.now() - 3 * 60_000).toISOString() };
const listeners = new Set<() => void>();

function read(): DemoState {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...initial, ...(JSON.parse(raw) as Partial<DemoState>) } : initial;
  } catch {
    return initial;
  }
}

let state: DemoState = read();

function emit() {
  for (const l of listeners) l();
}

export function setDemo(patch: Partial<DemoState>) {
  state = { ...state, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage can be blocked; the in-memory state still works */
  }
  emit();
}

export const demoActions = {
  startIncident: () => setDemo({ incident: "active", startedAt: new Date().toISOString(), resolution: undefined }),
  falseAlarm: () => setDemo({ incident: "resolved", resolution: "false_alarm" }),
  resolve: () => setDemo({ incident: "resolved", resolution: "ok_confirmed" }),
  clear: () => setDemo({ incident: "none", resolution: undefined }),
};

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) {
      state = read();
      emit();
    }
  });
}

export function useDemo(): DemoState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}
