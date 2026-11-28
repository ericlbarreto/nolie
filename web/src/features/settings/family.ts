import type { QueryClient } from "@tanstack/react-query";
import type { FamilyMember, PolicyView } from "@nolie/shared";
import { PERSON_ID } from "../../lib/api";

/**
 * The "Família" tab's rules: who can be told by which channel, the checks on the order of alerts before it is
 * saved, and what each refusal from the server means. The screens are in family-form.tsx and escalation-order.tsx.
 */

/** Outside ["voice"]: the live events invalidate ["voice"] and would wipe what is being edited. */
export const familyKey = ["settings", "family"] as const;
export const policyKey = ["painel", "policy"] as const;
export const familyPath = `/api/persons/${PERSON_ID}/family`;
export const policyPath = `/api/persons/${PERSON_ID}/escalation-policy`;

/** After any write: the family, the alert order, the Painel and "Quem cuida do quê" all show the people. */
export async function invalidateFamily(qc: QueryClient) {
  await Promise.all([familyKey, policyKey, ["painel"], ["voice"]].map((queryKey) => qc.invalidateQueries({ queryKey })));
}

export type { FamilyMember, PolicyView };
/** The channels the two switches stand for. An old `whatsapp_call` step has no switch: it must be changed. */
export type EditableChannel = "whatsapp_message" | "phone_call";
export type Channel = PolicyView["steps"][number]["channel"];
export interface Step { caregiver_id: string; channel: Channel; wait_s: number }

export const CHANNEL_LABEL: Record<EditableChannel, string> = { whatsapp_message: "WhatsApp", phone_call: "Ligação" };
export const channelLabel = (c: Channel) => (c === "whatsapp_call" ? "Ligação pelo WhatsApp" : CHANNEL_LABEL[c]);

/** How long to wait for an answer before the next step. */
export const WAIT_OPTIONS = [30, 60, 120, 180, 300];
/** When to tell the family to call SAMU. */
export const SAMU_OPTIONS = [60, 120, 180, 300];
export const MAX_STEPS = 6;

export const waitLabel = (s: number) => (s < 60 ? `${s} s` : `${Math.round(s / 60)} min`);
export const stepLine = (n: number, name: string, channel: Channel, wait_s: number) => `${n}. ${name} · ${channelLabel(channel)} · espera ${waitLabel(wait_s)}`;

/** The list with the item at `index` moved one place up (-1) or down (1). At the edges it stays as it is. */
export function moveStep<T>(steps: readonly T[], index: number, dir: -1 | 1): T[] {
  const to = index + dir;
  const out = [...steps];
  if (index < 0 || index >= out.length || to < 0 || to >= out.length) return out;
  [out[index], out[to]] = [out[to]!, out[index]!];
  return out;
}

export function allowedChannels(m: Pick<FamilyMember, "receive_whatsapp" | "receive_call">): EditableChannel[] {
  return [...(m.receive_whatsapp ? (["whatsapp_message"] as const) : []), ...(m.receive_call ? (["phone_call"] as const) : [])];
}

/** "ele" for a relation that reads masculine (filho, neto, pai), "ela" otherwise. Only for the copy. */
export function pronoun(label: string): "ele" | "ela" {
  const l = label.trim().toLowerCase();
  return /o$|^(pai|marido|genro|irmão|avô)$/.test(l) ? "ele" : "ela";
}

/** Why this order cannot be saved, or null when it can. The same rules the server checks. */
export function validatePolicy(steps: readonly Step[], members: readonly FamilyMember[]): string | null {
  if (steps.length === 0) return "Escolha pelo menos uma pessoa para ser avisada.";
  if (steps.length > MAX_STEPS) return `A ordem tem no máximo ${MAX_STEPS} passos.`;
  for (const step of steps) {
    const m = members.find((x) => x.caregiver_id === step.caregiver_id);
    if (!m) return "Uma pessoa da ordem não está mais na família. Remova esse passo.";
    if (!(allowedChannels(m) as Channel[]).includes(step.channel)) {
      const what = step.channel === "whatsapp_message" ? "WhatsApp" : "ligação";
      return `${m.name} não recebe ${what}. Ligue o interruptor d${pronoun(m.label)} ou troque o canal.`;
    }
  }
  return null;
}

/** What a server refusal means, in the screen's words. */
export function familyError(code: string | undefined): string {
  switch (code) {
    case "cannot_remove_owner": return "Quem é responsável pelo cadastro não pode ser removido.";
    case "last_whatsapp": return "Alguém da família precisa receber os avisos no WhatsApp.";
    case "last_step": return "Essa pessoa é a única na ordem dos avisos. Coloque outra pessoa na ordem antes.";
    case "phone_in_use": return "Esse telefone já é de outra pessoa da família.";
    case "invalid_request":
    case "invalid body": return "Confira os campos: o servidor não aceitou.";
    case "caregiver_not_found":
    case "not_a_member": return "Essa pessoa não está mais na família. Recarregue a página.";
    case "channel_not_allowed": return "Alguém da ordem não recebe por esse canal. Confira os interruptores.";
    case "person_not_found":
    case "unknown person": return "Não encontrei esse cadastro no servidor.";
    default: return "Não consegui salvar agora.";
  }
}
