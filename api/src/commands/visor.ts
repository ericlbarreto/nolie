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
export function visorMessage(incident: IncidentView, nameOf: (caregiverId: string) => string): string | undefined {
  const last = incident.timeline.at(-1);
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
  private lastSeen = new Map<string, string>();

  constructor(private readonly deps: VisorDeps) {}

  /** Starts listening. Returns a function that stops. */
  start(): () => void {
    return this.deps.bus.subscribe((message) => {
      if (message.event.type === "incident_updated") void this.handle(message.event.incident).catch(() => undefined);
    });
  }

  async handle(incident: IncidentView): Promise<void> {
    const last = incident.timeline.at(-1);
    if (!last) return;
    const signature = `${last.at}|${last.kind}|${last.caregiver_id ?? ""}|${JSON.stringify(last.data ?? {})}`;
    if (this.lastSeen.get(incident.id) === signature) return;
    this.lastSeen.set(incident.id, signature);

    const ids = new Set<string>();
    if (last.caregiver_id) ids.add(last.caregiver_id);
    const names = new Map<string, string>();
    for (const id of ids) names.set(id, (await this.deps.repo.getCaregiver(id))?.name ?? id);

    const text = visorMessage(incident, (id) => toDisplayText(names.get(id) ?? id) || "alguem");
    if (!text) return;
    this.deps.commands.enqueue(incident.device_id, {
      name: "show_message",
      args: { text: toDisplayText(text).slice(0, 60), seconds: this.deps.seconds ?? 10 },
    });
  }
}
