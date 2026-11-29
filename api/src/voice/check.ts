import type { Deps } from "./engine.js";
import type { ActionRow, EventRow } from "./store.js";

/** What a caregiver is asked to check before a held message runs. */
export interface MessageConfirmation {
  /** `medication`: which medicine is missing. `simple`: the agent only needs a yes or a correction. */
  kind: "simple" | "medication";
  /** What the person said the medicine is called, if anything. */
  suggested: string | null;
  medication_options: Array<{ id: string; name: string; dose: string | null; purpose: string | null }>;
}

export const MED_TYPES = ["medication_out", "medication_missed"];

const needsMedication = (ev: EventRow) => MED_TYPES.includes(ev.type) && !ev.details.medication_name;

/** Null unless the message is held and waiting for a caregiver. */
export async function confirmationOf(deps: Deps, ev: EventRow, actions: ActionRow[]): Promise<MessageConfirmation | null> {
  if (ev.status !== "pending") return null;
  if (!ev.held && !actions.some((a) => a.status === "needs_confirmation")) return null;
  const medication = needsMedication(ev);
  const suggested = ev.details.medication_suggested;
  const options = medication ? (await deps.store.medsOf(ev.elder_id)).map((m) => ({ id: m.id, name: m.name, dose: m.dose, purpose: m.purpose ?? null })) : [];
  return { kind: medication ? "medication" : "simple", suggested: typeof suggested === "string" && suggested ? suggested : null, medication_options: options };
}

/** What the caregiver chose (from the registry or typed) as details to write on the event; null when nothing usable was chosen. */
export async function medicationPatch(deps: Deps, ev: EventRow, choice: { medication_id?: string; medication_name?: string; medication_dose?: string }): Promise<Record<string, unknown> | null> {
  const clean = (x?: string) => (x ?? "").replace(/[^\p{L}\p{N} .,%/+-]/gu, "").replace(/\s+/g, " ").trim();
  if (choice.medication_id) {
    const m = (await deps.store.medsOf(ev.elder_id)).find((x) => x.id === choice.medication_id);
    if (m) return { medication_id: m.id, alias: m.alias, medication_name: m.name, medication_dose: m.dose, medication_source: "checker" };
  }
  if (clean(choice.medication_name)) return { medication_name: clean(choice.medication_name), medication_dose: clean(choice.medication_dose) || null, medication_source: "checker" };
  return null;
}

/** The WhatsApp link: writes the chosen medicine. Returns false when nothing usable was chosen. */
export async function applyMedicationChoice(deps: Deps, ev: EventRow, choice: { medication_id?: string; medication_name?: string; medication_dose?: string }): Promise<boolean> {
  const patch = await medicationPatch(deps, ev, choice);
  if (!patch) return false;
  await deps.store.setEventDetails(ev.id, patch);
  return true;
}
