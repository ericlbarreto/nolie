import { SEED_RECADOS } from "../../src/onboarding/seed-history.js";

/** What every new evaluator's Seu José already has (seed-history.ts): rows the counting tests add to their own. */
export const SEEDED = {
  /** One utterance and one event per recado. */
  recados: SEED_RECADOS.length,
  tasks: SEED_RECADOS.filter((r) => r.task).length,
  appointments: SEED_RECADOS.filter((r) => r.appointment).length,
  /** Every finished step: a task or an agenda entry. */
  actions: SEED_RECADOS.filter((r) => r.task).length + SEED_RECADOS.filter((r) => r.appointment).length,
};
