import { CLARIFICATION_TTL_MS, DEFAULT_PREFS, type AgentStore, type Clarification, type Prefs, type Proposal } from "../../src/agent/store.js";

/** In-memory AgentStore with the same semantics as the Mongo one, for fast engine and router tests. */
export function createMemoryAgentStore(): AgentStore & { nudges: Map<string, Record<string, unknown>>; consultations: Array<{ id: string; personId: string; caregiverId: string; appointmentId: null; transcript: string; createdAt: Date }> } {
  const inbound = new Set<string>();
  const unknownAt = new Map<string, number>();
  const windows = new Map<string, Date>();
  const nudges = new Map<string, Record<string, unknown>>();
  const prefs = new Map<string, Prefs>();
  const proposals = new Map<string, Proposal>();
  const clarifications = new Map<string, Clarification>();
  const modes = new Map<string, { mode: string; expiresAt: Date }>();
  const consultations: Array<{ id: string; personId: string; caregiverId: string; appointmentId: null; transcript: string; createdAt: Date }> = [];
  let seq = 0;
  return {
    nudges,
    consultations,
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
    async createProposal(p) {
      const id = `prop_${(++seq).toString(16).padStart(10, "0")}`;
      const made: Proposal = { ...p, id, status: "open" };
      proposals.set(id, made);
      return { ...made };
    },
    async getProposal(id) {
      const p = proposals.get(id);
      return p && { ...p };
    },
    async openProposalFor(caregiverId, now) {
      const open = [...proposals.values()].filter((p) => p.caregiverId === caregiverId && p.status === "open" && p.expiresAt > now);
      open.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return open[0] && { ...open[0] };
    },
    async takeProposal(id, caregiverId, to, now) {
      const p = proposals.get(id);
      if (!p || p.caregiverId !== caregiverId || p.status !== "open" || p.expiresAt <= now) return undefined;
      p.status = to;
      return { ...p };
    },
    async claimClarification(c) {
      const key = `${c.eventId}|${c.caregiverId}`;
      if (clarifications.has(key)) return false;
      clarifications.set(key, { ...c, status: "open", awaitingName: false });
      return true;
    },
    async openClarificationFor(caregiverId, now) {
      const open = [...clarifications.values()].filter((c) => c.caregiverId === caregiverId && c.status === "open" && c.askedAt.getTime() > now.getTime() - CLARIFICATION_TTL_MS);
      open.sort((a, b) => b.askedAt.getTime() - a.askedAt.getTime());
      return open[0] && { ...open[0] };
    },
    async updateClarification(eventId, caregiverId, patch) {
      const cur = clarifications.get(`${eventId}|${caregiverId}`);
      if (cur) clarifications.set(`${eventId}|${caregiverId}`, { ...cur, ...patch });
    },
    async setMode(caregiverId, mode, expiresAt) {
      modes.set(caregiverId, { mode, expiresAt });
    },
    async getMode(caregiverId) {
      const m = modes.get(caregiverId);
      return m && { ...m };
    },
    async clearMode(caregiverId) {
      modes.delete(caregiverId);
    },
    async saveConsultation(c) {
      const id = `cons_${(++seq).toString(16).padStart(10, "0")}`;
      consultations.push({ id, personId: c.personId, caregiverId: c.caregiverId, appointmentId: null, transcript: c.transcript, createdAt: c.at });
      return { id };
    },
    async consultationsSince(personId, fromIso) {
      return consultations
        .filter((c) => c.personId === personId && c.createdAt.getTime() >= Date.parse(fromIso))
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((c) => ({ id: c.id, at: c.createdAt.toISOString(), appointmentTitle: null, transcript: c.transcript }));
    },
    async deleteConsultation(personId, id) {
      const i = consultations.findIndex((c) => c.id === id && c.personId === personId);
      if (i < 0) return false;
      consultations.splice(i, 1);
      return true;
    },
    async deletePersonData(personId, caregiverIds) {
      for (const [id, p] of proposals) if (p.personId === personId) proposals.delete(id);
      for (const [id, c] of clarifications) if (c.personId === personId) clarifications.delete(id);
      for (const [id, n] of nudges) if (n.person_id === personId) nudges.delete(id);
      for (let i = consultations.length - 1; i >= 0; i--) if (consultations[i]!.personId === personId) consultations.splice(i, 1);
      for (const id of caregiverIds) { windows.delete(id); prefs.delete(id); modes.delete(id); }
    },
  };
}
