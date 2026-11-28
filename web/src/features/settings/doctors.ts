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

/** The select's value for a specialty saved before the list existed that matches none of it. */
export const LEGACY_SPECIALTY = "__antiga__";

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().split(/\s+/).filter(Boolean);
const prefixLength = (a: string, b: string) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
/** Same word or same stem: "cardiologia"/"cardiologista", "clinica"/"clinico", "otorrino"/"otorrinolaringologista". */
const sameStem = (a: string, b: string) => a === b || (prefixLength(a, b) >= 5 && prefixLength(a, b) >= Math.min(a.length, b.length) - 4);

/**
 * What the select shows for a stored specialty. A doctor saved before this list may hold free text ("Cardiologia"):
 * it becomes the one canonical value it clearly means (case, accents and the name of the field ignored); when none
 * or more than one fits it is an old value (`legacy`), shown as its own option so the doctor can still be edited.
 */
export function specialtyChoice(stored: string | null): { value: string; legacy: string | null } {
  const words = plain(stored ?? "");
  if (!words.length) return { value: "", legacy: null };
  const fits = SPECIALTIES.filter((sp) => {
    const target = sp.split(" ");
    return target.length === words.length && target.every((w, i) => sameStem(words[i]!, w));
  });
  const exact = fits.find((sp) => sp === words.join(" "));
  if (exact || fits.length === 1) return { value: exact ?? fits[0]!, legacy: null };
  return { value: LEGACY_SPECIALTY, legacy: stored!.trim() };
}

export const PHONE_ERROR = "Informe o telefone com DDD, por exemplo +55 81 99999-0001.";

export function validateDoctor(form: DoctorForm): string | null {
  const name = form.name.trim();
  if (!name) return "Digite o nome do médico.";
  if (name.length > NAME_MAX) return "Nome muito longo.";
  if (!isSendablePhone(form.phone)) return PHONE_ERROR;
  return null;
}

/**
 * The body to create or edit a doctor: trimmed, the phone in international format. An empty specialty clears it.
 * An old specialty the user kept is not sent, so the server leaves it as it is (nothing is erased behind their back).
 */
export function toDoctorBody(form: DoctorForm): { name: string; specialty?: string; phone: string } {
  const body = { name: form.name.trim(), phone: `+${phoneDigits(form.phone)}` };
  return form.specialty === LEGACY_SPECIALTY ? body : { name: body.name, specialty: form.specialty, phone: body.phone };
}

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
