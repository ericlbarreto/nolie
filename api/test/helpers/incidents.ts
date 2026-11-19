import type { NewIncident } from "../../src/db/types.js";

/** A valid incident draft for tests. Override only what the test cares about. */
export function draftIncident(overrides: Partial<NewIncident> = {}): NewIncident {
  return {
    key: "wristband-001:boot1-1",
    person_id: "person_seu_jose",
    device_id: "wristband-001",
    type: "fall",
    status: "detected",
    opened_at: new Date("2026-11-19T12:00:00.000Z"),
    updated_at: new Date("2026-11-19T12:00:00.000Z"),
    sensor_trace: {},
    repeats: [],
    timeline: [],
    ...overrides,
  };
}
