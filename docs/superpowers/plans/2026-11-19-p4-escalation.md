# P4: Escalation (conductor, simulated channels, caregiver actions) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the escalation of a confirmed fall: tell Maria, wait, call Pedro, wait, show the SAMU 192 guidance, and stop as soon as a caregiver acts. Everything is simulated, restart-safe and rehearsable.

**Architecture:** `EscalationConductor` reads incidents that are `escalating` and due (`listDueEscalations`), claims one step with an optimistic update, applies the consent rules, sends through a `ChannelAdapter` (simulated in this plan) and stores the result and the next due time in the incident. The incident service starts it through the `onEffect` hook; a caregiver action skips the pending steps.

**Tech Stack:** TypeScript, Fastify 5, Vitest. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-19-fall-incident-system-design.md` (read it first; this plan implements part of it)

## Prerequisites

- P1 and P2 are complete and `pnpm --filter @nolie/api test` passes.
- No accounts, hardware or network needed: this plan sends nothing.

## Global Constraints

- Policy of the demo (seeded in P1): step 1 WhatsApp message to Maria, wait 120 s; step 2 phone call to Pedro, wait 120 s; then the SAMU 192 guidance after `samu_guidance_after_s` = 120 s more. `failure_retry_s` = 10 s.
- Nothing is ever really sent: stage 1 adapters are simulated. The channel interface (`ChannelAdapter`) is what stages 2 and 3 implement later (real WhatsApp message, real call).
- Consent: a step runs only if the caregiver's membership lists its channel, and a call (`phone_call`, `whatsapp_call`) also needs `accepts_ai_calls`; otherwise the step is `skipped`, with the reason in the timeline, and the next step is due at once.
- A caregiver `ack`, `resolve` or `false_alarm` skips every `pending` step and clears the timers. The system never calls SAMU 192 itself: it only shows the guidance.
- All escalation state lives in the incident document, so a restart continues where it stopped. A step left in `sending` for more than 60 s counts as failed.
- A step is claimed with an optimistic update (`pending` to `sending`) before it is sent, so two runs never send it twice; no step is claimed while another is `sending`.
- `ESCALATION_TIME_SCALE` multiplies every wait (0.05 turns 120 s into 6 s) for rehearsals; default 1. `DEV_ENDPOINTS=1` registers the development-only reply route; default off.
- Timeline texts are pt-BR; code and docs are English.

## Notes for the executor

- Every code block in this plan was run and passed before it was written here. If something fails, stop and investigate.
- Task 2 deliberately shows one older test failing and then fixes its expectation. Do not 'fix' it any other way.
- Real channels (a WhatsApp message, then a call) are separate later plans (P7 and the call stage) and need accounts the team has not created.

---

### Task 1: Channel adapters and the escalation conductor

**Files:**
- Create: `api/src/alerts/escalation/types.ts`, `api/src/alerts/escalation/adapters/simulated.ts`, `api/src/alerts/escalation/conductor.ts`
- Test: `api/test/alerts/conductor.test.ts`

**Interfaces:**
Consumes: `Repository`, `Incident`, `Escalation`, `EscalationStep`, `Channel` (P1); `updateIncidentWithRetry` (`api/src/db/update.ts`, P2); `IncidentService` and `Effect` (P2: `service.publishIncident`, `service.caregiverAction`, the `onEffect` hook).
Produces:
- `ChannelAdapter { channel; send(step, context): Promise<SendResult> }`, `IncidentContext`, `SendResult`, `AdapterRegistry`.
- `createSimulatedAdapter(channel, { fail?, onSend? })` and `createSimulatedAdapters(options?)`.
- `class EscalationConductor` with `handleEffect(effect, incident)` (the `onEffect` hook), `startEscalation(incident)`, `tick()` (runs what is due, returns how many incidents it worked on), `start(intervalMs = 1000)` / `stop()`, and `recordReply(incidentId, caregiverId)` (development only). Constants `SENDING_TIMEOUT_MS`. Deps `{ repo, adapters, publish, clock?, timeScale?, logger? }`.

- [ ] **Step 1: Create `api/test/alerts/conductor.test.ts`**

```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { DeviceEvent, LiveMessage } from "@nolie/shared";
import { createSimulatedAdapter, createSimulatedAdapters } from "../../src/alerts/escalation/adapters/simulated.js";
import { EscalationConductor, SENDING_TIMEOUT_MS } from "../../src/alerts/escalation/conductor.js";
import type { AdapterRegistry, IncidentContext } from "../../src/alerts/escalation/types.js";
import { IncidentService } from "../../src/alerts/incident/service.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import type { Incident } from "../../src/db/types.js";
import { EventBus } from "../../src/services/bus.js";

const t0 = new Date("2026-11-19T12:00:00.000Z");
const device = DEMO_DEVICE_ID;

let repo: InMemoryRepository;
let bus: EventBus;
let live: LiveMessage[];
let nowMs: number;
let service: IncidentService;
let conductor: EscalationConductor;
let calls: { channel: string; caregiver: string; location: string }[];

const at = (seconds: number) => new Date(t0.getTime() + seconds * 1000);
const setTime = (seconds: number) => {
  nowMs = t0.getTime() + seconds * 1000;
};

