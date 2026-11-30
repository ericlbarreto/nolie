import { describe, expect, it } from "vitest";
import type { DeviceEvent } from "@nolie/shared";
import { applyCaregiverAction, applyDeviceEvent, type EventContext } from "../../src/alerts/incident/state-machine.js";
import type { Incident, IncidentStatus } from "../../src/db/types.js";
import { draftIncident } from "../helpers/incidents.js";

const now = new Date("2026-11-19T12:00:10.000Z");
const ctx: EventContext = { now, person_id: "person_seu_jose" };

const device = "wristband-001";
const detected = (over: Partial<Extract<DeviceEvent, { type: "fall_detected" }>> = {}): DeviceEvent => ({
  type: "fall_detected",
  device_id: device,
  id: "boot1-1",
  device_ms: 5000,
  impact_g: 8.9,
  trigger: "free_fall_impact",
  free_fall_ms: 168,
  thresholds_version: "v2",
  ...over,
});
const checked = (calm: boolean): DeviceEvent => ({
  type: "fall_checked",
  device_id: device,
  id: "boot1-2",
  incident_ref: "boot1-1",
  device_ms: 8000,
  mad_g: 0.009,
  gyro_median_dps: 3,
  calm,
});
const confirmed: DeviceEvent = { type: "fall_confirmed", device_id: device, id: "boot1-3", incident_ref: "boot1-1", impact_g: 8.9 };
const cancelled: DeviceEvent = { type: "fall_cancelled", device_id: device, id: "boot1-3", incident_ref: "boot1-1" };
const sos: DeviceEvent = { type: "sos", device_id: device, id: "boot1-9" };
const answer = (a: "ok" | "help"): DeviceEvent => ({ type: "triage_answer", device_id: device, id: "boot1-4", incident_ref: "boot1-1", answer: a });

/** An incident in the given status, as the repository would return it. */
function incident(status: IncidentStatus, over: Partial<Incident> = {}): Incident {
  return { ...draftIncident({ status }), id: "inc_1", version: 3, ...over };
}

function kinds(i: Incident): string[] {
  return i.timeline.map((t) => t.kind);
}

describe("fall_detected", () => {
  it("creates a detected incident with the sensor trace", () => {
    const result = applyDeviceEvent(null, detected(), ctx);
    expect(result.kind).toBe("create");
    if (result.kind !== "create") return;
    expect(result.draft).toMatchObject({
      key: "wristband-001:boot1-1",
      person_id: "person_seu_jose",
      type: "fall",
      status: "detected",
      opened_at: now,
    });
    expect(result.draft.sensor_trace).toEqual({
      thresholds_version: "v2",
      trigger: "free_fall_impact",
      impact_g: 8.9,
      free_fall_ms: 168,
      detected_device_ms: 5000,
    });
    expect(result.draft.timeline.map((t) => t.kind)).toEqual(["detected"]);
    expect(result.effects).toEqual([]);
  });

  it("uses the server time in the key when the event has no id", () => {
    const result = applyDeviceEvent(null, detected({ id: undefined }), ctx);
    expect(result.kind === "create" && result.draft.key).toBe(`wristband-001:t${now.getTime()}`);
  });

  it("becomes a repeat while the incident is not final", () => {
    for (const status of ["detected", "alarm", "escalating", "acknowledged"] as const) {
      const result = applyDeviceEvent(incident(status), detected({ id: "boot1-7" }), ctx);
      expect(result.kind).toBe("update");
      if (result.kind !== "update") continue;
      expect(result.incident.status).toBe(status);
      expect(result.incident.repeats).toEqual([{ at: now, impact_g: 8.9 }]);
      expect(kinds(result.incident)).toEqual(["repeat"]);
      expect(result.effects).toEqual([]);
    }
  });

  it("a later fall opens a new alert even when an older one was never closed", () => {
    const old = new Date(now.getTime() - 31_000);
    for (const status of ["detected", "alarm", "escalating", "acknowledged"] as const) {
      const result = applyDeviceEvent(incident(status, { opened_at: old }), detected({ id: "boot1-7" }), ctx);
      expect(result.kind).toBe("create");
    }
    // the clock counts from the last impact of the same fall, not from the opening
    const recent = applyDeviceEvent(incident("alarm", { opened_at: new Date(now.getTime() - 60_000), repeats: [{ at: new Date(now.getTime() - 10_000), impact_g: 9 }] }), detected({ id: "boot1-7" }), ctx);
    expect(recent.kind).toBe("update");
  });

  it("opens a new incident when the previous one is final", () => {
    const result = applyDeviceEvent(incident("resolved"), detected({ id: "boot1-8" }), ctx);
    expect(result.kind).toBe("create");
  });
});

