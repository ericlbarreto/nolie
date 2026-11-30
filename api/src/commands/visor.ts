import type { IncidentView } from "@nolie/shared";
import type { Repository } from "../db/repository.js";
import type { EventBus } from "../services/bus.js";
import type { CommandBus } from "./command-bus.js";

/** The wristband's font has no accents: "João" becomes "Joao", and anything else odd is dropped. */
export function toDisplayText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/["\\]/g, "")
    .trim();
}

/** What the person should read on the wristband about the latest change, or nothing. Short, plain, no accents. */
export function visorMessage(
  incident: IncidentView,
  nameOf: (caregiverId: string) => string,
  last: IncidentView["timeline"][number] | undefined = incident.timeline.at(-1),
): string | undefined {
  if (!last) return undefined;
  const name = last.caregiver_id ? nameOf(last.caregiver_id) : undefined;
  switch (last.kind) {
    case "step_sent": {
      const step = incident.escalation?.steps.find((s) => s.order === last.data?.order);
      if (!step || !name) return undefined;
      return step.channel === "whatsapp_message" ? `Avisamos ${name}` : `Ligando para ${name}`;
    }
    case "step_answered":
      return name ? `${name} respondeu` : "Alguem respondeu";
    case "acknowledged":
      return name ? `${name} viu o alerta` : "Alguem viu o alerta";
    case "samu_guidance":
      return "Ligue para o SAMU 192";
    case "resolved":
      return "Alerta encerrado";
    default:
      return undefined;
  }
}

/** Text for the structured fields: accents kept (the new screens have them), quotes, backslashes and controls removed. */
export function toWireText(text: string, max: number): string {
  return text.replace(/["\\\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}

type Kind = "notified" | "calling" | "answered" | "acknowledged" | "samu" | "resolved";

/** The same change as `visorMessage`, as fields the redesigned wristband draws (06 calling, 07 answered, 09 SAMU...). */
export function visorDetails(
  incident: IncidentView,
  fullName: (caregiverId: string) => string,
  last: IncidentView["timeline"][number] | undefined = incident.timeline.at(-1),
): { kind: Kind; who?: string; chip: string; steps?: string } | undefined {
  if (!last) return undefined;
  const chip = incident.type === "sos" ? "Pedido de ajuda" : "Possível queda";
  let kind: Kind | undefined;
  let current: number | undefined;
  switch (last.kind) {
    case "step_sent": {
      const step = incident.escalation?.steps.find((s) => s.order === last.data?.order);
      if (!step) return undefined;
      kind = step.channel === "whatsapp_message" ? "notified" : "calling";
      current = step.order;
      break;
    }
    case "step_answered":
      kind = "answered";
      break;
    case "acknowledged":
      kind = "acknowledged";
      break;
    case "samu_guidance":
      kind = "samu";
      break;
    case "resolved":
      kind = "resolved";
      break;
    default:
      return undefined;
  }
  const who = last.caregiver_id ? toWireText(fullName(last.caregiver_id), 40) : undefined;
  const steps = (incident.escalation?.steps ?? [])
    .slice()
    .sort((a, b) => a.order - b.order)
    .map((s) => {
      const state = current !== undefined ? (s.order < current ? "done" : s.order === current ? "now" : "later") : s.status === "pending" ? "later" : "done";
      return `${toWireText(fullName(s.caregiver_id), 20).replace(/[|;]/g, "")}|${s.channel === "whatsapp_message" ? "msg" : "call"}|${state}`;
    });
  steps.push("SAMU 192||later");
  const joined = steps.join(";").slice(0, 160);
  return { kind, ...(who ? { who } : {}), chip, ...(joined ? { steps: joined } : {}) };
}

export interface VisorDeps {
  bus: EventBus;
  commands: CommandBus;
  repo: Repository;
  /** How long the message stays on the screen. Default 10 s. */
  seconds?: number;
}

/**
 * Tells the person, on the wristband, what is happening: who was told, who saw it. It listens to the
 * same incident updates the dashboard gets, and sends one `show_message` per new change.
 */
export class VisorNotifier {
  private seenCount = new Map<string, number>();

  constructor(private readonly deps: VisorDeps) {}

  /** Starts listening. Returns a function that stops. */
  start(): () => void {
    return this.deps.bus.subscribe((message) => {
      if (message.event.type === "incident_updated") void this.handle(message.event.incident).catch(() => undefined);
    });
  }

  async handle(incident: IncidentView): Promise<void> {
    // Every entry added since the last time counts (an ack followed by a skipped step must still be said);
    // an incident seen for the first time only counts its last entry, not its whole history.
    const total = incident.timeline.length;
    const seen = this.seenCount.get(incident.id);
    const fresh = incident.timeline.slice(seen === undefined ? Math.max(0, total - 1) : Math.min(seen, total));
    this.seenCount.set(incident.id, total);
    if (fresh.length === 0) return;

    const names = new Map<string, string>();
    const ids = [...fresh.map((e) => e.caregiver_id), ...(incident.escalation?.steps ?? []).map((s) => s.caregiver_id)];
    for (const id of ids) {
      if (id && !names.has(id)) names.set(id, (await this.deps.repo.getCaregiver(id))?.name ?? id);
    }

    for (const entry of fresh) {
      const text = visorMessage(incident, (id) => toDisplayText(names.get(id) ?? id) || "alguem", entry);
      if (!text) continue;
      this.deps.commands.enqueue(incident.device_id, {
        name: "show_message",
        args: {
          text: toDisplayText(text).slice(0, 60),
          seconds: this.deps.seconds ?? 10,
          ...visorDetails(incident, (id) => names.get(id) ?? id, entry),
        },
      });
    }
  }
}
