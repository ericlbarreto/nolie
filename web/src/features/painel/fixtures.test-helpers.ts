import type { IncidentView, Overview } from "@nolie/shared";

/** Builders for the pure-mapper tests. */
export function makeIncident(over: Partial<IncidentView> = {}): IncidentView {
  return {
    id: "inc_1",
    person_id: "person_seu_jose",
    device_id: "dev_1",
    type: "fall",
    status: "escalating",
    opened_at: "2026-11-21T17:32:07.000Z", // 14h32 in São Paulo
    updated_at: "2026-11-21T17:35:40.000Z",
    sensor_trace: { impact_g: 8.9, free_fall_ms: 520 },
    repeats: [],
    timeline: [],
    ...over,
  };
}

export function makeOverview(over: Partial<Overview> = {}): Overview {
  return {
    person: { person_id: "person_seu_jose", display_name: "Seu José", age: 78, rooms: ["Sala"] },
    device: { device_id: "dev_1", online: true, battery: 78 },
    active_incident: null,
    members: [
      { caregiver_id: "cg_maria", name: "Maria", label: "filha", kind: "family", role: "owner", channels: ["whatsapp_message"], accepts_ai_calls: false },
      { caregiver_id: "cg_pedro", name: "Pedro", label: "filho", kind: "family", role: "caregiver", channels: ["phone_call"], accepts_ai_calls: true },
    ],
    policy: null,
    last_7_days: { falls: 0, sos: 0, false_alarms: 0, total: 0 },
    ...over,
  };
}