function build(options: { adapters?: AdapterRegistry; timeScale?: number } = {}): void {
  const clock = () => new Date(nowMs);
  service = new IncidentService({ repo, bus, clock, onEffect: (effect, incident) => conductor.handleEffect(effect, incident) });
  conductor = new EscalationConductor({
    repo,
    adapters:
      options.adapters ??
      createSimulatedAdapters({
        onSend: (step, context: IncidentContext) =>
          calls.push({ channel: step.channel, caregiver: context.caregiver.name, location: context.locationText }),
      }),
    publish: (incident, now) => service.publishIncident(incident, now),
    clock,
    timeScale: options.timeScale,
  });
}

const detected: DeviceEvent = { type: "fall_detected", device_id: device, id: "b1-1", impact_g: 8.9 };
const checked: DeviceEvent = { type: "fall_checked", device_id: device, id: "b1-2", incident_ref: "b1-1", mad_g: 0.01, gyro_median_dps: 3, calm: true };
const confirmed: DeviceEvent = { type: "fall_confirmed", device_id: device, id: "b1-3", incident_ref: "b1-1", impact_g: 8.9 };

/** A fall nobody cancels: returns the escalating incident with its escalation started. */
async function confirmFall(): Promise<Incident> {
  await service.handleDeviceEvent(detected);
  await service.handleDeviceEvent(checked);
  await service.handleDeviceEvent(confirmed);
  const [incident] = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
  return incident!;
}

async function current(): Promise<Incident> {
  const [incident] = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
  return incident!;
}

const stepStatuses = (i: Incident) => i.escalation!.steps.map((s) => s.status);

beforeEach(async () => {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  bus = new EventBus();
  live = [];
  bus.subscribe((m) => live.push(m));
  calls = [];
  setTime(0);
  build();
});

describe("starting the escalation", () => {
  it("copies the policy as pending steps and makes the first one due now", async () => {
    const incident = await confirmFall();
    expect(incident.status).toBe("escalating");
    const escalation = incident.escalation!;
    expect(escalation.started_at).toEqual(t0);
    expect(escalation.next_due_at).toEqual(t0);
    expect(escalation).toMatchObject({ failure_retry_s: 10, samu_guidance_after_s: 120 });
    expect(escalation.steps.map((s) => [s.order, s.caregiver_id, s.channel, s.status])).toEqual([
      [1, DEMO_CAREGIVERS.maria, "whatsapp_message", "pending"],
      [2, DEMO_CAREGIVERS.pedro, "phone_call", "pending"],
    ]);
    expect(incident.timeline.map((t) => t.kind)).toContain("escalation_started");
  });

  it("an sos starts it too", async () => {
    await service.handleDeviceEvent({ type: "sos", device_id: device, id: "b1-9" });
    expect((await current()).escalation?.steps).toHaveLength(2);
  });

  it("records that nobody was told when the person has no policy", async () => {
    await repo.upsertPolicy({ person_id: DEMO_PERSON_ID, triage_wait_s: 30, failure_retry_s: 10, samu_guidance_after_s: 120, steps: [] });
    const incident = await confirmFall();
    expect(incident.escalation).toBeUndefined();
    expect(incident.timeline.at(-1)).toMatchObject({ kind: "step_failed" });
  });
});

describe("the chain", () => {
  it("sends step 1 at once", async () => {
    await confirmFall();
    expect(await conductor.tick()).toBe(1);
    const incident = await current();
    expect(stepStatuses(incident)).toEqual(["sent", "pending"]);
    expect(incident.escalation!.steps[0]).toMatchObject({ sent_at: t0, provider_ref: expect.stringContaining("sim-whatsapp_message") });
    expect(incident.escalation!.next_due_at).toEqual(at(120));
    expect(calls).toEqual([{ channel: "whatsapp_message", caregiver: "Maria", location: "local desconhecido" }]);
    const step = incident.timeline.find((t) => t.kind === "step_sent");
    expect(step).toMatchObject({ text: "WhatsApp para Maria (simulado)", caregiver_id: DEMO_CAREGIVERS.maria });
    expect(live.at(-1)?.event.type).toBe("incident_updated");
  });

  it("waits the two minutes, then calls the next caregiver", async () => {
    await confirmFall();
    await conductor.tick();
    setTime(119);
    expect(await conductor.tick()).toBe(0);
    expect(calls).toHaveLength(1);
    setTime(120);
    expect(await conductor.tick()).toBe(1);
    const incident = await current();
    expect(stepStatuses(incident)).toEqual(["sent", "sent"]);
    expect(calls.map((c) => [c.channel, c.caregiver])).toEqual([
      ["whatsapp_message", "Maria"],
      ["phone_call", "Pedro"],
    ]);
    expect(incident.timeline.find((t) => t.text === "Ligando para Pedro (simulado)")).toBeDefined();
  });

  it("after the last step it shows the SAMU guidance once the wait and the extra delay passed", async () => {
    await confirmFall();
    await conductor.tick();
    setTime(120);
    await conductor.tick();
    expect((await current()).escalation!.samu_guidance_at).toEqual(at(360));

    setTime(359);
    expect(await conductor.tick()).toBe(0);
    setTime(360);
    expect(await conductor.tick()).toBe(1);
    const incident = await current();
    expect(incident.escalation).toMatchObject({ samu_guidance_done: true });
    expect(incident.escalation!.next_due_at).toBeUndefined();
    expect(incident.timeline.at(-1)).toMatchObject({ kind: "samu_guidance", text: "Orientar ligar para o SAMU 192 (ninguém confirmou)" });
    setTime(1000);
    expect(await conductor.tick()).toBe(0);
  });

  it("shrinks every wait with the time scale", async () => {
    build({ timeScale: 0.01 });
    await confirmFall();
    await conductor.tick();
    expect((await current()).escalation!.next_due_at).toEqual(new Date(t0.getTime() + 1200));
    nowMs = t0.getTime() + 1200;
    await conductor.tick();
    expect(stepStatuses(await current())).toEqual(["sent", "sent"]);
  });
});

