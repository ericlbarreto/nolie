import { sessionFromApi, type Session } from "../../lib/session";
import { isSendablePhone, phoneDigits } from "../settings/phone";

/**
 * The evaluator signup of `/comecar` (pure logic; the screens are `routes/comecar.tsx` and `confirm-step.tsx`).
 * There is no WhatsApp field: the number that sends "NOLIE <code>" becomes the owner. The limits mirror the
 * API's `signupSchema` (api/src/onboarding/routes.ts).
 */

/** The waits between the WhatsApp message and the call the API accepts, in seconds. */
/** Seconds between the WhatsApp message and the call; 0 = both at once (the default). */
export const WAIT_OPTIONS = [0, 5, 30, 60, 120, 180, 300] as const;

export interface SignupForm {
  name: string;
  /** "Outra pessoa recebe a ligação": the evaluator keeps the message, someone else gets the call. */
  other: boolean;
  calleeName: string;
  calleePhone: string;
  waitS: number;
  address: string;
  city: string;
}

export const emptySignup: SignupForm = { name: "", other: false, calleeName: "", calleePhone: "", waitS: 5, address: "", city: "" };

export type SignupErrors = Partial<Record<"name" | "calleeName" | "calleePhone" | "waitS" | "address" | "city", string>>;

const NAME_MAX = 80;
const ADDRESS_MAX = 200;
const CITY_MAX = 80;

/** What is wrong with each field, in the screen's words; `{}` when the form can go. */
export function validateSignup(form: SignupForm): SignupErrors {
  const errors: SignupErrors = {};
  const name = form.name.trim();
  if (!name) errors.name = "Digite o seu nome.";
  else if (name.length > NAME_MAX) errors.name = "Nome muito longo.";
  if (form.other) {
    const calleeName = form.calleeName.trim();
    if (!calleeName) errors.calleeName = "Digite o nome de quem recebe a ligação.";
    else if (calleeName.length > NAME_MAX) errors.calleeName = "Nome muito longo.";
    if (!isSendablePhone(form.calleePhone)) errors.calleePhone = "Informe o telefone com DDD, por exemplo +55 11 91234-5678.";
  }
  if (!(WAIT_OPTIONS as readonly number[]).includes(form.waitS)) errors.waitS = "Escolha um dos tempos.";
  const address = form.address.trim();
  if (address.length < 3) errors.address = "Digite o endereço do Seu José.";
  else if (address.length > ADDRESS_MAX) errors.address = "Endereço muito longo.";
  const city = form.city.trim();
  if (city.length < 2) errors.city = "Digite a cidade.";
  else if (city.length > CITY_MAX) errors.city = "Nome da cidade muito longo.";
  return errors;
}

export interface StartBody {
  name: string;
  callee: { name: string; phone: string } | null;
  wait_s: number;
  address: string;
  city: string;
}

/** The body of `POST /api/onboarding/start`: trimmed, the other person's phone in international format. */
export function toStartBody(form: SignupForm): StartBody {
  return {
    name: form.name.trim(),
    callee: form.other ? { name: form.calleeName.trim(), phone: `+${phoneDigits(form.calleePhone)}` } : null,
    wait_s: form.waitS,
    address: form.address.trim(),
    city: form.city.trim(),
  };
}

/** "na hora", "30 s", "1 min", "2 min"… */
export function waitLabel(seconds: number): string {
  if (seconds === 0) return "na hora";
  return seconds < 60 ? `${seconds} s` : `${seconds / 60} min`;
}

/** "482913" → "482 913", easier to read and to check against the message. */
export function formatCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

/** What `POST /start` answers on success. */
export interface StartAnswer {
  pending_id: string;
  code: string;
  wa_link: string;
  expires_in_s: number;
}

export type StartFailure = { kind: "slots_full" } | { kind: "message"; text: string };

/** A refused or failed `POST /start` (`status` 0 = no answer), as the screen shows it. */
export function startError(status: number, code: string | undefined): StartFailure {
  if (status === 503 || code === "slots_full") return { kind: "slots_full" };
  if (status === 429) return { kind: "message", text: "Muitos cadastros nesta hora. Tente de novo em alguns minutos." };
  if (status === 0) return { kind: "message", text: "Não deu para falar com a Nolie agora. Confira a internet e tente de novo." };
  if (status === 400) return { kind: "message", text: "Confira os campos e tente de novo." };
  return { kind: "message", text: "Algo deu errado do nosso lado. Tente de novo em instantes." };
}

/** Where the confirmation step goes after one answer of `GET /pending/:id`. */
export type PendingOutcome =
  | { kind: "wait" }
  | { kind: "done"; session: Session }
  /** Confirmed, but the session was already handed out (once only): a new code from the same number enters it. */
  | { kind: "lost" }
  | { kind: "phone_in_use" }
  | { kind: "expired" }
  | { kind: "slots_full" };

/**
 * Reads one answer of `GET /api/onboarding/pending/:id`. The screen polls until `deadline` (ms, the code's
 * 10 minutes); a session that arrives is never dropped, even late.
 */
export function pendingOutcome(view: unknown, now: number, deadline: number): PendingOutcome {
  const v = (view ?? {}) as { status?: unknown; can_enter?: unknown; access_code?: unknown };
  switch (v.status) {
    case "done": {
      const session = typeof v.access_code === "string" ? sessionFromApi(v, v.access_code) : null;
      return session ? { kind: "done", session } : { kind: "lost" };
    }
    case "phone_in_use":
      return v.can_enter === true ? { kind: "phone_in_use" } : { kind: "expired" };
    case "expired":
      return { kind: "expired" };
    case "slots_full":
      return { kind: "slots_full" };
    default:
      return now >= deadline ? { kind: "expired" } : { kind: "wait" };
  }
}
