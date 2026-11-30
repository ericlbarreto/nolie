import { beforeEach, describe, expect, it } from "vitest";
import type { DeviceEvent, LiveMessage } from "@nolie/shared";
import { IncidentService, ONLINE_WINDOW_MS, isOnline } from "../../src/alerts/incident/service.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import type { Repository } from "../../src/db/repository.js";
import { DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import type { Incident } from "../../src/db/types.js";
import { EventBus } from "../../src/services/bus.js";

const device = DEMO_DEVICE_ID;
const t0 = new Date("2026-11-19T12:00:00.000Z");

const detected = (id = "b1-1"): DeviceEvent => ({ type: "fall_detected", device_id: device, id, device_ms: 1000, impact_g: 8.9, trigger: "strong" });
const checked = (calm = true): DeviceEvent => ({ type: "fall_checked", device_id: device, id: "b1-2", incident_ref: "b1-1", mad_g: 0.01, gyro_median_dps: 3, calm });
const confirmed: DeviceEvent = { type: "fall_confirmed", device_id: device, id: "b1-3", incident_ref: "b1-1", impact_g: 8.9 };

let repo: Repository;
let bus: EventBus;
let service: IncidentService;
let live: LiveMessage[];
let clockMs: number;

function build(overrides: { repo?: Repository; onEffect?: ConstructorParameters<typeof IncidentService>[0]["onEffect"] } = {}) {
  repo = overrides.repo ?? repo;
  service = new IncidentService({ repo, bus, clock: () => new Date(clockMs), onEffect: overrides.onEffect });
}

async function onlyIncident(): Promise<Incident> {
  const list = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
  expect(list).toHaveLength(1);
  return list[0]!;
}

beforeEach(async () => {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  bus = new EventBus();
  live = [];
  bus.subscribe((m) => live.push(m));
  clockMs = t0.getTime();
  build();
});

describe("a fall that nobody cancels", () => {
  it("opens, checks and confirms the incident, and tells the dashboard each time", async () => {
    await service.handleDeviceEvent(detected());
    clockMs += 3000;
    await service.handleDeviceEvent(checked());
    clockMs += 20000;
    await service.handleDeviceEvent(confirmed);

    const incident = await onlyIncident();
    expect(incident.status).toBe("escalating");
    expect(incident.key).toBe(`${device}:b1-1`);
    expect(incident.timeline.map((t) => t.kind)).toEqual(["detected", "checked", "alarm_started", "confirmed"]);
    expect(incident.person_id).toBe(DEMO_PERSON_ID);

    const updates = live.filter((m) => m.event.type === "incident_updated");
    expect(updates).toHaveLength(3);
    expect(updates.every((m) => m.source === "system")).toBe(true);
  });

  it("runs the escalation effect and publishes the incident it returns", async () => {
    const seen: string[] = [];
    build({
      onEffect: async (effect, incident) => {
        seen.push(effect.type);
        return (await repo.replaceIncident({ ...incident, note: "escalation started" }))!;
      },
    });
    await service.handleDeviceEvent(detected());
    await service.handleDeviceEvent(checked());
    await service.handleDeviceEvent(confirmed);

    expect(seen).toEqual(["start_escalation"]);
    expect((await onlyIncident()).note).toBe("escalation started");
    const last = [...live].reverse().find((m) => m.event.type === "incident_updated");
    expect(last?.event.type === "incident_updated" && last.event.incident.note).toBe("escalation started");
  });
});

describe("a new fall racing a closing incident", () => {
  it("opens a new incident when the open one is resolved between the search and the update", async () => {
    await service.handleDeviceEvent(detected("b1-1"));
    const first = await onlyIncident();
    let closed = false;
    const racing = new Proxy(repo, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (prop !== "findNonFinalByPerson") return typeof value === "function" ? value.bind(target) : value;
        return async (personId: string) => {
          const found = await target.findNonFinalByPerson(personId);
          if (!closed) {
            closed = true;
            const latest = (await target.getIncident(first.id))!;
            await target.replaceIncident({ ...latest, status: "resolved", closed_at: new Date(clockMs) });
          }
          return found;
        };
      },
    }) as Repository;
    build({ repo: racing });

    await service.handleDeviceEvent(detected("b2-1"));

    const all = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    expect(all).toHaveLength(2);
    expect(all.find((i) => i.id === first.id)?.status).toBe("resolved");
    const fresh = all.find((i) => i.id !== first.id)!;
    expect(fresh.key).toBe(`${device}:b2-1`);
    expect(fresh.status).toBe("detected");
    expect(await repo.recordDeviceEvent({ device_id: device, event_id: "b2-1", type: "fall_detected", received_at: new Date(clockMs), payload: detected("b2-1") })).toBe(false);
  });
});