describe("when something goes wrong", () => {
  it("a failed send is recorded and the next step comes after the retry delay", async () => {
    build({ adapters: { ...createSimulatedAdapters(), whatsapp_message: createSimulatedAdapter("whatsapp_message", { fail: () => true }) } });
    await confirmFall();
    await conductor.tick();
    const incident = await current();
    expect(stepStatuses(incident)).toEqual(["failed", "pending"]);
    expect(incident.timeline.at(-1)).toMatchObject({ kind: "step_failed" });
    expect(incident.escalation!.next_due_at).toEqual(at(10));
    setTime(10);
    await conductor.tick();
    expect(stepStatuses(await current())).toEqual(["failed", "sent"]);
  });

  it("an adapter that throws counts as a failed send", async () => {
    build({
      adapters: {
        ...createSimulatedAdapters(),
        whatsapp_message: { channel: "whatsapp_message", send: async () => { throw new Error("boom"); } },
      },
    });
    await confirmFall();
    await conductor.tick();
    const step = (await current()).escalation!.steps[0]!;
    expect(step.status).toBe("failed");
    expect(step.detail).toContain("boom");
  });

  it("a channel with no adapter counts as failed", async () => {
    build({ adapters: {} });
    await confirmFall();
    await conductor.tick();
    expect((await current()).escalation!.steps[0]).toMatchObject({ status: "failed", detail: "Canal não configurado" });
  });

  it("skips a step when the caregiver did not agree to the channel, and moves on at once", async () => {
    const memberships = await repo.listMemberships(DEMO_PERSON_ID);
    const maria = memberships.find((m) => m.caregiver_id === DEMO_CAREGIVERS.maria)!;
    await repo.upsertMembership({ ...maria, channels: [] });
    await confirmFall();
    await conductor.tick();
    const incident = await current();
    expect(stepStatuses(incident)).toEqual(["skipped", "pending"]);
    expect(incident.escalation!.steps[0]!.detail).toBe("Sem consentimento de Maria para este canal");
    expect(incident.escalation!.next_due_at).toEqual(t0);
    await conductor.tick();
    expect(stepStatuses(await current())).toEqual(["skipped", "sent"]);
    expect(calls.map((c) => c.caregiver)).toEqual(["Pedro"]);
  });

  it("an automated call needs the caregiver's consent to AI calls", async () => {
    const pedro = (await repo.listMemberships(DEMO_PERSON_ID)).find((m) => m.caregiver_id === DEMO_CAREGIVERS.pedro)!;
    await repo.upsertMembership({ ...pedro, accepts_ai_calls: false });
    await confirmFall();
    await conductor.tick();
    setTime(120);
    await conductor.tick();
    expect(stepStatuses(await current())).toEqual(["sent", "skipped"]);
  });

  it("recovers a step that stayed in 'sending' (for example after a restart)", async () => {
    await confirmFall();
    const stuck = await current();
    const next = structuredClone(stuck);
    next.escalation!.steps[0]!.status = "sending";
    next.escalation!.steps[0]!.claimed_at = t0;
    await repo.replaceIncident(next);
    nowMs = t0.getTime() + SENDING_TIMEOUT_MS + 1;
    await conductor.tick();
    const incident = await current();
    expect(incident.escalation!.steps[0]).toMatchObject({ status: "failed", detail: "Sem resposta do canal" });
    expect(calls).toHaveLength(0);
  });

  it("does not touch a step that another run is still sending", async () => {
    await confirmFall();
    const next = structuredClone(await current());
    next.escalation!.steps[0]!.status = "sending";
    next.escalation!.steps[0]!.claimed_at = t0;
    await repo.replaceIncident(next);
    setTime(5);
    await conductor.tick();
    expect(stepStatuses(await current())).toEqual(["sending", "pending"]);
    expect(calls).toHaveLength(0);
  });

  it("two ticks at the same moment send the step only once", async () => {
    await confirmFall();
    await Promise.all([conductor.tick(), conductor.tick()]);
    expect(calls).toHaveLength(1);
    expect(stepStatuses(await current())).toEqual(["sent", "pending"]);
  });

  it("continues after a restart: a new conductor reads everything from the repository", async () => {
    await confirmFall();
    await conductor.tick();
    build(); // a fresh service and conductor, as after a restart
    setTime(120);
    await conductor.tick();
    expect(stepStatuses(await current())).toEqual(["sent", "sent"]);
  });
});

