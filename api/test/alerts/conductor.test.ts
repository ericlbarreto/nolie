import { beforeEach, describe, expect, it } from "vitest";
import type { DeviceEvent, LiveMessage } from "@nolie/shared";
import { createSimulatedAdapter, createSimulatedAdapters } from "../../src/alerts/escalation/adapters/simulated.js";
import { EscalationConductor, SENDING_TIMEOUT_MS, type ConductorDeps } from "../../src/alerts/escalation/conductor.js";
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

function build(options: { adapters?: AdapterRegistry; timeScale?: number; outbound?: ConductorDeps["outbound"] } = {}): void {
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
    ...(options.outbound ? { outbound: options.outbound } : {}),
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
    expect(incident.timeline.map((t) => t.kind)).toEqual(expect.arrayContaining(["step_failed", "samu_guidance"]));
    expect(incident.timeline.at(-1)).toMatchObject({ kind: "samu_guidance" });
    await conductor.startEscalation(incident);
    expect((await current()).timeline.filter((t) => t.kind === "samu_guidance")).toHaveLength(1);
  });
});

describe("recovering an escalation that never started", () => {
  it("starts it on the next tick when the start effect failed", async () => {
    let fail = true;
    const flaky = new Proxy(repo, {
      get(target, prop, receiver) {
        if (prop === "getPolicy") {
          return async (...args: Parameters<InMemoryRepository["getPolicy"]>) => {
            if (fail) {
              fail = false;
              throw new Error("database down");
            }
            return target.getPolicy(...args);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as InMemoryRepository;
    const realRepo = repo;
    repo = flaky;
    build();
    const incident = await confirmFall();
    expect(incident.status).toBe("escalating");
    expect(incident.escalation).toBeUndefined();

    expect(await conductor.tick()).toBeGreaterThanOrEqual(1);
    const after = (await realRepo.listIncidentsByPerson(DEMO_PERSON_ID))[0]!;
    expect(after.escalation).toBeDefined();
    expect(after.timeline.some((t) => t.kind === "escalation_started")).toBe(true);
    expect(live.at(-1)?.event.type).toBe("incident_updated");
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

  it("with no wait after the message, the call goes on the next tick, at the same time", async () => {
    const policy = (await repo.getPolicy(DEMO_PERSON_ID))!;
    await repo.upsertPolicy({ ...policy, steps: policy.steps.map((st) => (st.order === 1 ? { ...st, wait_s: 0 } : st)) });
    await confirmFall();
    await conductor.tick();
    expect((await current()).escalation!.next_due_at).toEqual(t0);
    expect(await conductor.tick()).toBe(1);
    expect(stepStatuses(await current())).toEqual(["sent", "sent"]);
    expect(calls.map((c) => c.channel)).toEqual(["whatsapp_message", "phone_call"]);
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

  it("skips the step of someone removed from the family, and moves on at once", async () => {
    await confirmFall();
    await repo.deleteMembership(DEMO_PERSON_ID, DEMO_CAREGIVERS.maria);
    await conductor.tick();
    const incident = await current();
    expect(stepStatuses(incident)).toEqual(["skipped", "pending"]);
    expect(incident.escalation!.steps[0]!.detail).toBe("Cuidador não cadastrado");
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

describe("evaluator mode (outbound gate)", () => {
  /** A gate where only `owner` (a phone) is the verified owner, and the day's budget is `budget`. */
  function gate(owner: string | undefined, budget: { whatsapp: number; call: number } = { whatsapp: 9, call: 9 }) {
    const taken: string[] = [];
    return {
      taken,
      outbound: {
        isOwner: async (personId: string, phone: string) => personId === DEMO_PERSON_ID && phone === owner,
        take: (personId: string, kind: "whatsapp" | "call") => {
          if (budget[kind] <= 0) return false;
          budget[kind] -= 1;
          taken.push(`${kind}|${personId}`);
          return true;
        },
      },
    };
  }

  it("a WhatsApp step for someone who is not the verified owner is skipped as no consent; the call still goes out", async () => {
    const g = gate(undefined);
    build({ outbound: g.outbound });
    await confirmFall();
    await conductor.tick();
    let incident = await current();
    expect(stepStatuses(incident)).toEqual(["skipped", "pending"]);
    expect(incident.escalation!.steps[0]!.detail).toBe("Sem consentimento de Maria para este canal");
    await conductor.tick();
    incident = await current();
    expect(stepStatuses(incident)).toEqual(["skipped", "sent"]);
    expect(calls.map((c) => [c.channel, c.caregiver])).toEqual([["phone_call", "Pedro"]]);
    expect(g.taken).toEqual([`call|${DEMO_PERSON_ID}`]);
  });

  it("the verified owner gets the WhatsApp, counted against the Seu José's day", async () => {
    const g = gate("+55 00 00000-0001");
    build({ outbound: g.outbound });
    await confirmFall();
    await conductor.tick();
    expect(stepStatuses(await current())).toEqual(["sent", "pending"]);
    expect(g.taken).toEqual([`whatsapp|${DEMO_PERSON_ID}`]);
  });

  it("over the day's budget a step is skipped (not failed) and the next one goes on time", async () => {
    const g = gate("+55 00 00000-0001", { whatsapp: 0, call: 0 });
    build({ outbound: g.outbound });
    await confirmFall();
    await conductor.tick();
    let incident = await current();
    expect(incident.escalation!.steps[0]).toMatchObject({ status: "skipped", detail: "Limite diário de mensagens atingido: não enviado" });
    expect(incident.escalation!.next_due_at).toEqual(t0);
    await conductor.tick();
    incident = await current();
    expect(incident.escalation!.steps[1]).toMatchObject({ status: "skipped", detail: "Limite diário de ligações atingido: não enviado" });
    expect(calls).toEqual([]);
  });
});
