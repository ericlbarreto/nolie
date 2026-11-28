import { MED_TYPES, medicationPatch } from "../../voice/check.js";
import { confirmEvent, type Deps } from "../../voice/engine.js";
import type { Option } from "./choice.js";

export interface HeldMedication { eventId: string; personId: string; quote: string; options: Option[] }

export interface ClarifyPort {
  /** Held medication messages with no medicine yet. */
  held(personId: string): Promise<HeldMedication[]>;
  resolve(eventId: string, choice: { medication_id?: string; medication_name?: string }): Promise<"ok" | "not_waiting" | "invalid">;
}

const LOOKBACK_MS = 7 * 24 * 3600_000;

/**
 * The clarification path over the voice module. It resolves a held medicine exactly like the one-time link
 * (`POST /v1/check/:token/medication`): one atomic claim, then the same confirm, reverted if the confirm fails.
 * `confirm` is a seam for tests.
 */
export function createClarifyPort(deps: Deps, o: { confirm?: typeof confirmEvent } = {}): ClarifyPort {
  const confirm = o.confirm ?? confirmEvent;
  const { store } = deps;
  return {
    async held(personId) {
      const now = deps.now();
      const events = await store.eventsBetween(personId, new Date(now.getTime() - LOOKBACK_MS).toISOString(), now.toISOString());
      const waiting = events.filter((e) => e.held && e.status === "pending" && MED_TYPES.includes(e.type) && !e.details.medication_name);
      if (!waiting.length) return [];
      const options = (await store.medsOf(personId)).map((m) => ({ id: m.id, name: m.name, dose: m.dose, purpose: m.purpose ?? null }));
      return waiting.map((e) => ({ eventId: e.id, personId, quote: e.raw_quote, options }));
    },
    async resolve(eventId, choice) {
      const ev = await store.getEvent(eventId);
      if (!ev || ev.status !== "pending") return "not_waiting";
      const patch = await medicationPatch(deps, ev, { medication_id: choice.medication_id, medication_name: choice.medication_name });
      if (!patch) return "invalid";
      if (!(await store.claimPendingEvent(ev.id, "confirmed", patch))) return "not_waiting";
      try { await confirm(deps, ev.id, { fromChecker: true, wait: false }); } catch (e) { await store.revertClaimedToPending(ev.id); throw e; }
      return "ok";
    },
  };
}