describe("when a caregiver acts", () => {
  it("an acknowledgement stops the rest of the chain", async () => {
    await confirmFall();
    await conductor.tick();
    const incident = await current();
    const ack = await service.caregiverAction(incident.id, { type: "ack", caregiver_id: DEMO_CAREGIVERS.maria });
    expect(ack.ok).toBe(true);
    expect(stepStatuses(await current())).toEqual(["sent", "skipped"]);

    setTime(500);
    expect(await conductor.tick()).toBe(0);
    expect(calls).toHaveLength(1);
    expect((await current()).timeline.some((t) => t.kind === "samu_guidance")).toBe(false);
  });

  it("resolving as a false alarm stops it too", async () => {
    await confirmFall();
    const incident = await current();
    await service.caregiverAction(incident.id, { type: "false_alarm", caregiver_id: DEMO_CAREGIVERS.ana });
    expect(await conductor.tick()).toBe(0);
    expect(calls).toHaveLength(0);
    expect(stepStatuses(await current())).toEqual(["skipped", "skipped"]);
  });

  it("recordReply marks the step answered for the caregiver who got it", async () => {
    await confirmFall();
    await conductor.tick();
    const incident = await current();
    expect(await conductor.recordReply(incident.id, DEMO_CAREGIVERS.pedro)).toBeUndefined(); // Pedro was not told yet
    const replied = await conductor.recordReply(incident.id, DEMO_CAREGIVERS.maria);
    expect(replied?.escalation?.steps[0]?.status).toBe("answered");
    expect(replied?.timeline.at(-1)).toMatchObject({ kind: "step_answered", caregiver_id: DEMO_CAREGIVERS.maria });
  });
});
```

- [ ] **Step 2: Run (it must FAIL)**

```bash
pnpm --filter @nolie/api exec vitest run test/alerts/conductor.test.ts
```

Expected: FAIL: cannot resolve `../../src/alerts/escalation/adapters/simulated.js`.

- [ ] **Step 3: Create `api/src/alerts/escalation/types.ts`**

```ts
import type { Caregiver, Channel, EscalationStep, Incident, Membership, Person } from "../../db/types.js";

/** Everything a channel adapter needs to write its message or place its call. */
export interface IncidentContext {
  incident: Incident;
  person: Person;
  caregiver: Caregiver;
  membership: Membership;
  at: Date;
  /** For example "na sala" or "local desconhecido". The text the family sees about where it happened. */
  locationText: string;
}

export interface SendResult {
  status: "sent" | "failed";
  /** The provider's id for the message or call, if it has one. */
  provider_ref?: string;
  /** Shown in the timeline. */
  detail?: string;
}

/**
 * One way of reaching a caregiver. Stage 1 is simulated; a real WhatsApp message (P7) and a
 * real call implement the same interface. Later status changes (delivered, read, answered)
 * are reported to the conductor, not returned here.
 */
export interface ChannelAdapter {
  channel: Channel;
  send(step: EscalationStep, context: IncidentContext): Promise<SendResult>;
}

export type AdapterRegistry = Partial<Record<Channel, ChannelAdapter>>;
```

- [ ] **Step 4: Create `api/src/alerts/escalation/adapters/simulated.ts`**

```ts
import type { Channel, EscalationStep } from "../../../db/types.js";
import type { AdapterRegistry, ChannelAdapter, IncidentContext, SendResult } from "../types.js";

const WHAT: Record<Channel, (name: string) => string> = {
  whatsapp_message: (name) => `WhatsApp para ${name}`,
  whatsapp_call: (name) => `Ligação pelo WhatsApp para ${name}`,
  phone_call: (name) => `Ligando para ${name}`,
};

/**
 * Sends nothing. It only reports success, so the timeline and the timers can be shown
 * and rehearsed without any account (stage 1 of the channels).
 */
export function createSimulatedAdapter(
  channel: Channel,
  options: { fail?: (step: EscalationStep) => boolean; onSend?: (step: EscalationStep, context: IncidentContext) => void } = {},
): ChannelAdapter {
  return {
    channel,
    async send(step, context): Promise<SendResult> {
      options.onSend?.(step, context);
      if (options.fail?.(step)) {
        return { status: "failed", detail: `Simulado: falha ao contatar ${context.caregiver.name}` };
      }
      return {
        status: "sent",
        provider_ref: `sim-${channel}-${context.incident.id}-${step.order}`,
        detail: `${WHAT[channel](context.caregiver.name)} (simulado)`,
      };
    },
  };
}