describe("other outcomes", () => {
  it("a cancelled fall ends as cancelled", async () => {
    await service.handleDeviceEvent(detected());
    await service.handleDeviceEvent(checked());
    await service.handleDeviceEvent({ type: "fall_cancelled", device_id: device, id: "b1-3", incident_ref: "b1-1" });
    expect((await onlyIncident()).status).toBe("cancelled");
  });

  it("an active person after the impact is dismissed", async () => {
    await service.handleDeviceEvent(detected());
    await service.handleDeviceEvent(checked(false));
    expect((await onlyIncident()).status).toBe("dismissed");
  });

  it("sos opens an incident that escalates at once", async () => {
    let effects = 0;
    build({ onEffect: async (_e, incident) => { effects += 1; return incident; } });
    await service.handleDeviceEvent({ type: "sos", device_id: device, id: "b1-9" });
    const incident = await onlyIncident();
    expect(incident).toMatchObject({ type: "sos", status: "escalating" });
    expect(effects).toBe(1);
  });

  it("a second fall while one is open is a repeat, not a new incident", async () => {
    await service.handleDeviceEvent(detected("b1-1"));
    await service.handleDeviceEvent(detected("b1-5"));
    const incident = await onlyIncident();
    expect(incident.repeats).toHaveLength(1);
    expect(incident.timeline.map((t) => t.kind)).toEqual(["detected", "repeat"]);
  });

  it("a fall minutes after an alert that was never closed gets a card of its own", async () => {
    await service.handleDeviceEvent(detected("b1-1"));
    clockMs += 2 * 3600_000; // hours later, the first alert still open
    await service.handleDeviceEvent(detected("b1-2"));
    const all = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    expect(all).toHaveLength(2);
    expect(all[0]!.repeats).toHaveLength(0);
  });

  it("a new fall after the previous incident is final opens a new incident", async () => {
    await service.handleDeviceEvent(detected("b1-1"));
    await service.handleDeviceEvent(checked(false)); // dismissed
    await service.handleDeviceEvent(detected("b1-6"));
    expect(await repo.listIncidentsByPerson(DEMO_PERSON_ID)).toHaveLength(2);
  });
});

describe("safety against resends and strangers", () => {
  it("the same event twice changes nothing the second time", async () => {
    await service.handleDeviceEvent(detected());
    await service.handleDeviceEvent(detected());
    const incident = await onlyIncident();
    expect(incident.timeline.map((t) => t.kind)).toEqual(["detected"]);
    expect(incident.repeats).toHaveLength(0);
  });

  it("ignores events from a wristband that is not registered", async () => {
    await service.handleDeviceEvent({ ...detected(), device_id: "unknown-device" });
    expect(await repo.listIncidentsByPerson(DEMO_PERSON_ID)).toHaveLength(0);
    expect(live).toHaveLength(0);
  });

  it("ignores an event that has no incident to belong to", async () => {
    await service.handleDeviceEvent(checked());
    expect(await repo.listIncidentsByPerson(DEMO_PERSON_ID)).toHaveLength(0);
  });

  it("finds the incident by incident_ref even when a newer one exists", async () => {
    await service.handleDeviceEvent(detected("b1-1"));
    await service.handleDeviceEvent(checked(false)); // dismissed: final
    await service.handleDeviceEvent(detected("b1-6")); // a new, open incident
    // A late confirmation of the FIRST fall must not touch the newer incident.
    await service.handleDeviceEvent(confirmed);
    const list = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    const first = list.find((i) => i.key === `${device}:b1-1`)!;
    const second = list.find((i) => i.key === `${device}:b1-6`)!;
    expect(first.status).toBe("dismissed");
    expect(first.timeline.at(-1)?.kind).toBe("note");
    expect(second.status).toBe("detected");
  });
});

describe("failures while handling", () => {
  it("a failed event is not remembered, so the wristband's resend is processed", async () => {
    const real = repo;
    let fail = true;
    const flaky: Repository = Object.create(real);
    flaky.createIncident = async (draft) => {
      if (fail) {
        fail = false;
        throw new Error("database down");
      }
      return real.createIncident(draft);
    };
    build({ repo: flaky });
    await expect(service.handleDeviceEvent(detected())).rejects.toThrow("database down");
    expect(await real.listIncidentsByPerson(DEMO_PERSON_ID)).toHaveLength(0);

    await service.handleDeviceEvent(detected()); // the resend
    expect((await onlyIncident()).key).toBe(`${device}:b1-1`);
  });

  it("an effect that throws does not reject, and the update was still published", async () => {
    build({
      onEffect: async () => {
        throw new Error("sms provider down");
      },
    });
    await service.handleDeviceEvent(detected());
    await service.handleDeviceEvent(checked());
    await service.handleDeviceEvent(confirmed);
    expect((await onlyIncident()).status).toBe("escalating");
    const last = [...live].reverse().find((m) => m.event.type === "incident_updated");
    expect(last?.event.type === "incident_updated" && last.event.incident.status).toBe("escalating");
  });
});

