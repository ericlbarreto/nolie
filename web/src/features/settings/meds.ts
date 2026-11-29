import type { QueryClient } from "@tanstack/react-query";
import { PERSON_ID } from "../../lib/api";

/** The "Remédios" tab's rules: the checks before saving and what each refusal from the server means. */

/** Outside ["voice"]: the live events invalidate ["voice"] and would wipe what is being edited. */
export const medsKey = ["settings", "medications"] as const;
export const medsPath = `/api/persons/${PERSON_ID}/medications`;

export interface Medication { id: string; name: string; dose: string | null; purpose: string | null; stock_status?: string | null }
export interface MedForm { name: string; dose: string; purpose: string }

export const NAME_MAX = 60;
export const DOSE_MAX = 30;
export const PURPOSE_MAX = 80;

export function validateMed(form: MedForm): string | null {
  const name = form.name.trim();
  if (!name) return "Digite o nome do remédio.";
  if (name.length > NAME_MAX) return "Nome muito longo.";
  if (form.dose.trim().length > DOSE_MAX) return "Dose muito longa.";
  if (form.purpose.trim().length > PURPOSE_MAX) return "Texto muito longo em “Para que serve”.";
  return null;
}

/** The body to create a medicine: trimmed, with empty dose and purpose left out. */
export function toMedBody(form: MedForm): { name: string; dose?: string; purpose?: string } {
  const dose = form.dose.trim();
  const purpose = form.purpose.trim();
  return { name: form.name.trim(), ...(dose ? { dose } : {}), ...(purpose ? { purpose } : {}) };
}

/** The body to edit a medicine: every field is sent, so an emptied dose or purpose is cleared on the server. */
export const toMedPatch = (form: MedForm) => ({ name: form.name.trim(), dose: form.dose.trim(), purpose: form.purpose.trim() });

export function medError(code: string | undefined): string {
  switch (code) {
    case "medication_exists": return "Esse remédio já está cadastrado.";
    case "medication_not_found": return "Esse remédio não está mais cadastrado. Recarregue a página.";
    case "invalid_request":
    case "invalid body": return "Confira os campos: o servidor não aceitou.";
    case "person_not_found":
    case "unknown person": return "Não encontrei esse cadastro no servidor.";
    default: return "Não consegui salvar agora.";
  }
}

/** After any write: the Agente and the voice flow read the medicines too. */
export async function invalidateMeds(qc: QueryClient) {
  await Promise.all([medsKey, ["voice"]].map((queryKey) => qc.invalidateQueries({ queryKey })));
}