export function createSimulatedAdapters(options: Parameters<typeof createSimulatedAdapter>[1] = {}): AdapterRegistry {
  return {
    whatsapp_message: createSimulatedAdapter("whatsapp_message", options),
    whatsapp_call: createSimulatedAdapter("whatsapp_call", options),
    phone_call: createSimulatedAdapter("phone_call", options),
  };
}
```

- [ ] **Step 5: Create `api/src/alerts/escalation/conductor.ts`**

```ts
import type { Repository } from "../../db/repository.js";
import type { Escalation, EscalationStep, Incident, TimelineEntry } from "../../db/types.js";
import { updateIncidentWithRetry } from "../../db/update.js";
import type { Effect } from "../incident/state-machine.js";
import type { AdapterRegistry, IncidentContext } from "./types.js";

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
}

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
      if (current.escalation) return undefined; // already started
      const next = structuredClone(current);
      next.updated_at = now;
      if (!policy || policy.steps.length === 0) {
        next.timeline.push(entry(now, "step_failed", "Sem política de escalonamento: ninguém foi avisado"));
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

  /** Runs every escalation that is due. Returns how many incidents it worked on. */
  async tick(): Promise<number> {
    const now = this.now();
    const due = await this.deps.repo.listDueEscalations(now);
    for (const incident of due) {
      try {
        await this.processIncident(incident.id);
      } catch (error) {
        this.deps.logger?.error(`escalation of ${incident.id} failed: ${String(error)}`);
      }
    }
    return due.length;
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
      await this.finishStep(incident.id, step.order, { status: "failed", detail: "Cuidador não cadastrado" }, now);
      return;
    }

    // 2. Consent: the channel must be listed, and an automated call needs `accepts_ai_calls`.
    const isCall = step.channel === "phone_call" || step.channel === "whatsapp_call";
    if (!membership.channels.includes(step.channel) || (isCall && !membership.accepts_ai_calls)) {
      await this.finishStep(
        incident.id,
        step.order,
        { status: "skipped", detail: `Sem consentimento de ${caregiver.name} para este canal` },
        now,
      );
      return;
    }

    // 3. Send.
    const adapter = this.deps.adapters[step.channel];
    let result: { status: "sent" | "failed"; provider_ref?: string; detail?: string };
    if (!adapter) {
      result = { status: "failed", detail: "Canal não configurado" };
    } else {
      const context: IncidentContext = {
        incident: claimed,
        person,
        caregiver,
        membership,
        at: now,
        locationText: claimed.location?.room ? `na ${claimed.location.room}` : "local desconhecido",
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
      if (!escalation || !target || current.status !== "escalating") return undefined;
      if (target.status !== "sending") return undefined; // someone else (an ack) already settled it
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
      this.schedule(nextEscalation, nextStep, result.status, at);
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
   * Development only: a caregiver "answers" a step, as if they replied or picked up the call.
   * Marks the step as answered and acknowledges the incident, which stops the rest of the chain.
   */
  async recordReply(incidentId: string, caregiverId: string): Promise<Incident | undefined> {
    const now = this.now();
    const stored = await updateIncidentWithRetry(this.deps.repo, incidentId, (current) => {
      if (current.status !== "escalating" || !current.escalation) return undefined;
      const step = current.escalation.steps.find((s) => s.caregiver_id === caregiverId && s.status === "sent");
      if (!step) return undefined;
      const next = structuredClone(current);
      const nextStep = next.escalation!.steps.find((s) => s.order === step.order)!;
      nextStep.status = "answered";
      next.updated_at = now;
      next.timeline.push(entry(now, "step_answered", "Respondeu ao aviso (simulado)", { order: step.order }, caregiverId));
      return next;
    });
    if (stored) this.deps.publish(stored, now);
    return stored;
  }
}
```

- [ ] **Step 6: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/alerts/conductor.test.ts
```

Expected: **19 tests pass**.

- [ ] **Step 7: Run**

```bash
pnpm -r typecheck
```

Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add api/src/alerts/escalation api/test/alerts/conductor.test.ts
git commit -m "feat(api): escalation conductor with simulated channels"
```


### Task 2: Wire the conductor into the server, add the development reply route, and test the whole chain

**Files:**
- Replace: `api/src/app.ts`
- Create: `api/src/routes/dev.ts`
- Modify: `api/src/config.ts`, `api/src/server.ts`, `api/test/incident-flow.test.ts`
- Test: `api/test/escalation-flow.test.ts`

**Interfaces:**
Consumes: `EscalationConductor`, `createSimulatedAdapters`, `AdapterRegistry` (Task 1); `IncidentService` (P2).
Produces: `buildApp` options `adapters`, `escalationTimeScale`, `startConductor`, `devEndpoints`; decorator `app.conductor`; `POST /api/dev/incidents/:id/simulate-reply` (body `{ caregiver_id }`; only when `devEndpoints`); env vars `DEV_ENDPOINTS` (`0` or `1`) and `ESCALATION_TIME_SCALE`. The service now calls `conductor.handleEffect` for every effect, so a confirmed fall starts the escalation.

- [ ] **Step 1: Create `api/test/escalation-flow.test.ts`**

```ts
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { FastifyInstance } from "fastify";
import { liveMessageSchema, type IncidentView, type LiveMessage } from "@nolie/shared";
import { buildApp } from "../src/app.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";
import { FakeWristband } from "../tools/fake-wristband.js";

let app: FastifyInstance;
let wristband: FakeWristband;
let dashboard: WebSocket;
let live: LiveMessage[];
let nowMs: number;
const t0 = new Date("2026-11-19T12:00:00.000Z").getTime();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for the condition");
    await sleep(10);
  }
}

async function firstIncident(): Promise<IncidentView> {
  const response = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/incidents` });
  return response.json().incidents[0];
}

async function setUp(options: { devEndpoints: boolean }): Promise<void> {
  const repo = new InMemoryRepository();
  await seedDemoData(repo);
  nowMs = t0;
  app = await buildApp({ repository: repo, clock: () => new Date(nowMs), devEndpoints: options.devEndpoints });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");

  live = [];
  dashboard = new WebSocket(`ws://127.0.0.1:${address.port}/ws/dashboard`);
  dashboard.on("message", (data) => live.push(liveMessageSchema.parse(JSON.parse(data.toString()))));
  await new Promise<void>((resolve, reject) => {
    dashboard.once("open", () => resolve());
    dashboard.once("error", reject);
  });
  await sleep(30);

  wristband = new FakeWristband({ url: `ws://127.0.0.1:${address.port}/ws/device` });
  await wristband.connect();
}

