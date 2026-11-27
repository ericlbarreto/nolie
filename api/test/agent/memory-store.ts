import { DEFAULT_PREFS, type AgentStore, type Prefs } from "../../src/agent/store.js";

/** In-memory AgentStore with the same semantics as the Mongo one, for fast engine and router tests. */
export function createMemoryAgentStore(): AgentStore & { nudges: Map<string, Record<string, unknown>> } {
  const inbound = new Set<string>();
  const unknownAt = new Map<string, number>();
  const windows = new Map<string, Date>();
  const nudges = new Map<string, Record<string, unknown>>();
  const prefs = new Map<string, Prefs>();
  return {
    nudges,
    async claimInbound(messageId) {
      if (inbound.has(messageId)) return false;
      inbound.add(messageId);
      return true;
    },
    async claimUnknownReply(waId, now, windowMs) {
      const last = unknownAt.get(waId);
      if (last !== undefined && now.getTime() - last < windowMs) return false;
      unknownAt.set(waId, now.getTime());
      return true;
    },
    async touchWindow(caregiverId, at) {
      const cur = windows.get(caregiverId);
      if (!cur || at.getTime() > cur.getTime()) windows.set(caregiverId, at);
    },
    async lastInbound(caregiverId) {
      return windows.get(caregiverId);
    },
    async claimNudge(n) {
      if (nudges.has(n.id)) return false;
      nudges.set(n.id, { caregiver_id: n.caregiverId, person_id: n.personId, kind: n.kind, day: n.day, at: n.at });
      return true;
    },
    async recordNudge(id, outcome) {
      const cur = nudges.get(id);
      if (cur) nudges.set(id, { ...cur, ...outcome });
    },
    async countNudgesToday(caregiverId, day) {
      return [...nudges.values()].filter((n) => n.caregiver_id === caregiverId && n.day === day).length;
    },
    async getPrefs(caregiverId) {
      return { ...DEFAULT_PREFS, ...prefs.get(caregiverId) };
    },
    async setPrefs(caregiverId, patch) {
      const next = { ...DEFAULT_PREFS, ...prefs.get(caregiverId), ...patch };
      prefs.set(caregiverId, next);
      return { ...next };
    },
  };
}
