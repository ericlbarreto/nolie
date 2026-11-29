import type { InboundMessage } from "../../agent/channels/whatsapp/inbound.js";
import { maskPhone, samePhone, toE164 } from "../../agent/channels/whatsapp/phone.js";
import type { Repository } from "../../db/repository.js";
import type { Caregiver, Incident, Membership } from "../../db/types.js";
import type { IncidentService } from "../incident/service.js";
import type { ReplyButton } from "./providers/whatsapp-client.js";
import type { OutboundGate } from "../../onboarding/outbound.js";

/** What a caregiver can answer to a fall from WhatsApp, and the title of its button (at most 20 characters). */
export const FALL_ACTIONS = { going: "Estou indo", false_alarm: "Alarme falso", resolved: "Já foi resolvido" } as const;
export type FallAction = keyof typeof FALL_ACTIONS;

/** The reply buttons of the fall message. The id carries the incident and the action: `fall:<incidentId>:<action>`. */
export const fallButtons = (incidentId: string): ReplyButton[] =>
  (Object.keys(FALL_ACTIONS) as FallAction[]).map((action) => ({ id: `fall:${incidentId}:${action}`, title: FALL_ACTIONS[action] }));

/** The incident and action of a button id, or undefined when it is not one of ours. */
export function parseFallButton(id: string | undefined): { incidentId: string; action: FallAction } | undefined {
  const m = /^fall:(.+):(going|false_alarm|resolved)$/.exec(id ?? "");
  return m ? { incidentId: m[1]!, action: m[2] as FallAction } : undefined;
}

export interface FallReplyOptions {
  repo: Pick<Repository, "getIncident" | "getPerson" | "getCaregiver" | "listMemberships">;
  /** The same operations the Painel buttons call (`POST /api/incidents/:id/ack|false-alarm|resolve`). */
  incidents: Pick<IncidentService, "caregiverAction">;
  /** Free text by WhatsApp: the escalation's own client (the one that sent the alert), so this works without the agent channel. */
  send: (to: string, text: string) => Promise<{ ok: true; id: string } | { ok: false; error: string }>;
  log?: (message: string) => void;
  /** Evaluator mode: only the verified owner of the incident's demo person answers, and each answer sent counts against its day. */
  outbound?: Pick<OutboundGate, "isOwner" | "take">;
  /** Evaluator mode: an answer from the owner is use of the demo (`app.markDemoUsed`, throttled), like any other message. */
  markUsed?: (personId: string) => Promise<void>;
}

const CONFIRMATION: Record<FallAction, string> = {
  going: "Combinado, avisei a família que você está indo.",
  false_alarm: "Marquei como alarme falso.",
  resolved: "Marquei como resolvido.",
};
// Neutral copy: never guess pronouns from names.
const NOTICE: Record<FallAction, (who: string, person: string) => string> = {
  going: (who, person) => `${who} está indo ver ${person}.`,
  false_alarm: (who) => `${who} marcou o alerta como alarme falso.`,
  resolved: (who) => `${who} marcou o alerta como resolvido.`,
};
const FINAL = new Set(["resolved", "dismissed", "cancelled"]);
const RECEIVED = new Set(["sent", "delivered", "read"]);
const SEEN_MAX = 500;

/**
 * Answers to the reply buttons of the fall WhatsApp (`fall:<incidentId>:<action>`), before the family agent sees
 * anything. The sender must be a member of the incident's person with the WhatsApp channel; then the incident changes
 * exactly as with the Painel buttons, the sender gets a confirmation, and the others who received this alert by
 * WhatsApp get one line saying who answered. `handle` returns the messages that are not fall answers. Never throws.
 */