afterEach(async () => {
  wristband.close();
  dashboard.close();
  await app.close();
});

describe("a fall nobody cancels, end to end", () => {
  beforeEach(() => setUp({ devEndpoints: true }));

  it("walks the chain: WhatsApp, then the call, then a caregiver answers", async () => {
    await wristband.fall("confirmed", { clipSeconds: 1 });
    await until(() => live.some((m) => m.event.type === "incident_updated" && m.event.incident.status === "escalating"));

    await app.conductor.tick(); // step 1 is due at once
    let incident = await firstIncident();
    expect(incident.escalation!.steps.map((s) => s.status)).toEqual(["sent", "pending"]);
    expect(incident.timeline.some((t) => t.text === "WhatsApp para Maria (simulado)")).toBe(true);

    nowMs = t0 + 120_000;
    await app.conductor.tick(); // step 2 after the two minutes
    incident = await firstIncident();
    expect(incident.escalation!.steps.map((s) => s.status)).toEqual(["sent", "sent"]);

    const reply = await app.inject({
      method: "POST",
      url: `/api/dev/incidents/${incident.id}/simulate-reply`,
      payload: { caregiver_id: "cg_pedro" },
    });
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toMatchObject({ status: "acknowledged" });
    expect(reply.json().escalation.steps.map((s: { status: string }) => s.status)).toEqual(["sent", "answered"]);

    nowMs = t0 + 3_600_000;
    expect(await app.conductor.tick()).toBe(0); // nothing more happens
    expect((await firstIncident()).timeline.some((t) => t.kind === "samu_guidance")).toBe(false);
  });

  it("with nobody answering, the SAMU guidance appears at the end", async () => {
    await wristband.fall("confirmed");
    await until(() => live.some((m) => m.event.type === "incident_updated" && m.event.incident.status === "escalating"));
    await app.conductor.tick();
    nowMs = t0 + 120_000;
    await app.conductor.tick();
    nowMs = t0 + 360_000;
    await app.conductor.tick();
    const incident = await firstIncident();
    expect(incident.timeline.at(-1)).toMatchObject({ kind: "samu_guidance" });
    expect(incident.status).toBe("escalating"); // still open: only a person closes it
  });

  it("resolving over REST stops the chain", async () => {
    await wristband.fall("confirmed");
    await until(() => live.some((m) => m.event.type === "incident_updated" && m.event.incident.status === "escalating"));
    await app.conductor.tick();
    const incident = await firstIncident();
    const response = await app.inject({
      method: "POST",
      url: `/api/incidents/${incident.id}/resolve`,
      payload: { caregiver_id: "cg_maria", resolution: "ok_confirmed" },
    });
    expect(response.statusCode).toBe(200);
    nowMs = t0 + 600_000;
    expect(await app.conductor.tick()).toBe(0);
    expect((await firstIncident()).escalation!.steps.map((s) => s.status)).toEqual(["sent", "skipped"]);
  });

  it("every update the dashboard receives is a valid message", async () => {
    await wristband.fall("confirmed");
    await until(() => live.some((m) => m.event.type === "incident_updated" && m.event.incident.status === "escalating"));
    await app.conductor.tick();
    await until(() => live.some((m) => m.event.type === "incident_updated" && m.event.incident.escalation?.steps[0]?.status === "sent"));
    expect(live.length).toBeGreaterThan(3);
  });
});

describe("the development route", () => {
  it("does not exist unless it is turned on", async () => {
    await setUp({ devEndpoints: false });
    const response = await app.inject({
      method: "POST",
      url: "/api/dev/incidents/anything/simulate-reply",
      payload: { caregiver_id: "cg_maria" },
    });
    expect(response.statusCode).toBe(404);
  });

  it("answers 409 when that caregiver has not been told yet", async () => {
    await setUp({ devEndpoints: true });
    await wristband.fall("confirmed");
    await until(() => live.some((m) => m.event.type === "incident_updated" && m.event.incident.status === "escalating"));
    const incident = await firstIncident();
    const response = await app.inject({
      method: "POST",
      url: `/api/dev/incidents/${incident.id}/simulate-reply`,
      payload: { caregiver_id: "cg_maria" },
    });
    expect(response.statusCode).toBe(409);
  });
});
```

- [ ] **Step 2: Run (it must FAIL)**

```bash
pnpm --filter @nolie/api exec vitest run test/escalation-flow.test.ts
```

Expected: FAIL: `app.conductor` does not exist, the dev route answers 404 and no escalation is started.

- [ ] **Step 3: Create `api/src/routes/dev.ts`**

```ts
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { EscalationConductor } from "../alerts/escalation/conductor.js";
import type { IncidentService } from "../alerts/incident/service.js";

const body = z.object({ caregiver_id: z.string().min(1) });

/**
 * Development only (registered when `DEV_ENDPOINTS=1`): makes a caregiver "answer" so a demo
 * can be repeated without anyone really replying.
 */
