import type { QueryClient } from "@tanstack/react-query";
import { PERSON_ID } from "../../lib/api";
import { isSendablePhone, phoneDigits } from "./phone";

/** The "Médicos" tab's rules: the checks before saving and what each refusal from the server means. */

export const doctorsKey = ["settings", "doctors"] as const;
export const doctorsPath = `/api/persons/${PERSON_ID}/doctors`;

export interface Doctor { id: string; name: string; specialty: string | null; phone: string }
export interface DoctorForm { name: string; specialty: string; phone: string }

export const NAME_MAX = 80;

/** Canonical values (ascii, as the API stores them), in the API's order. */
export const SPECIALTIES = [
  "cardiologista", "dentista", "ortopedista", "oftalmologista", "dermatologista", "neurologista", "geriatra", "urologista", "ginecologista",
  "endocrinologista", "psiquiatra", "pediatra", "fisioterapeuta", "clinico geral", "otorrinolaringologista", "nutricionista", "oncologista", "reumatologista",
] as const;

/** The text shown for a canonical specialty: capitalised, with accents where Portuguese needs them. */
export function specialtyLabel(value: string): string {
  const text = value === "clinico geral" ? "clínico geral" : value;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const PHONE_ERROR = "Informe o telefone com DDD, por exemplo +55 81 99999-0001.";

export function validateDoctor(form: DoctorForm): string | null {
  const name = form.name.trim();
  if (!name) return "Digite o nome do médico.";
  if (name.length > NAME_MAX) return "Nome muito longo.";
  if (!isSendablePhone(form.phone)) return PHONE_ERROR;
  return null;
}

/** The body to create or edit a doctor: trimmed, the phone in international format. An empty specialty clears it. */
export const toDoctorBody = (form: DoctorForm) => ({ name: form.name.trim(), specialty: form.specialty, phone: `+${phoneDigits(form.phone)}` });

export function doctorError(code: string | undefined): string {
  switch (code) {
    case "doctor_not_found": return "Esse médico não está mais cadastrado. Recarregue a página.";
    case "invalid_request":
    case "invalid body": return "Confira os campos: o servidor não aceitou.";
    case "person_not_found":
    case "unknown person": return "Não encontrei esse cadastro no servidor.";
    default: return "Não consegui salvar agora.";
  }
}

/** After any write: the Agente and the voice flow read the doctors too. */
export async function invalidateDoctors(qc: QueryClient) {
  await Promise.all([doctorsKey, ["voice"]].map((queryKey) => qc.invalidateQueries({ queryKey })));
}