describe("heartbeat and online status", () => {
  it("stores battery and last seen, and publishes device_status", async () => {
    await service.handleDeviceEvent({ type: "heartbeat", device_id: device, battery: 71, wifi_rssi: -60, boot_id: "b1" });
    const stored = await repo.getDevice(device);
    expect(stored).toMatchObject({ battery: 71, wifi_rssi: -60, boot_id: "b1" });
    expect(stored?.last_seen_at).toEqual(t0);
    const status = live.find((m) => m.event.type === "device_status");
    expect(status?.event).toMatchObject({ type: "device_status", device_id: device, online: true, battery: 71 });
  });

  it("isOnline is true for three minutes and false after", () => {
    const seen = { last_seen_at: t0 };
    expect(isOnline(seen, new Date(t0.getTime() + ONLINE_WINDOW_MS))).toBe(true);
    expect(isOnline(seen, new Date(t0.getTime() + ONLINE_WINDOW_MS + 1))).toBe(false);
    expect(isOnline({}, t0)).toBe(false);
  });

  it("any wristband event counts as being seen", async () => {
    await service.handleDeviceEvent(detected());
    expect((await repo.getDevice(device))?.last_seen_at).toEqual(t0);
  });
});

describe("audio clip", () => {
  it("attaches to the incident named by incident_ref", async () => {
    await service.handleDeviceEvent(detected());
    clockMs += 31000;
    await service.attachClip({ clip_id: "clp_1", device_id: device, incident_ref: "b1-1", seconds: 30 });
    const incident = await onlyIncident();
    expect(incident.clip).toMatchObject({ clip_id: "clp_1", seconds: 30 });
    expect(incident.timeline.at(-1)).toMatchObject({ kind: "clip_attached", text: "Áudio de 30 s gravado" });
    const view = live.at(-1)?.event;
    expect(view?.type === "incident_updated" && view.incident.clip?.url).toBe("/api/clips/clp_1/audio.wav");
  });

  it("does nothing when there is no incident", async () => {
    await service.attachClip({ clip_id: "clp_x", device_id: device, seconds: 30 });
    expect(live).toHaveLength(0);
  });
});

describe("caregiver actions", () => {
  async function escalating(): Promise<Incident> {
    await service.handleDeviceEvent(detected());
    await service.handleDeviceEvent(checked());
    await service.handleDeviceEvent(confirmed);
    return onlyIncident();
  }

  it("ack, then resolve", async () => {
    const incident = await escalating();
    const ack = await service.caregiverAction(incident.id, { type: "ack", caregiver_id: "cg_maria" });
    expect(ack.ok && ack.incident.status).toBe("acknowledged");
    const resolved = await service.caregiverAction(incident.id, {
      type: "resolve",
      caregiver_id: "cg_maria",
      resolution: "ok_confirmed",
    });
    expect(resolved.ok && resolved.incident.status).toBe("resolved");
  });

  it("answers invalid_transition and not_found", async () => {
    const incident = await escalating();
    await service.caregiverAction(incident.id, { type: "false_alarm", caregiver_id: "cg_maria" });
    expect(await service.caregiverAction(incident.id, { type: "ack", caregiver_id: "cg_maria" })).toEqual({
      ok: false,
      error: "invalid_transition",
    });
    expect(await service.caregiverAction("nope", { type: "ack", caregiver_id: "cg_maria" })).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  it("retries when another change was stored first", async () => {
    const incident = await escalating();
    // The first attempt to store loses the race; the service must read again and succeed.
    let failures = 1;
    const real = repo;
    const flaky: Repository = Object.create(real);
    flaky.replaceIncident = async (next) => {
      if (failures > 0) {
        failures -= 1;
        await real.replaceIncident({ ...(await real.getIncident(next.id))!, note: "changed by someone else" });
        return undefined;
      }
      return real.replaceIncident(next);
    };
    build({ repo: flaky });
    const result = await service.caregiverAction(incident.id, { type: "ack", caregiver_id: "cg_maria" });
    expect(result.ok).toBe(true);
    const stored = await real.getIncident(incident.id);
    expect(stored).toMatchObject({ status: "acknowledged", note: "changed by someone else" });
  });
});
