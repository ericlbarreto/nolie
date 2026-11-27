import { describe, expect, it } from "vitest";
import {
  deviceEventSchema,
  deviceMessageSchema,
  deviceStatusSchema,
  incidentUpdatedSchema,
  incidentViewSchema,
  liveMessageSchema,
} from "@nolie/shared";

describe("device events (additive fields)", () => {
  it("accepts boot_id, seq and incident_ref", () => {
    const parsed = deviceEventSchema.parse({
      type: "fall_checked",
      device_id: "wristband-001",
      id: "boot1-2",
      boot_id: "boot1",
      seq: 2,
      incident_ref: "boot1-1",
      mad_g: 0.009,
      gyro_median_dps: 3,
      calm: true,
    });
    expect(parsed.type).toBe("fall_checked");
  });

  it("accepts the triage answer of stage 2", () => {
    expect(
      deviceEventSchema.safeParse({ type: "triage_answer", device_id: "d", answer: "help" }).success,
    ).toBe(true);
    expect(
      deviceEventSchema.safeParse({ type: "triage_answer", device_id: "d", answer: "maybe" }).success,
    ).toBe(false);
  });

  it("still accepts events without the new optional fields", () => {
    expect(deviceEventSchema.safeParse({ type: "sos", device_id: "d" }).success).toBe(true);
  });
});

describe("live messages for the dashboard", () => {
  const view = {
    id: "inc_1",
    person_id: "person_seu_jose",
    device_id: "wristband-001",
    type: "fall",
    status: "escalating",
    opened_at: "2026-11-19T12:00:00.000Z",
    updated_at: "2026-11-19T12:00:05.000Z",
    sensor_trace: { impact_g: 8.9 },
    repeats: [],
    timeline: [{ at: "2026-11-19T12:00:00.000Z", kind: "detected", actor: "device" }],
  };

  it("validates an incident view", () => {
    expect(incidentViewSchema.safeParse(view).success).toBe(true);
    expect(incidentViewSchema.safeParse({ ...view, status: "weird" }).success).toBe(false);
  });

  it("validates incident_updated and device_status inside a live message", () => {
    const updated = { source: "system", received_at: "2026-11-19T12:00:05.000Z", event: { type: "incident_updated", incident: view } };
    expect(liveMessageSchema.safeParse(updated).success).toBe(true);
    expect(incidentUpdatedSchema.safeParse(updated.event).success).toBe(true);

    const status = { type: "device_status", device_id: "wristband-001", online: true, battery: 78 };
    expect(deviceStatusSchema.safeParse(status).success).toBe(true);
    expect(
      liveMessageSchema.safeParse({ source: "system", received_at: "2026-11-19T12:00:05.000Z", event: status }).success,
    ).toBe(true);
  });
});

describe("heartbeat without battery", () => {
  it("parses as a device message", () => {
    expect(deviceMessageSchema.safeParse({ type: "heartbeat", device_id: "wristband-001" }).success).toBe(true);
  });
});