export function registerDevRoutes(
  app: FastifyInstance,
  conductor: EscalationConductor,
  service: IncidentService,
): void {
  app.post<{ Params: { id: string } }>("/api/dev/incidents/:id/simulate-reply", async (request, reply) => {
    const parsed = body.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid body" });
    const replied = await conductor.recordReply(request.params.id, parsed.data.caregiver_id);
    if (!replied) return reply.code(409).send({ error: "no sent step for this caregiver" });
    const outcome = await service.caregiverAction(request.params.id, { type: "ack", caregiver_id: parsed.data.caregiver_id });
    if (!outcome.ok) return reply.code(409).send({ error: outcome.error });
    return service.toView(outcome.incident);
  });
}
```

- [ ] **Step 4: Create `api/src/app.ts`**

```ts
import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import { EscalationConductor } from "./alerts/escalation/conductor.js";
import { createSimulatedAdapters } from "./alerts/escalation/adapters/simulated.js";
import type { AdapterRegistry } from "./alerts/escalation/types.js";
import { IncidentService } from "./alerts/incident/service.js";
import { InMemoryRepository } from "./db/memory.js";
import type { Repository } from "./db/repository.js";
import { EventBus } from "./services/bus.js";
import { LocationStore } from "./services/locations.js";
import { ClipStore } from "./services/clips.js";
import { registerLocationRoutes } from "./routes/location.js";
import { registerClipRoutes } from "./routes/clips.js";
import { registerIncidentRoutes } from "./routes/incidents.js";
import { registerDevRoutes } from "./routes/dev.js";
import { registerDeviceWs } from "./ws/device.js";
import { registerDashboardWs } from "./ws/dashboard.js";
import { registerPhoneWs } from "./ws/phone.js";

declare module "fastify" {
  interface FastifyInstance {
    repository: Repository;
    incidents: IncidentService;
    conductor: EscalationConductor;
  }
}

export interface AppOptions {
  webOrigin?: string;
  logger?: boolean;
  /** Storage for incidents and the rest. Defaults to an empty in-memory repository. */
  repository?: Repository;
  /** If set, the location routes require `Authorization: Bearer <token>`. */
  locationToken?: string;
  /** If set, the incident routes require `Authorization: Bearer <token>`. */
  demoToken?: string;
  /** Folder to save audio clips in. Leave out to keep them in memory only. */
  clipsDir?: string;
  /** Injectable clock, for tests. */
  clock?: () => Date;
  /** Channel adapters for the escalation. Default: simulated adapters for every channel. */
  adapters?: AdapterRegistry;
  /** Multiplies every escalation wait (0.05 = 20 times faster). Default 1. */
  escalationTimeScale?: number;
  /** Starts the escalation timer (every second). The server turns it on; tests call `conductor.tick()` themselves. */
  startConductor?: boolean;
  /** Registers the development-only routes. */
  devEndpoints?: boolean;
}

/** Builds the server without starting it (tests start it on a free port). */
export async function buildApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? false });
  const bus = new EventBus();
  const repository = options.repository ?? new InMemoryRepository();
  const clips = new ClipStore(options.clipsDir || undefined);
  // The service asks the conductor to start escalations, and the conductor asks the service to
  // tell the dashboards: each gets the other through a closure.
  let conductor!: EscalationConductor;
  const incidents = new IncidentService({
    repo: repository,
    bus,
    clock: options.clock,
    onEffect: (effect, incident) => conductor.handleEffect(effect, incident),
    logger: { warn: (message) => app.log.warn(message) },
  });
  conductor = new EscalationConductor({
    repo: repository,
    adapters: options.adapters ?? createSimulatedAdapters(),
    publish: (incident, now) => incidents.publishIncident(incident, now),
    clock: options.clock,
    timeScale: options.escalationTimeScale,
    logger: { warn: (message) => app.log.warn(message), error: (message) => app.log.error(message) },
  });
  app.decorate("repository", repository);
  app.decorate("incidents", incidents);
  app.decorate("conductor", conductor);
  app.addHook("onClose", async () => {
    conductor.stop();
  });
  if (options.startConductor) conductor.start();

  await app.register(cors, { origin: options.webOrigin ?? "http://localhost:3000" });
  // Reject oversized messages (docs/19-api-design.md, security).
  await app.register(websocket, { options: { maxPayload: 1024 * 1024 } });

  app.get("/health", async () => ({ status: "ok" }));

  registerDeviceWs(app, bus, clips, incidents);
  registerDashboardWs(app, bus);
  registerPhoneWs(app, bus);
  registerLocationRoutes(app, bus, new LocationStore(), options.locationToken);
  registerClipRoutes(app, clips);
  registerIncidentRoutes(app, incidents, { demoToken: options.demoToken, clock: options.clock });
  if (options.devEndpoints) registerDevRoutes(app, conductor, incidents);

  return app;
}
```

- [ ] **Step 5: Edit `api/src/config.ts`**

Replace this exact text:

```ts
  /** MongoDB connection string. Empty = the in-memory repository (data is lost on restart). */