describe("fall_checked", () => {
  it("calm: detected becomes alarm", () => {
    const result = applyDeviceEvent(incident("detected"), checked(true), ctx);
    expect(result.kind).toBe("update");
    if (result.kind !== "update") return;
    expect(result.incident.status).toBe("alarm");
    expect(kinds(result.incident)).toEqual(["checked", "alarm_started"]);
    expect(result.incident.sensor_trace.checked).toEqual({
      mad_g: 0.009,
      gyro_median_dps: 3,
      calm: true,
      checked_device_ms: 8000,
    });
  });

  it("not calm: detected becomes dismissed and closes", () => {
    const result = applyDeviceEvent(incident("detected"), checked(false), ctx);
    expect(result.kind).toBe("update");
    if (result.kind !== "update") return;
    expect(result.incident.status).toBe("dismissed");
    expect(result.incident.closed_at).toEqual(now);
    expect(kinds(result.incident)).toEqual(["checked"]);
  });

  it("does nothing when the incident is not waiting for a check", () => {
    for (const status of ["alarm", "escalating", "acknowledged"] as const) {
      expect(applyDeviceEvent(incident(status), checked(true), ctx).kind).toBe("none");
    }
  });
});

describe("fall_cancelled", () => {
  it("cancels while detected or in alarm", () => {
    for (const status of ["detected", "alarm"] as const) {
      const result = applyDeviceEvent(incident(status), cancelled, ctx);
      expect(result.kind).toBe("update");
      if (result.kind !== "update") continue;
      expect(result.incident.status).toBe("cancelled");
      expect(result.incident.closed_at).toEqual(now);
      expect(kinds(result.incident)).toEqual(["cancelled"]);
    }
  });

  it("does nothing once the escalation started", () => {
    expect(applyDeviceEvent(incident("escalating"), cancelled, ctx).kind).toBe("none");
  });
});

describe("fall_confirmed", () => {
  it("starts the escalation from detected or alarm", () => {
    for (const status of ["detected", "alarm"] as const) {
      const result = applyDeviceEvent(incident(status), confirmed, ctx);
      expect(result.kind).toBe("update");
      if (result.kind !== "update") continue;
      expect(result.incident.status).toBe("escalating");
      expect(kinds(result.incident)).toEqual(["confirmed"]);
      expect(result.effects).toEqual([{ type: "start_escalation" }]);
    }
  });

  it("does nothing when already escalating", () => {
    expect(applyDeviceEvent(incident("escalating"), confirmed, ctx).kind).toBe("none");
  });
});

describe("sos", () => {
  it("an SOS long after an alert opened is a new alert", () => {
    const result = applyDeviceEvent(incident("acknowledged", { opened_at: new Date(now.getTime() - 5 * 60_000) }), sos, ctx);
    expect(result.kind).toBe("create");
    if (result.kind === "create") expect(result.draft.type).toBe("sos");
  });

  it("creates an sos incident that escalates at once", () => {
    const result = applyDeviceEvent(null, sos, ctx);
    expect(result.kind).toBe("create");
    if (result.kind !== "create") return;
    expect(result.draft).toMatchObject({ type: "sos", status: "escalating", key: "wristband-001:boot1-9" });
    expect(result.draft.timeline.map((t) => t.kind)).toEqual(["sos"]);
    expect(result.effects).toEqual([{ type: "start_escalation" }]);
  });

  it("promotes a waiting fall incident instead of creating a second one", () => {
    const result = applyDeviceEvent(incident("alarm"), sos, ctx);
    expect(result.kind).toBe("update");
    if (result.kind !== "update") return;
    expect(result.incident.status).toBe("escalating");
    expect(result.incident.type).toBe("fall");
    expect(result.effects).toEqual([{ type: "start_escalation" }]);
  });

  it("only adds a timeline entry when already escalating", () => {
    const result = applyDeviceEvent(incident("escalating"), sos, ctx);
    expect(result.kind).toBe("update");
    if (result.kind !== "update") return;
    expect(result.incident.status).toBe("escalating");
    expect(kinds(result.incident)).toEqual(["sos"]);
    expect(result.effects).toEqual([]);
  });
});

describe("triage_answer (stage 2)", () => {
  it("ok cancels the incident", () => {
    const result = applyDeviceEvent(incident("alarm"), answer("ok"), ctx);
    expect(result.kind === "update" && result.incident.status).toBe("cancelled");
  });

  it("ok on the wristband while the family is being alerted ends the alert and skips the remaining steps", () => {
    for (const status of ["escalating", "acknowledged"] as const) {
      const result = applyDeviceEvent(incident(status), answer("ok"), ctx);
      expect(result.kind, status).toBe("update");
      if (result.kind !== "update") continue;
      expect(result.incident.status).toBe("resolved");
      expect(result.incident.resolution).toBe("ok_confirmed");
      expect(result.incident.resolved_by).toBe("device");
      expect(result.incident.closed_at).toEqual(now);
      expect(kinds(result.incident)).toContain("resolved");
      expect(result.effects).toEqual([]);
    }
  });

  it("help while the family is already being alerted changes nothing", () => {
    expect(applyDeviceEvent(incident("escalating"), answer("help"), ctx).kind).toBe("none");
  });

  it("help starts the escalation", () => {
    const result = applyDeviceEvent(incident("alarm"), answer("help"), ctx);
    expect(result.kind).toBe("update");
    if (result.kind !== "update") return;
    expect(result.incident.status).toBe("escalating");
    expect(result.effects).toEqual([{ type: "start_escalation" }]);
  });
});

