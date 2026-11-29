import type { Repository } from "../../db/repository.js";
import type { Escalation, EscalationStep, Incident, TimelineEntry } from "../../db/types.js";
import { updateIncidentWithRetry } from "../../db/update.js";
import { describeLocation } from "../incident/location.js";
import type { Effect } from "../incident/state-machine.js";
import type { AdapterRegistry, IncidentContext } from "./types.js";
import type { OutboundGate } from "../../onboarding/outbound.js";

/** A step stuck in "sending" for this long is treated as failed (the server probably restarted). */
export const SENDING_TIMEOUT_MS = 60_000;

const DEFAULT_FAILURE_RETRY_S = 10;
const DEFAULT_SAMU_AFTER_S = 120;

export interface ConductorDeps {
  repo: Repository;
  adapters: AdapterRegistry;
  /** Called after every stored change, so dashboards hear about it. */
  publish: (incident: Incident, now: Date) => void;
  clock?: () => Date;
  /** Multiplies every wait. `0.05` makes a 120 s wait last 6 s, for rehearsals. Default 1. */
  timeScale?: number;
  logger?: { warn: (message: string) => void; error: (message: string) => void };
  /**
   * Evaluator mode: a WhatsApp step reaches only the verified owner of the demo person (anyone else is skipped as
   * "Sem consentimento"; calls still go out), and every send counts against that Seu José's daily budget.
   */
  outbound?: Pick<OutboundGate, "isOwner" | "take">;
}

const DAILY_LIMIT = { whatsapp: "Limite diário de mensagens atingido: não enviado", call: "Limite diário de ligações atingido: não enviado" } as const;

function entry(
  at: Date,
  kind: TimelineEntry["kind"],
  text: string,
  data?: Record<string, unknown>,
  caregiver_id?: string,
): TimelineEntry {
  const result: TimelineEntry = { at, kind, actor: "system", text };
  if (data) result.data = data;
  if (caregiver_id) result.caregiver_id = caregiver_id;
  return result;
}

/**
 * Drives the escalation of incidents that are "escalating" (spec section 8): at each step it
 * tells one caregiver through a channel adapter, waits, and moves on until someone acts.
 * All state lives in the incident, so a restart continues where it stopped.
 */