```

with:

```ts
  /** Registers the development-only routes (simulate a caregiver reply). Use "1" to turn on. */
  DEV_ENDPOINTS: z.enum(["0", "1"]).default("0"),
  /** Multiplies every escalation wait: 0.05 makes 120 s last 6 s. For rehearsals. */
  ESCALATION_TIME_SCALE: z.coerce.number().positive().default(1),
  /** MongoDB connection string. Empty = the in-memory repository (data is lost on restart). */
```

- [ ] **Step 6: Edit `api/src/server.ts`**

Replace this exact text:

```ts
  demoToken: config.DEMO_TOKEN,
```

with:

```ts
  demoToken: config.DEMO_TOKEN,
  escalationTimeScale: config.ESCALATION_TIME_SCALE,
  devEndpoints: config.DEV_ENDPOINTS === "1",
  startConductor: true,
```

- [ ] **Step 7: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/escalation-flow.test.ts
```

Expected: **6 tests pass**.

- [ ] **Step 8: One older test now fails, on purpose**

Because a confirmed fall now starts the escalation, the incident's timeline gains one more entry, `escalation_started`. The P2 test that listed the timeline exactly needs that entry.

- [ ] **Step 9: Run (it must FAIL)**

```bash
pnpm --filter @nolie/api exec vitest run test/incident-flow.test.ts
```

Expected: exactly one failure, in `a fall that nobody cancels becomes an escalating incident with its clip`: the received timeline has an extra `escalation_started`.

- [ ] **Step 10: Edit `api/test/incident-flow.test.ts`**

Replace this exact text:

```ts
    expect(incident!.timeline.map((t) => t.kind)).toEqual([
      "detected",
      "clip_attached",
      "checked",
      "alarm_started",
      "confirmed",
    ]);
```

with:

```ts
    expect(incident!.timeline.map((t) => t.kind)).toEqual([
      "detected",
      "clip_attached",
      "checked",
      "alarm_started",
      "confirmed",
      "escalation_started",
    ]);
```

- [ ] **Step 11: Run**

```bash
pnpm -r typecheck
pnpm --filter @nolie/api test
```

Expected: no type errors and the whole suite passes (**137 tests**).

- [ ] **Step 12: Commit**

```bash
git add api/src api/test
git commit -m "feat(api): start the escalation on a confirmed fall, dev reply route and end-to-end test"
```


### Task 3: Document the demo and run it by hand

**Files:**
- Modify: `api/README.md`

**Interfaces:**
Consumes: everything above. Produces: the documented rehearsal recipe (`DEV_ENDPOINTS=1 ESCALATION_TIME_SCALE=0.05`).

- [ ] **Step 1: Edit `api/README.md`**

Replace this exact text:

```markdown
## Notes
```

with:

````markdown
## Escalation demo

The escalation runs on a timer. For a rehearsal, shrink the waits and turn on the development reply route:

```bash
DEV_ENDPOINTS=1 ESCALATION_TIME_SCALE=0.05 pnpm dev:api
```

In another terminal send a fall that nobody cancels, and watch the incident:

```bash
pnpm --filter @nolie/api fake confirmed --clip-seconds 2
curl -s http://127.0.0.1:4000/api/persons/person_seu_jose/incidents
```

With `ESCALATION_TIME_SCALE=0.05` the WhatsApp step is sent at once, the call to Pedro about 6 s later, and the SAMU 192 guidance about 12 s after that. To make a caregiver answer (which stops the rest), use the incident `id` from the JSON:

```bash
curl -s -X POST http://127.0.0.1:4000/api/dev/incidents/<id>/simulate-reply -H 'content-type: application/json' -d '{"caregiver_id":"cg_pedro"}'
```

Nothing is really sent: the channels are simulated (`src/alerts/escalation/adapters/simulated.ts`).

## Notes
````

- [ ] **Step 2: Run**

```bash
(cd api && DEV_ENDPOINTS=1 ESCALATION_TIME_SCALE=0.05 PORT=4014 HOST=127.0.0.1 CLIPS_DIR= npx tsx src/server.ts > /tmp/nolie-p4.log 2>&1 &)
sleep 4
(cd api && npx tsx tools/fake-wristband.ts confirmed --clip-seconds 1 --url ws://127.0.0.1:4014/ws/device)
sleep 9
curl -s http://127.0.0.1:4014/api/persons/person_seu_jose/incidents | python3 -c 'import sys,json; i=json.load(sys.stdin)["incidents"][0]; print("steps:", [s["status"] for s in i["escalation"]["steps"]])'
ID=$(curl -s http://127.0.0.1:4014/api/persons/person_seu_jose/incidents | python3 -c 'import sys,json; print(json.load(sys.stdin)["incidents"][0]["id"])')
curl -s -X POST http://127.0.0.1:4014/api/dev/incidents/$ID/simulate-reply -H 'content-type: application/json' -d '{"caregiver_id":"cg_pedro"}' | python3 -c 'import sys,json; i=json.load(sys.stdin); print("status:", i["status"], [s["status"] for s in i["escalation"]["steps"]])'
kill $(lsof -ti tcp:4014); rm -f /tmp/nolie-p4.log
```

Expected: prints `steps: ['sent', 'sent']` (WhatsApp to Maria and the call to Pedro were both sent within about 9 s) and then `status: acknowledged ['sent', 'answered']` after Pedro's simulated answer.

- [ ] **Step 3: Commit**

```bash
git add api/README.md
git commit -m "docs(api): escalation demo recipe"
```