describe("events that do not fit", () => {
  it("a late event on a final incident only adds a note", () => {
    for (const status of ["resolved", "dismissed", "cancelled"] as const) {
      const result = applyDeviceEvent(incident(status), confirmed, ctx);
      expect(result.kind).toBe("update");
      if (result.kind !== "update") continue;
      expect(result.incident.status).toBe(status);
      expect(kinds(result.incident)).toEqual(["note"]);
      expect(result.effects).toEqual([]);
    }
  });

  it("an event with no incident does nothing", () => {
    expect(applyDeviceEvent(null, checked(true), ctx).kind).toBe("none");
    expect(applyDeviceEvent(null, confirmed, ctx).kind).toBe("none");
  });

  it("a heartbeat is not an incident event", () => {
    const beat: DeviceEvent = { type: "heartbeat", device_id: device, battery: 78 };
    expect(applyDeviceEvent(null, beat, ctx).kind).toBe("none");
    expect(applyDeviceEvent(incident("escalating"), beat, ctx).kind).toBe("none");
  });

  it("never changes the incident it was given", () => {
    const original = incident("detected");
    const snapshot = structuredClone(original);
    applyDeviceEvent(original, checked(true), ctx);
    expect(original).toEqual(snapshot);
  });
});

describe("caregiver actions", () => {
  const withEscalation = (status: IncidentStatus): Incident =>
    incident(status, {
      escalation: {
        started_at: now,
        next_due_at: new Date("2026-11-19T12:02:10.000Z"),
        samu_guidance_at: new Date("2026-11-19T12:06:10.000Z"),
        steps: [
          { order: 1, caregiver_id: "cg_maria", channel: "whatsapp_message", wait_s: 120, status: "sent" },
          { order: 2, caregiver_id: "cg_pedro", channel: "phone_call", wait_s: 120, status: "pending" },
        ],
      },
    });

  it("ack: escalating becomes acknowledged and the pending steps are skipped", () => {
    const result = applyCaregiverAction(withEscalation("escalating"), { type: "ack", caregiver_id: "cg_maria" }, { now });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.incident.status).toBe("acknowledged");
    expect(result.incident.escalation?.steps.map((s) => s.status)).toEqual(["sent", "skipped"]);
    expect(result.incident.escalation?.next_due_at).toBeUndefined();
    expect(result.incident.escalation?.samu_guidance_at).toBeUndefined();
    expect(kinds(result.incident)).toEqual(["acknowledged", "step_skipped"]);
    expect(result.incident.timeline[0]?.caregiver_id).toBe("cg_maria");
  });

  it("resolve: closes with the resolution, the caregiver and the note", () => {
    for (const status of ["escalating", "acknowledged"] as const) {
      const result = applyCaregiverAction(
        withEscalation(status),
        { type: "resolve", caregiver_id: "cg_maria", resolution: "ok_confirmed", note: "Ele escorregou, está bem" },
        { now },
      );
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(result.incident).toMatchObject({
        status: "resolved",
        resolution: "ok_confirmed",
        resolved_by: "cg_maria",
        note: "Ele escorregou, está bem",
        closed_at: now,
      });
      expect(result.incident.escalation?.steps.map((s) => s.status)).toEqual(["sent", "skipped"]);
    }
  });

  it("false_alarm: resolves with the false_alarm resolution", () => {
    const result = applyCaregiverAction(withEscalation("escalating"), { type: "false_alarm", caregiver_id: "cg_pedro" }, { now });
    expect(result.ok && result.incident.resolution).toBe("false_alarm");
  });

  it("refuses transitions that do not make sense", () => {
    const cases: [IncidentStatus, Parameters<typeof applyCaregiverAction>[1]][] = [
      ["alarm", { type: "ack", caregiver_id: "c" }],
      ["acknowledged", { type: "ack", caregiver_id: "c" }],
      ["dismissed", { type: "resolve", caregiver_id: "c", resolution: "false_alarm" }],
      ["detected", { type: "false_alarm", caregiver_id: "c" }],
      ["resolved", { type: "resolve", caregiver_id: "c", resolution: "help_arrived" }],
    ];
    for (const [status, action] of cases) {
      expect(applyCaregiverAction(incident(status), action, { now })).toEqual({ ok: false, error: "invalid_transition" });
    }
  });

  it("never changes the incident it was given", () => {
    const original = withEscalation("escalating");
    const snapshot = structuredClone(original);
    applyCaregiverAction(original, { type: "ack", caregiver_id: "c" }, { now });
    expect(original).toEqual(snapshot);
  });
});