export class EscalationConductor {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly deps: ConductorDeps) {}

  private now(): Date {
    return (this.deps.clock ?? (() => new Date()))();
  }

  private ms(seconds: number): number {
    return seconds * 1000 * (this.deps.timeScale ?? 1);
  }

  /** The service calls this for every effect the state machine asks for. */
  async handleEffect(effect: Effect, incident: Incident): Promise<Incident> {
    if (effect.type === "start_escalation") return this.startEscalation(incident);
    return incident;
  }

  /** Copies the person's policy into the incident (a snapshot) and makes the first step due now. */
  async startEscalation(incident: Incident): Promise<Incident> {
    const { repo } = this.deps;
    const now = this.now();
    const policy = await repo.getPolicy(incident.person_id);

    const stored = await updateIncidentWithRetry(repo, incident.id, (current) => {
      if (current.escalation || current.timeline.some((t) => t.kind === "samu_guidance")) return undefined; // already started
      const next = structuredClone(current);
      next.updated_at = now;
      if (!policy || policy.steps.length === 0) {
        next.timeline.push(entry(now, "step_failed", "Sem política de escalonamento: ninguém foi avisado"));
        // Nobody will be told, so show the SAMU guidance now (information only; the system never calls SAMU).
        next.timeline.push(entry(now, "samu_guidance", "Orientar ligar para o SAMU 192 (ninguém foi avisado)"));
        return next;
      }
      next.escalation = {
        started_at: now,
        next_due_at: now,
        failure_retry_s: policy.failure_retry_s,
        samu_guidance_after_s: policy.samu_guidance_after_s,
        steps: [...policy.steps]
          .sort((a, b) => a.order - b.order)
          .map((step) => ({ ...step, status: "pending" as const })),
      };
      next.timeline.push(entry(now, "escalation_started", "Avisando a família"));
      return next;
    });
    return stored ?? incident;
  }

  /**
   * Runs every escalation that is due, and starts the ones that were confirmed but never started
   * (the start effect failed). Returns how many incidents it worked on.
   */
  async tick(): Promise<number> {
    const now = this.now();
    let worked = 0;
    for (const stuck of await this.deps.repo.listEscalatingWithoutEscalation()) {
      worked += 1;
      try {
        const started = await this.startEscalation(stuck);
        if (started !== stuck) this.deps.publish(started, now);
      } catch (error) {
        this.deps.logger?.error(`starting the escalation of ${stuck.id} failed: ${String(error)}`);
      }
    }
    const due = await this.deps.repo.listDueEscalations(now);
    for (const incident of due) {
      try {
        await this.processIncident(incident.id);
      } catch (error) {
        this.deps.logger?.error(`escalation of ${incident.id} failed: ${String(error)}`);
      }
    }
    return worked + due.length;
  }

  start(intervalMs = 1000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = true;
      this.tick()
        .catch((error) => this.deps.logger?.error(`escalation tick failed: ${String(error)}`))
        .finally(() => {
          this.running = false;
        });
    }, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One unit of work: recover a stuck step, show the SAMU guidance, or send the next step. */
  private async processIncident(incidentId: string): Promise<void> {
    const { repo } = this.deps;
    const now = this.now();
    const incident = await repo.getIncident(incidentId);
    if (!incident || incident.status !== "escalating" || !incident.escalation) return;
    const escalation = incident.escalation;
    if (!escalation.next_due_at || escalation.next_due_at.getTime() > now.getTime()) return;

    const sending = escalation.steps.find((s) => s.status === "sending");
    if (sending) {
      const claimed = sending.claimed_at?.getTime() ?? 0;
      if (now.getTime() - claimed < SENDING_TIMEOUT_MS) return; // another run is still on it
      await this.finishStep(incident.id, sending.order, { status: "failed", detail: "Sem resposta do canal" }, now);
      return;
    }

    const pending = escalation.steps.find((s) => s.status === "pending");
    if (!pending) {
      await this.showSamuGuidance(incident.id, now);
      return;
    }

    await this.runStep(incident, pending, now);
  }

  private async runStep(incident: Incident, step: EscalationStep, now: Date): Promise<void> {
    const { repo } = this.deps;

    // 1. Claim the step, so two runs never send it twice.
    const claimed = await updateIncidentWithRetry(repo, incident.id, (current) => {
      const target = current.escalation?.steps.find((s) => s.order === step.order);
      if (current.status !== "escalating" || !target || target.status !== "pending") return undefined;
      const next = structuredClone(current);
      const nextStep = next.escalation!.steps.find((s) => s.order === step.order)!;
      nextStep.status = "sending";
      nextStep.claimed_at = now;
      return next;
    });
    if (!claimed) return;

    const person = await repo.getPerson(incident.person_id);
    const caregiver = await repo.getCaregiver(step.caregiver_id);
    const membership = (await repo.listMemberships(incident.person_id)).find((m) => m.caregiver_id === step.caregiver_id);
    if (!person || !caregiver || !membership) {
      // Skipped, not failed: a failure waits the retry delay, but there is nobody to retry; the next step goes on time.
      await this.finishStep(incident.id, step.order, { status: "skipped", detail: "Cuidador não cadastrado" }, now);
      return;
    }

    // 2. Consent: the channel must be listed, and an automated call needs `accepts_ai_calls`.
    const isCall = step.channel === "phone_call" || step.channel === "whatsapp_call";
    const isWhatsApp = step.channel === "whatsapp_message" || step.channel === "whatsapp_call";
    const outbound = this.deps.outbound;
    const notOwner = isWhatsApp && !!outbound && !(await outbound.isOwner(incident.person_id, caregiver.phone));
    if (!membership.channels.includes(step.channel) || (isCall && !membership.accepts_ai_calls) || notOwner) {
      await this.finishStep(
        incident.id,
        step.order,
        { status: "skipped", detail: `Sem consentimento de ${caregiver.name} para este canal` },
        now,
      );
      return;
    }

    // 3. A caregiver may have acted while this step was being claimed: never call or write after that.
    const latest = await repo.getIncident(incident.id);
    if (!latest || latest.status !== "escalating") {
      await this.finishStep(
        incident.id,
        step.order,
        { status: "skipped", detail: "Não enviado: alguém já respondeu ao incidente" },
        this.now(),
      );
      return;
    }

    // 4. The demo person's daily budget (evaluator mode). Skipped, so the next step goes on time.
    const kind = isCall ? "call" : "whatsapp";
    if (outbound && !outbound.take(incident.person_id, kind)) {
      await this.finishStep(incident.id, step.order, { status: "skipped", detail: DAILY_LIMIT[kind] }, this.now());
      return;
    }

    // 5. Send.
    const adapter = this.deps.adapters[step.channel];
    let result: { status: "sent" | "failed"; provider_ref?: string; detail?: string };
    if (!adapter) {
      result = { status: "failed", detail: "Canal não configurado" };
    } else {
      const place = describeLocation(claimed.location, now);
      const context: IncidentContext = {
        incident: claimed,
        person,
        caregiver,
        membership,
        at: now,
        locationText: place.text,
        locationLink: place.link,
      };
      try {
        result = await adapter.send({ ...step, status: "sending", claimed_at: now }, context);
      } catch (error) {
        result = { status: "failed", detail: `Erro no canal: ${String(error)}` };
      }
    }
    await this.finishStep(incident.id, step.order, result, this.now());
  }

  /** Records what happened to a step and sets when the next thing is due. */
  private async finishStep(
    incidentId: string,
    order: number,
    result: { status: "sent" | "failed" | "skipped"; provider_ref?: string; detail?: string },
    at: Date,
  ): Promise<void> {
    const stored = await updateIncidentWithRetry(this.deps.repo, incidentId, (current) => {
      const escalation = current.escalation;
      const target = escalation?.steps.find((s) => s.order === order);
      if (!escalation || !target) return undefined;
      if (target.status !== "sending") return undefined; // someone else already settled it
      // The incident may have been acknowledged while the message or call was going out. The result
      // is still recorded (a call was placed, and its id is needed), but nothing more is scheduled.
      const stillEscalating = current.status === "escalating";
      const next = structuredClone(current);
      const nextEscalation = next.escalation!;
      const nextStep = nextEscalation.steps.find((s) => s.order === order)!;
      nextStep.status = result.status;
      nextStep.detail = result.detail;
      if (result.provider_ref) nextStep.provider_ref = result.provider_ref;
      if (result.status === "sent") nextStep.sent_at = at;
      next.updated_at = at;

      const label = result.detail ?? "";
      if (result.status === "sent") {
        next.timeline.push(entry(at, "step_sent", label, { order, channel: nextStep.channel }, nextStep.caregiver_id));
      } else if (result.status === "failed") {
        next.timeline.push(entry(at, "step_failed", label, { order, channel: nextStep.channel }, nextStep.caregiver_id));
      } else {
        next.timeline.push(entry(at, "step_skipped", label, { order, channel: nextStep.channel }, nextStep.caregiver_id));
      }
      if (stillEscalating) this.schedule(nextEscalation, nextStep, result.status, at);
      return next;
    });
    if (stored) this.deps.publish(stored, at);
  }

  /** After a step: the next step is due after this step's wait (or soon after a failure or skip). */
  private schedule(escalation: Escalation, step: EscalationStep, status: "sent" | "failed" | "skipped", at: Date): void {
    const hasMore = escalation.steps.some((s) => s.status === "pending");
    const retryS = escalation.failure_retry_s ?? DEFAULT_FAILURE_RETRY_S;
    const samuS = escalation.samu_guidance_after_s ?? DEFAULT_SAMU_AFTER_S;

    let waitMs: number;
    if (status === "sent") waitMs = this.ms(step.wait_s);
    else if (status === "failed") waitMs = this.ms(retryS);
    else waitMs = 0;

    const due = new Date(at.getTime() + waitMs);
    if (hasMore) {
      escalation.next_due_at = due;
    } else {
      // That was the last step: after its wait, plus the extra delay, the family is told to call SAMU 192.
      const guidance = new Date(due.getTime() + this.ms(samuS));
      escalation.samu_guidance_at = guidance;
      escalation.next_due_at = guidance;
    }
  }

  private async showSamuGuidance(incidentId: string, now: Date): Promise<void> {
    const stored = await updateIncidentWithRetry(this.deps.repo, incidentId, (current) => {
      const escalation = current.escalation;
      if (!escalation || current.status !== "escalating" || escalation.samu_guidance_done) return undefined;
      const next = structuredClone(current);
      next.escalation!.samu_guidance_done = true;
      next.escalation!.next_due_at = undefined;
      next.updated_at = now;
      next.timeline.push(entry(now, "samu_guidance", "Orientar ligar para o SAMU 192 (ninguém confirmou)"));
      return next;
    });
    if (stored) this.deps.publish(stored, now);
  }

  /**
   * Records that a caregiver answered the step they were sent (they replied, or pressed 1 during the
   * call). It only marks that step as answered; the caller acknowledges the incident, which is what
   * stops the rest of the chain.
   */
  async markAnswered(incidentId: string, caregiverId: string, text: string): Promise<Incident | undefined> {
    const now = this.now();
    const stored = await updateIncidentWithRetry(this.deps.repo, incidentId, (current) => {
      if (current.status !== "escalating" || !current.escalation) return undefined;
      const step = current.escalation.steps.find((s) => s.caregiver_id === caregiverId && s.status === "sent");
      if (!step) return undefined;
      const next = structuredClone(current);
      const nextStep = next.escalation!.steps.find((s) => s.order === step.order)!;
      nextStep.status = "answered";
      next.updated_at = now;
      next.timeline.push(entry(now, "step_answered", text, { order: step.order }, caregiverId));
      return next;
    });
    if (stored) this.deps.publish(stored, now);
    return stored;
  }

  /**
   * Safety net for a WhatsApp step that Meta accepted and then refused for the closed 24 h window (131047):
   * sends it again as the template, once, while the alert is still escalating. False when nothing was resent,
   * so the caller marks the step failed as before.
   */
  async resendOutsideWindow(incidentId: string, order: number): Promise<boolean> {
    const incident = await this.deps.repo.getIncident(incidentId);
    const step = incident?.escalation?.steps.find((s) => s.order === order);
    if (!incident || !step || incident.status !== "escalating" || (step.status !== "sent" && step.status !== "delivered")) return false;
    if (incident.timeline.some((t) => t.data?.order === order && t.data?.resent === "template")) return false;
    const adapter = this.deps.adapters[step.channel];
    if (!adapter?.resendOutsideWindow) return false;
    const now = this.now();
    const context = await this.contextFor(incident, step, now);
    if (!context) return false;
    const outbound = this.deps.outbound;
    if (outbound && (!(await outbound.isOwner(incident.person_id, context.caregiver.phone)) || !outbound.take(incident.person_id, "whatsapp"))) return false;
    let result: { status: "sent" | "failed"; provider_ref?: string };
    try {
      result = await adapter.resendOutsideWindow(step, context);
    } catch {
      return false;
    }
    if (result.status !== "sent") return false;
    const stored = await updateIncidentWithRetry(this.deps.repo, incidentId, (current) => {
      const target = current.escalation?.steps.find((s) => s.order === order);
      if (!target || (target.status !== "sent" && target.status !== "delivered")) return undefined;
      const next = structuredClone(current);
      const nextStep = next.escalation!.steps.find((s) => s.order === order)!;
      nextStep.status = "sent";
      if (result.provider_ref) nextStep.provider_ref = result.provider_ref;
      next.updated_at = now;
      next.timeline.push(entry(now, "step_sent", "WhatsApp fora da janela: reenviado como modelo", { order, channel: nextStep.channel, resent: "template" }, nextStep.caregiver_id));
      return next;
    });
    if (stored) this.deps.publish(stored, now);
    return !!stored;
  }

  private async contextFor(incident: Incident, step: EscalationStep, now: Date): Promise<IncidentContext | undefined> {
    const { repo } = this.deps;
    const person = await repo.getPerson(incident.person_id);
    const caregiver = await repo.getCaregiver(step.caregiver_id);
    const membership = (await repo.listMemberships(incident.person_id)).find((m) => m.caregiver_id === step.caregiver_id);
    if (!person || !caregiver || !membership) return undefined;
    const place = describeLocation(incident.location, now);
    return { incident, person, caregiver, membership, at: now, locationText: place.text, locationLink: place.link };
  }

  /** Development only: answers as if the caregiver had replied. */
  async recordReply(incidentId: string, caregiverId: string): Promise<Incident | undefined> {
    return this.markAnswered(incidentId, caregiverId, "Respondeu ao aviso (simulado)");
  }

  /**
   * A provider reports what happened to a step after it was sent (delivered, read, failed).
   * A step only moves forward (sent, delivered, read) and an answered step is never changed.
   * This does not touch the timers: the next step was already scheduled when this one was sent.
   */
  async applyDelivery(
    incidentId: string,
    order: number,
    status: "delivered" | "read" | "failed",
    detail?: string,
  ): Promise<Incident | undefined> {
    const now = this.now();
    const rank: Record<string, number> = { sent: 1, delivered: 2, read: 3 };
    const stored = await updateIncidentWithRetry(this.deps.repo, incidentId, (current) => {
      const step = current.escalation?.steps.find((s) => s.order === order);
      if (!step) return undefined;
      const from = rank[step.status];
      if (from === undefined) return undefined; // pending, sending, answered, skipped, failed: leave it
      if (status === "failed" ? step.status !== "sent" : rank[status]! <= from) return undefined;
      const next = structuredClone(current);
      const nextStep = next.escalation!.steps.find((s) => s.order === order)!;
      nextStep.status = status;
      next.updated_at = now;
      const kind = status === "delivered" ? "step_delivered" : status === "read" ? "step_read" : "step_failed";
      const text = detail ?? (status === "delivered" ? "Entregue" : status === "read" ? "Lida" : "Falhou depois do envio");
      next.timeline.push(entry(now, kind, text, { order, channel: nextStep.channel }, nextStep.caregiver_id));
      return next;
    });
    if (stored) this.deps.publish(stored, now);
    return stored;
  }
}
