import type { IncidentView, Overview } from "@nolie/shared";
import { hhmm } from "../alerta/data";
import type { ActiveAlert, EscalationStep } from "./data";


const FINAL: ReadonlyArray<IncidentView["status"]> = ["resolved", "cancelled", "dismissed"];
export const isFinal = (status: IncidentView["status"]) => FINAL.includes(status);

/**
 * Applies an `incident_updated` push to the cached overview: the card shows the incident while it is open and
 * clears when it ends. An update about another incident than the one shown never clears the card.
 */
export function applyIncidentUpdate(overview: Overview, incident: IncidentView): Overview {
  if (!isFinal(incident.status)) return { ...overview, active_incident: incident };
  if (overview.active_incident && overview.active_incident.id !== incident.id) return overview;
  return { ...overview, active_incident: null };
}

/* --------------------------------------------------------------- Painel mappers */

const VERDICT_TEXT: Record<NonNullable<IncidentView["triage"]>["verdict"], string> = {
  no_response: "Seu José não respondeu à pulseira.",
  needs_help: "Seu José pediu ajuda.",
  ok: "Seu José disse que está bem.",
  unclear: "Verificando com o Seu José.",
};
const STEP_STATUS_TEXT: Record<NonNullable<IncidentView["escalation"]>["steps"][number]["status"], string> = {
  pending: "Aguardando",
  sending: "Em andamento",
  sent: "Enviado",
  delivered: "Entregue",
  read: "Lido",
  answered: "Atendeu",
  failed: "Não deu certo",
  skipped: "Pulado",
};

/**
 * What the wristband itself said, which outranks the advisory audio triage: "Preciso de ajuda" confirms with
 * `via: "triage"`, a countdown that ran out confirms with no `via`. `undefined` while nothing was confirmed.
 */
function deviceVerdict(inc: IncidentView): "needs_help" | "no_response" | undefined {
  if (inc.type === "sos") return "needs_help";
  const confirmed = inc.timeline.find((t) => t.kind === "confirmed" && t.actor === "device");
  if (!confirmed) return undefined;
  return confirmed.data?.via === "triage" ? "needs_help" : "no_response";
}

function stepTitle(channel: string, name: string, state: EscalationStep["state"]): string {
  if (channel === "whatsapp_message") return `WhatsApp para ${name}`;
  if (channel === "whatsapp_call") return state === "current" ? `Ligando no WhatsApp para ${name}` : `Ligação no WhatsApp para ${name}`;
  return state === "current" ? `Ligando para ${name}` : state === "next" ? `Ligar para ${name}` : `Ligação para ${name}`;
}

/** Where it happened, as the family reads it. `link` is a map link, only when the phone gave coordinates. */
export interface Place { text: string; link?: string }

function ageText(seconds: number): string {
  if (seconds < 60) return "agora há pouco";
  if (seconds < 3600) return `há ${Math.round(seconds / 60)} min`;
  return `há ${Math.round(seconds / 3600)} h`;
}

export const NO_PLACE: Place = { text: "Local não informado" };

/**
 * Same rules as the server's `describeLocation` (decision Q4: the system never names a room): the phone's last
 * location with its age and a map link, or the registered address. Only the fallback wording differs: the
 * dashboard shows "Local não informado", while the server's WhatsApp and call texts say "local desconhecido".
 */
export function placeFrom(location: IncidentView["location"], now: Date): Place {
  if (!location) return NO_PLACE;
  if (location.source === "phone" && location.lat !== undefined && location.lng !== undefined) {
    const age = Math.max(0, Math.round((now.getTime() - new Date(location.captured_at).getTime()) / 1000));
    return { text: `última localização do celular, ${ageText(age)}`, link: `https://maps.google.com/?q=${location.lat},${location.lng}` };
  }
  const address = location.address?.trim();
  return address ? { text: `no endereço cadastrado: ${address}` } : NO_PLACE;
}

export function alertFrom(inc: IncidentView, names: Record<string, string>, now: Date): ActiveAlert {
  const title = inc.type === "sos" ? "Pedido de ajuda (SOS)" : "Possível queda";
  const place = placeFrom(inc.location, now);
  const steps: EscalationStep[] = [];
  const raw = inc.escalation?.steps ?? [];
  const currentIdx = raw.findIndex((s) => s.status === "sending" || s.status === "pending");
  raw.forEach((s, i) => {
    const state: EscalationStep["state"] = currentIdx === -1 || i < currentIdx ? "done" : i === currentIdx ? "current" : "next";
    const when = state === "current" ? "Agora" : state === "next" ? "Depois" : s.sent_at ? hhmm(s.sent_at) : "Antes";
    steps.push({
      id: `s${s.order}`,
      title: `${when} · ${stepTitle(s.channel, names[s.caregiver_id] ?? "a família", state)}`,
      detail: s.detail ?? STEP_STATUS_TEXT[s.status],
      state,
    });
  });
  const samu = inc.escalation?.samu_guidance_at;
  if (samu && new Date(samu).getTime() > now.getTime()) {
    steps.push({ id: "samu", title: "Depois · Orientar SAMU 192", detail: "Se ninguém confirmar", state: "next" });
  }
  return {
    id: inc.id,
    clock: hhmm(inc.opened_at),
    title,
    description: VERDICT_TEXT[deviceVerdict(inc) ?? inc.triage?.verdict ?? "unclear"],
    place,
    steps,
  };
}

/** What the detail screen says when "Falso alarme" or "Marcar como resolvido" fails (`status` 0 = no connection). */
export function actionError(status: number): string {
  if (status === 409) return "Esse alerta já foi encerrado.";
  if (status === 0) return "Sem conexão com o servidor. Nada foi salvo.";
  return "Não deu para salvar. Tente de novo.";
}