export function createFallReplyHandler(o: FallReplyOptions): { handle(messages: InboundMessage[]): Promise<InboundMessage[]> } {
  const log = o.log ?? (() => {});
  const seen = new Set<string>();
  let chain: Promise<unknown> = Promise.resolve();

  async function send(to: string, text: string, personId?: string): Promise<void> {
    if (o.outbound) {
      if (!personId || !(await o.outbound.isOwner(personId, to))) return log("fall-reply: not sent, not the verified owner");
      if (!o.outbound.take(personId, "whatsapp")) return; // the gate logged it
    }
    try {
      const res = await o.send(to, text);
      if (!res.ok) log(`fall-reply: send failed (${maskPhone(to)}): ${res.error}`);
    } catch (e) {
      log(`fall-reply: send failed (${maskPhone(to)}): ${e instanceof Error ? e.name : "error"}`);
    }
  }

  async function nameOf(caregiverId: string | undefined): Promise<string | undefined> {
    return caregiverId ? (await o.repo.getCaregiver(caregiverId))?.name : undefined;
  }

  async function closedText(incident: Incident): Promise<string> {
    const by = await nameOf(incident.resolved_by);
    return by ? `Esse alerta já foi encerrado por ${by}.` : "Esse alerta já foi encerrado.";
  }

  async function one(m: InboundMessage, answer: { incidentId: string; action: FallAction }): Promise<void> {
    const incident = await o.repo.getIncident(answer.incidentId);
    if (!incident) return log(`fall-reply: unknown incident (${maskPhone(toE164(m.from))})`);
    const memberships = await o.repo.listMemberships(incident.person_id);
    let sender: { caregiver: Caregiver; membership: Membership } | undefined;
    for (const membership of memberships) {
      const caregiver = await o.repo.getCaregiver(membership.caregiver_id);
      if (caregiver && samePhone(caregiver.phone, toE164(m.from))) { sender = { caregiver, membership }; break; }
    }
    const owner = !o.outbound || (!!sender && (await o.outbound.isOwner(incident.person_id, sender.caregiver.phone)));
    if (!sender || !sender.membership.channels.includes("whatsapp_message") || !owner) {
      return log(`fall-reply: ignored, not a WhatsApp member of this person (${maskPhone(toE164(m.from))})`);
    }
    const to = toE164(sender.caregiver.phone);
    const personId = incident.person_id;
    await o.markUsed?.(personId).catch(() => undefined);

    if (FINAL.has(incident.status)) return send(to, await closedText(incident), personId);
    if (answer.action === "going" && incident.status === "acknowledged") {
      const acked = incident.timeline.filter((t) => t.kind === "acknowledged").at(-1)?.caregiver_id;
      const by = acked === sender.caregiver.caregiver_id ? "Você" : await nameOf(acked);
      return send(to, by ? `${by} já avisou que está indo.` : "Alguém da família já avisou que está indo.", personId);
    }

    const caregiverId = sender.caregiver.caregiver_id;
    const outcome = await o.incidents.caregiverAction(
      incident.id,
      answer.action === "going"
        ? { type: "ack", caregiver_id: caregiverId, via: "whatsapp" }
        : answer.action === "false_alarm"
          ? { type: "false_alarm", caregiver_id: caregiverId, via: "whatsapp" }
          : { type: "resolve", caregiver_id: caregiverId, resolution: "ok_confirmed", via: "whatsapp" },
    );
    if (!outcome.ok) {
      // Someone else changed it in the meantime: answer with what it is now.
      const now = await o.repo.getIncident(incident.id);
      return send(to, now && FINAL.has(now.status) ? await closedText(now) : "Não consegui registrar sua resposta agora. Abra o alerta no Nolie.", personId);
    }
    await send(to, CONFIRMATION[answer.action], personId);

    // Everyone else this alert reached by WhatsApp (once each, never the sender).
    const person = (await o.repo.getPerson(incident.person_id))?.display_name || "a pessoa";
    const notice = NOTICE[answer.action](sender.caregiver.name, person);
    const others = new Set(
      (outcome.incident.escalation?.steps ?? [])
        .filter((s) => s.channel === "whatsapp_message" && RECEIVED.has(s.status) && s.caregiver_id !== caregiverId)
        .map((s) => s.caregiver_id),
    );
    for (const id of others) {
      const caregiver = await o.repo.getCaregiver(id);
      if (caregiver && memberships.some((x) => x.caregiver_id === id && x.channels.includes("whatsapp_message"))) {
        await send(toE164(caregiver.phone), notice, personId);
      }
    }
  }

  async function run(messages: InboundMessage[]): Promise<InboundMessage[]> {
    const rest: InboundMessage[] = [];
    for (const m of messages) {
      const answer = m.kind === "button" ? parseFallButton(m.replyId) : undefined;
      if (!answer) { rest.push(m); continue; }
      // Meta may deliver the same message twice.
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value!);
      try {
        await one(m, answer);
      } catch (e) {
        log(`fall-reply: ${e instanceof Error ? e.name : "error"} (${maskPhone(toE164(m.from))})`);
      }
    }
    return rest;
  }

  return {
    // One delivery at a time, so two taps on the same alert do not race.
    handle(messages) {
      const next = chain.then(() => run(messages));
      chain = next.catch(() => {});
      return next;
    },
  };
}
