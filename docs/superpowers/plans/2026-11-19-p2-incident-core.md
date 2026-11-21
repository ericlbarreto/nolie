# P2: Incident core (state machine, service, REST, fake wristband) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the wristband's fall events into incidents with a timeline, serve them to the dashboard over REST and WebSocket, and provide a fake wristband so others can build without hardware.

**Architecture:** A pure state machine (`applyDeviceEvent`, `applyCaregiverAction`) decides every transition. `IncidentService` connects it to the `Repository` (dedupe by event id, optimistic retry), runs effects through a hook (used by P4), and publishes `incident_updated` / `device_status` on the bus. The wristband WebSocket acknowledges an event only after it was handled; REST exposes reads and the caregiver actions.

**Tech Stack:** TypeScript, Fastify 5, `@fastify/websocket`, Zod, Vitest, `ws` (fake wristband).

**Spec:** `docs/superpowers/specs/2026-11-19-fall-incident-system-design.md` (read it first; this plan implements part of it)

## Prerequisites

- P1 is complete: `Repository`, `InMemoryRepository`, `MongoRepository`, `seedDemoData` exist and `pnpm --filter @nolie/api test` passes.
- No hardware, accounts or network needed.

## Global Constraints

- Detector v2 is the source of truth: strong impact >= 7.5 g, or >= 5.0 g after >= 150 ms of free fall (< 0.6 g) within 600 ms; settle 1 s, check 2 s; calm = mean(|a| - 1 g) < 0.30 g and median gyro < 250 deg/s. The API only carries what the firmware measures; it never re-decides a fall.
- Incident states: `detected`, `alarm`, `escalating`, `acknowledged` (non-final) and `resolved`, `dismissed`, `cancelled` (final). The exact transition table is spec section 7.
- Event ids are `<boot_id>-<seq>`; later events of a fall carry `incident_ref` = the `fall_detected` event id; the incident `key` is `${device_id}:${event_id}`.
- The server clock stamps every time. `device_ms` is only used to measure distances between events.
- Duplicates (same `device_id` and `id`) are ignored. Heartbeats are not stored as events; they only update the device.
- A wristband event is acknowledged (`{"type":"ack","id":...}`) only AFTER the incident logic handled it, so the wristband's outbox resends until it is safely stored.
- A device is online if seen within 3 minutes. Invalid caregiver transitions answer HTTP 409 and change nothing.
- REST auth is a shared demo secret (`DEMO_TOKEN`, `Authorization: Bearer ...`); it is not real authentication and the `caregiver_id` in a body is trusted (spec section 10).
- Timeline texts shown to the family are pt-BR; code, comments and docs are English.
- Nothing here sends a message or places a call: the escalation itself is P4.

## Notes for the executor

- Every code block in this plan was run and passed before it was written here. If something fails, stop and investigate.
- Task 4 replaces `api/src/ws/device.ts` and `api/src/app.ts` wholesale; check `git diff` afterwards: the existing tests must pass unchanged.
- P4 later extends `app.ts` again and adjusts one expectation in `api/test/incident-flow.test.ts`.

---

### Task 1: Shared contracts for incidents and live messages

**Files:**
- Modify (replace): `shared/src/events.ts`, `shared/src/index.ts`
- Create: `shared/src/incident.ts`, `shared/src/live.ts`
- Test: `api/test/shared-contracts.test.ts`

**Interfaces:**
Produces (in `@nolie/shared`): `deviceEventSchema` (now with `boot_id`, `seq`, `incident_ref`, `triage_answer`), `deviceMessageSchema`, `audioStartSchema`, `audioEndSchema`, `phoneLocationSchema`, `locationReportSchema`, `clipReadySchema`, `incidentViewSchema` / `IncidentView`, `incidentStatusSchema`, `incidentUpdatedSchema`, `deviceStatusSchema`, `liveMessageSchema` / `LiveMessage` (source may be `"system"`).

- [ ] **Step 1: Create `api/test/shared-contracts.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import {
  deviceEventSchema,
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
```

- [ ] **Step 2: Run (it must FAIL)**

```bash
pnpm --filter @nolie/api exec vitest run test/shared-contracts.test.ts
```

Expected: FAIL: `incidentViewSchema`, `deviceStatusSchema` and the new event fields do not exist yet.

- [ ] **Step 3: Create `shared/src/events.ts`**

```ts
// DRAFT contracts: shapes agreed in docs/09-architecture-and-data.md and
// docs/24-api-contract-draft.md. Additive changes only, announced to the
// team (docs/13-working-rules.md).

import { z } from "zod";

/** Fields every message from a wristband carries. */
const deviceBase = z.object({
  /** Unique id so the server can ignore a duplicate after a reconnect. Format: `<boot_id>-<seq>`. */
  id: z.string().min(1).optional(),
  device_id: z.string().min(1),
  /** Random per boot; with `seq` it orders events that waited in the wristband's queue. */
  boot_id: z.string().min(1).optional(),
  seq: z.number().int().nonnegative().optional(),
  /** Wristband uptime in ms. The server stamps the real time itself. */
  device_ms: z.number().int().nonnegative().optional(),
});

/** The `id` of the `fall_detected` event of the same fall. Later events carry it. */
const incidentRef = z.string().min(1).optional();

/**
 * Events from the wristband. The fall fields mirror what the calibrated
 * detector (firmware fall_detector v2, docs/03-fall-detection.md) measures.
 */
export const deviceEventSchema = z.discriminatedUnion("type", [
  // An impact was detected (before the stillness check).
  deviceBase.extend({
    type: z.literal("fall_detected"),
    /** Peak total acceleration at the impact, in g. */
    impact_g: z.number(),
    /** "strong": at least 7.5 g on its own. "free_fall_impact": at least 5 g after free fall. */
    trigger: z.enum(["strong", "free_fall_impact"]).optional(),
    /** Time spent below 0.6 g in the 600 ms before the impact. */
    free_fall_ms: z.number().int().nonnegative().optional(),
    /** Which set of thresholds produced this (for example "v2"). */
    thresholds_version: z.string().optional(),
  }),
  // Result of the 2 s observation that starts 1 s after the impact.
  deviceBase.extend({
    type: z.literal("fall_checked"),
    incident_ref: incidentRef,
    /** Mean of |a| minus 1 g over the window (0 = perfectly still). */
    mad_g: z.number().nonnegative(),
    /** Median gyroscope rate over the window, in degrees per second. */
    gyro_median_dps: z.number().nonnegative(),
    /** True when the person is not vigorously active: the alarm starts. False: dismissed. */
    calm: z.boolean(),
  }),
  deviceBase.extend({ type: z.literal("fall_confirmed"), incident_ref: incidentRef, impact_g: z.number() }),
  deviceBase.extend({ type: z.literal("fall_cancelled"), incident_ref: incidentRef }),
  deviceBase.extend({ type: z.literal("sos") }),
  // Stage 2 (triage on the wristband): the person's answer to "Você está bem?".
  deviceBase.extend({
    type: z.literal("triage_answer"),
    incident_ref: incidentRef,
    answer: z.enum(["ok", "help"]),
  }),
  deviceBase.extend({
    type: z.literal("heartbeat"),
    battery: z.number().int().min(0).max(100),
    wifi_rssi: z.number().int().optional(),
  }),
]);
export type DeviceEvent = z.infer<typeof deviceEventSchema>;

/**
 * Audio clip protocol (docs/24-api-contract-draft.md): `audio_start`, then
 * binary frames of raw PCM (16-bit little-endian), then `audio_end`.
 * One clip at a time per connection.
 */
export const audioStartSchema = z.object({
  type: z.literal("audio_start"),
  device_id: z.string().min(1),
  /** Letters, digits, "_" and "-" only: the server uses it as a file name. */
  clip_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  /** Id of the fall event this clip belongs to, if any. */
  incident_ref: z.string().min(1).optional(),
  sample_rate: z.number().int().min(8000).max(48000),
  bits: z.literal(16),
  channels: z.literal(1),
  /** Audio included from before the trigger (0 when there is no pre-roll). */
  pre_ms: z.number().int().nonnegative().default(0),
  /** Audio recorded after the trigger. */
  post_ms: z.number().int().nonnegative(),
});
export type AudioStart = z.infer<typeof audioStartSchema>;

export const audioEndSchema = z.object({
  type: z.literal("audio_end"),
  clip_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  /** Total bytes of PCM sent, so the server can check nothing was lost. */
  bytes: z.number().int().nonnegative(),
});
export type AudioEnd = z.infer<typeof audioEndSchema>;

/** Anything a wristband may send as a text message. */
export const deviceMessageSchema = z.union([deviceEventSchema, audioStartSchema, audioEndSchema]);

/** Location sent by the phone (the wristband has no GPS). */
export const phoneLocationSchema = z.object({
  type: z.literal("location"),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy_m: z.number().nonnegative().optional(),
  /** ISO 8601 time the phone took the reading. */
  captured_at: z.string().datetime(),
});
export type PhoneLocation = z.infer<typeof phoneLocationSchema>;

/**
 * Location posted over plain HTTP, for example by an iPhone Shortcut.
 * Numbers are coerced because a Shortcut may send them as text.
 */
export const locationReportSchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  accuracy_m: z.coerce.number().nonnegative().optional(),
  /** ISO 8601. If missing, the server uses its own clock. */
  captured_at: z.string().datetime().optional(),
});
export type LocationReport = z.infer<typeof locationReportSchema>;

/** Pushed to dashboards when a full audio clip has arrived. */
export const clipReadySchema = z.object({
  type: z.literal("clip_ready"),
  clip_id: z.string(),
  device_id: z.string(),
  incident_ref: z.string().optional(),
  seconds: z.number().nonnegative(),
  bytes: z.number().int().nonnegative(),
});
export type ClipReady = z.infer<typeof clipReadySchema>;
```

- [ ] **Step 4: Create `shared/src/incident.ts`**

```ts
// What the dashboard receives and reads: an incident as JSON (all times are ISO 8601 strings).
// Built by the API from the stored incident (api/src/alerts/incident/view.ts).

import { z } from "zod";

const iso = z.string().datetime();

export const incidentStatusSchema = z.enum([
  "detected",
  "alarm",
  "escalating",
  "acknowledged",
  "resolved",
  "dismissed",
  "cancelled",
]);
export type IncidentStatusView = z.infer<typeof incidentStatusSchema>;

export const timelineEntryViewSchema = z.object({
  at: iso,
  kind: z.string(),
  actor: z.enum(["device", "system", "caregiver"]),
  caregiver_id: z.string().optional(),
  text: z.string().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});

export const escalationStepViewSchema = z.object({
  order: z.number().int(),
  caregiver_id: z.string(),
  channel: z.enum(["whatsapp_message", "whatsapp_call", "phone_call"]),
  wait_s: z.number(),
  status: z.enum(["pending", "sending", "sent", "delivered", "read", "answered", "failed", "skipped"]),
  sent_at: iso.optional(),
  detail: z.string().optional(),
});

export const incidentViewSchema = z.object({
  id: z.string(),
  person_id: z.string(),
  device_id: z.string(),
  type: z.enum(["fall", "sos"]),
  status: incidentStatusSchema,
  opened_at: iso,
  updated_at: iso,
  closed_at: iso.optional(),
  resolution: z.enum(["false_alarm", "ok_confirmed", "help_arrived", "emergency_called"]).optional(),
  resolved_by: z.string().optional(),
  note: z.string().optional(),
  sensor_trace: z.object({
    thresholds_version: z.string().optional(),
    trigger: z.enum(["strong", "free_fall_impact"]).optional(),
    impact_g: z.number().optional(),
    free_fall_ms: z.number().optional(),
    detected_device_ms: z.number().optional(),
    checked: z
      .object({
        mad_g: z.number(),
        gyro_median_dps: z.number(),
        calm: z.boolean(),
        checked_device_ms: z.number().optional(),
      })
      .optional(),
  }),
  clip: z.object({ clip_id: z.string(), seconds: z.number(), url: z.string(), received_at: iso }).optional(),
  location: z
    .object({
      source: z.enum(["phone", "registered"]),
      room: z.string().optional(),
      lat: z.number().optional(),
      lng: z.number().optional(),
      accuracy_m: z.number().optional(),
      captured_at: iso,
      age_s_at_open: z.number(),
    })
    .optional(),
  repeats: z.array(z.object({ at: iso, impact_g: z.number().optional() })),
  timeline: z.array(timelineEntryViewSchema),
  escalation: z
    .object({
      started_at: iso,
      next_due_at: iso.optional(),
      samu_guidance_at: iso.optional(),
      steps: z.array(escalationStepViewSchema),
    })
    .optional(),
});
export type IncidentView = z.infer<typeof incidentViewSchema>;

/** Pushed to dashboards whenever an incident changes. */
export const incidentUpdatedSchema = z.object({
  type: z.literal("incident_updated"),
  incident: incidentViewSchema,
});
export type IncidentUpdated = z.infer<typeof incidentUpdatedSchema>;

/** Pushed to dashboards when a wristband reports in. */
export const deviceStatusSchema = z.object({
  type: z.literal("device_status"),
  device_id: z.string(),
  online: z.boolean(),
  battery: z.number().int().min(0).max(100).optional(),
  wifi_rssi: z.number().int().optional(),
  last_seen_at: iso.optional(),
});
export type DeviceStatus = z.infer<typeof deviceStatusSchema>;
```

- [ ] **Step 5: Create `shared/src/live.ts`**

```ts
import { z } from "zod";
import { clipReadySchema, deviceEventSchema, phoneLocationSchema } from "./events.js";
import { deviceStatusSchema, incidentUpdatedSchema } from "./incident.js";

/** What the server pushes to dashboards on `/ws/dashboard`. */
export const liveMessageSchema = z.object({
  source: z.enum(["device", "phone", "system"]),
  /** Server clock, ISO 8601. */
  received_at: z.string().datetime(),
  event: z.union([
    deviceEventSchema,
    phoneLocationSchema,
    clipReadySchema,
    incidentUpdatedSchema,
    deviceStatusSchema,
  ]),
});
export type LiveMessage = z.infer<typeof liveMessageSchema>;
```

- [ ] **Step 6: Create `shared/src/index.ts`**

```ts
export * from "./events.js";
export * from "./incident.js";
export * from "./live.js";
```

- [ ] **Step 7: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/shared-contracts.test.ts
```

Expected: **5 tests pass**.

- [ ] **Step 8: Run**

```bash
pnpm -r typecheck
pnpm --filter @nolie/api test
```

Expected: no type errors, and the whole existing suite still passes (**49 tests**).

- [ ] **Step 9: Commit**

```bash
git add shared/src api/test/shared-contracts.test.ts
git commit -m "feat(shared): incident view, live messages and the new wristband event fields"
```


### Task 2: The incident state machine

**Files:**
- Create: `api/src/alerts/incident/state-machine.ts`
- Test: `api/test/alerts/state-machine.test.ts`

**Interfaces:**
Consumes: `DeviceEvent` (shared), `Incident`, `NewIncident`, `isFinal`, `Resolution` (P1), `draftIncident` (P1 test helper).
Produces (pure functions, no I/O):
- `applyDeviceEvent(current: Incident | null, event: DeviceEvent, ctx: { now: Date; person_id: string }): Transition`
- `Transition = { kind: "create"; draft: NewIncident; effects: Effect[] } | { kind: "update"; incident: Incident; effects: Effect[] } | { kind: "none"; reason: string }`
- `Effect = { type: "start_escalation" }`
- `applyCaregiverAction(current: Incident, action: CaregiverAction, ctx: { now: Date }): ActionResult` with `CaregiverAction = { type: "ack" | "resolve" | "false_alarm"; caregiver_id: string; ... }` and `ActionResult = { ok: true; incident: Incident } | { ok: false; error: "invalid_transition" }`.

- [ ] **Step 1: Create `api/test/alerts/state-machine.test.ts`**

```ts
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
```

- [ ] **Step 2: Run (it must FAIL)**

```bash
pnpm --filter @nolie/api exec vitest run test/alerts/state-machine.test.ts
```

Expected: FAIL: cannot resolve `../../src/alerts/incident/state-machine.js`.

- [ ] **Step 3: Create `api/src/alerts/incident/state-machine.ts`**

```ts
import type { DeviceEvent } from "@nolie/shared";
import {
  isFinal,
  type Incident,
  type NewIncident,
  type Resolution,
  type TimelineEntry,
  type TimelineKind,
} from "../../db/types.js";

/**
 * The incident state machine (spec section 7). Pure: it never touches the database,
 * the clock or the network. The service (service.ts) stores what these functions return.
 */

export interface EventContext {
  now: Date;
  person_id: string;
}

/** Things the service must do after storing the new state. */
export type Effect = { type: "start_escalation" };

export type Transition =
  /** A new incident must be stored. */
  | { kind: "create"; draft: NewIncident; effects: Effect[] }
  /** The given incident (a modified copy) must be stored. */
  | { kind: "update"; incident: Incident; effects: Effect[] }
  /** Nothing to store. */
  | { kind: "none"; reason: string };

export type CaregiverAction =
  | { type: "ack"; caregiver_id: string }
  | { type: "resolve"; caregiver_id: string; resolution: Resolution; note?: string }
  | { type: "false_alarm"; caregiver_id: string; note?: string };

export type ActionResult =
  | { ok: true; incident: Incident }
  | { ok: false; error: "invalid_transition" };

const TEXT: Record<string, string> = {
  detected: "Possível queda percebida pela pulseira",
  checked_calm: "Ficou imóvel depois do impacto",
  checked_active: "Voltou a se mexer: descartado",
  alarm_started: "Alarme tocando na pulseira",
  cancelled: "Disse que está bem",
  confirmed: "Ninguém cancelou: avisando a família",
  sos: "Pedido de ajuda (SOS) na pulseira",
  repeat: "Nova queda percebida enquanto o alerta estava aberto",
  acknowledged: "Um cuidador viu o alerta",
  resolved: "Alerta resolvido",
  false_alarm: "Marcado como falso alarme",
  step_skipped: "Passos restantes cancelados",
};

function entry(
  now: Date,
  kind: TimelineKind,
  actor: TimelineEntry["actor"],
  text: string | undefined,
  data?: Record<string, unknown>,
  caregiver_id?: string,
): TimelineEntry {
  const result: TimelineEntry = { at: now, kind, actor };
  if (text !== undefined) result.text = text;
  if (data !== undefined) result.data = data;
  if (caregiver_id !== undefined) result.caregiver_id = caregiver_id;
  return result;
}

/** A modified copy of the incident with the entries appended and `updated_at` set. */
function touch(incident: Incident, now: Date, entries: TimelineEntry[]): Incident {
  const next = structuredClone(incident);
  next.updated_at = now;
  next.timeline.push(...entries);
  return next;
}

function close(next: Incident, now: Date): void {
  next.closed_at = now;
}

function startEscalation(
  next: Incident,
  now: Date,
  entries: TimelineEntry[],
  effects: Effect[],
): Transition {
  next.status = "escalating";
  next.updated_at = now;
  next.timeline.push(...entries);
  effects.push({ type: "start_escalation" });
  return { kind: "update", incident: next, effects };
}

function keyFor(event: DeviceEvent, ctx: EventContext): string {
  return `${event.device_id}:${event.id ?? `t${ctx.now.getTime()}`}`;
}

/**
 * Applies one wristband event.
 *
 * `current` is the incident the event belongs to. For `fall_detected` and `sos` the service passes the
 * person's latest NON-FINAL incident (or null). For other events it passes the incident named by
 * `incident_ref` (any status) or, failing that, the device's latest non-final one (or null).
 */
export function applyDeviceEvent(
  current: Incident | null,
  event: DeviceEvent,
  ctx: EventContext,
): Transition {
  const { now } = ctx;

  if (event.type === "heartbeat") {
    return { kind: "none", reason: "a heartbeat is not an incident event" };
  }

  if (event.type === "fall_detected") {
    if (current && !isFinal(current.status)) {
      const next = touch(current, now, [
        entry(now, "repeat", "device", TEXT.repeat, { impact_g: event.impact_g }),
      ]);
      next.repeats.push({ at: now, impact_g: event.impact_g });
      return { kind: "update", incident: next, effects: [] };
    }
    const draft: NewIncident = {
      key: keyFor(event, ctx),
      person_id: ctx.person_id,
      device_id: event.device_id,
      type: "fall",
      status: "detected",
      opened_at: now,
      updated_at: now,
      sensor_trace: {
        thresholds_version: event.thresholds_version,
        trigger: event.trigger,
        impact_g: event.impact_g,
        free_fall_ms: event.free_fall_ms,
        detected_device_ms: event.device_ms,
      },
      repeats: [],
      timeline: [
        entry(now, "detected", "device", TEXT.detected, {
          impact_g: event.impact_g,
          trigger: event.trigger,
          free_fall_ms: event.free_fall_ms,
        }),
      ],
    };
    return { kind: "create", draft, effects: [] };
  }

  if (event.type === "sos") {
    if (!current || isFinal(current.status)) {
      const draft: NewIncident = {
        key: keyFor(event, ctx),
        person_id: ctx.person_id,
        device_id: event.device_id,
        type: "sos",
        status: "escalating",
        opened_at: now,
        updated_at: now,
        sensor_trace: {},
        repeats: [],
        timeline: [entry(now, "sos", "device", TEXT.sos)],
      };
      return { kind: "create", draft, effects: [{ type: "start_escalation" }] };
    }
    const next = structuredClone(current);
    const sosEntry = entry(now, "sos", "device", TEXT.sos);
    if (next.status === "detected" || next.status === "alarm") {
      return startEscalation(next, now, [sosEntry], []);
    }
    next.updated_at = now;
    next.timeline.push(sosEntry);
    return { kind: "update", incident: next, effects: [] };
  }

  // The remaining events belong to an incident that already exists.
  if (!current) return { kind: "none", reason: `no incident for ${event.type}` };

  if (isFinal(current.status)) {
    const next = touch(current, now, [
      entry(now, "note", "system", `Evento tardio ignorado: ${event.type}`, { event_type: event.type }),
    ]);
    return { kind: "update", incident: next, effects: [] };
  }

  const waiting = current.status === "detected" || current.status === "alarm";

  switch (event.type) {
    case "fall_checked": {
      if (current.status !== "detected") return { kind: "none", reason: "not waiting for a check" };
      const next = structuredClone(current);
      next.updated_at = now;
      next.sensor_trace.checked = {
        mad_g: event.mad_g,
        gyro_median_dps: event.gyro_median_dps,
        calm: event.calm,
        checked_device_ms: event.device_ms,
      };
      const data = { mad_g: event.mad_g, gyro_median_dps: event.gyro_median_dps, calm: event.calm };
      if (event.calm) {
        next.status = "alarm";
        next.timeline.push(
          entry(now, "checked", "device", TEXT.checked_calm, data),
          entry(now, "alarm_started", "device", TEXT.alarm_started),
        );
      } else {
        next.status = "dismissed";
        close(next, now);
        next.timeline.push(entry(now, "checked", "device", TEXT.checked_active, data));
      }
      return { kind: "update", incident: next, effects: [] };
    }

    case "fall_cancelled": {
      if (!waiting) return { kind: "none", reason: "nothing to cancel" };
      const next = structuredClone(current);
      next.status = "cancelled";
      next.updated_at = now;
      close(next, now);
      next.timeline.push(entry(now, "cancelled", "device", TEXT.cancelled));
      return { kind: "update", incident: next, effects: [] };
    }

    case "fall_confirmed": {
      if (!waiting) return { kind: "none", reason: "already escalating" };
      return startEscalation(structuredClone(current), now, [entry(now, "confirmed", "device", TEXT.confirmed)], []);
    }

    case "triage_answer": {
      if (!waiting) return { kind: "none", reason: "no longer waiting for the answer" };
      const next = structuredClone(current);
      if (event.answer === "ok") {
        next.status = "cancelled";
        next.updated_at = now;
        close(next, now);
        next.timeline.push(entry(now, "cancelled", "device", TEXT.cancelled, { via: "triage" }));
        return { kind: "update", incident: next, effects: [] };
      }
      return startEscalation(next, now, [entry(now, "confirmed", "device", TEXT.confirmed, { via: "triage" })], []);
    }
  }
}

/** Stops the escalation: every pending step is skipped and no more timers are set. */
function skipPendingSteps(next: Incident, now: Date): TimelineEntry[] {
  if (!next.escalation) return [];
  const skipped: number[] = [];
  for (const step of next.escalation.steps) {
    if (step.status === "pending") {
      step.status = "skipped";
      step.detail = "Interrompido: um cuidador agiu";
      skipped.push(step.order);
    }
  }
  next.escalation.next_due_at = undefined;
  next.escalation.samu_guidance_at = undefined;
  return skipped.length > 0
    ? [entry(now, "step_skipped", "system", TEXT.step_skipped, { orders: skipped })]
    : [];
}

/** Applies what a caregiver did (ack, resolve, false alarm). */
export function applyCaregiverAction(
  current: Incident,
  action: CaregiverAction,
  ctx: { now: Date },
): ActionResult {
  const { now } = ctx;
  const next = structuredClone(current);

  if (action.type === "ack") {
    if (current.status !== "escalating") return { ok: false, error: "invalid_transition" };
    next.status = "acknowledged";
    next.updated_at = now;
    next.timeline.push(entry(now, "acknowledged", "caregiver", TEXT.acknowledged, undefined, action.caregiver_id));
    next.timeline.push(...skipPendingSteps(next, now));
    return { ok: true, incident: next };
  }

  if (current.status !== "escalating" && current.status !== "acknowledged") {
    return { ok: false, error: "invalid_transition" };
  }
  const resolution: Resolution = action.type === "false_alarm" ? "false_alarm" : action.resolution;
  next.status = "resolved";
  next.updated_at = now;
  close(next, now);
  next.resolution = resolution;
  next.resolved_by = action.caregiver_id;
  if (action.note !== undefined) next.note = action.note;
  const text = resolution === "false_alarm" ? TEXT.false_alarm : TEXT.resolved;
  next.timeline.push(entry(now, "resolved", "caregiver", text, { resolution }, action.caregiver_id));
  next.timeline.push(...skipPendingSteps(next, now));
  return { ok: true, incident: next };
}
```

- [ ] **Step 4: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/alerts/state-machine.test.ts
```

Expected: **25 tests pass**.

- [ ] **Step 5: Run**

```bash
pnpm -r typecheck
```

Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add api/src/alerts/incident/state-machine.ts api/test/alerts/state-machine.test.ts
git commit -m "feat(api): incident state machine"
```


### Task 3: The incident service (storage, dedupe, live updates)

**Files:**
- Create: `api/src/db/update.ts`, `api/src/alerts/incident/view.ts`, `api/src/alerts/incident/service.ts`
- Test: `api/test/alerts/service.test.ts`

**Interfaces:**
Consumes: `applyDeviceEvent`, `applyCaregiverAction`, `Effect` (Task 2); `Repository`, `DuplicateKeyError` (P1); `EventBus` (existing, `api/src/services/bus.ts`).
Produces:
- `updateIncidentWithRetry(repo, id, mutate): Promise<Incident | undefined>` (read, change, store; retries when the stored version moved).
- `toIncidentView(incident, clipUrl): IncidentView`.
- `class IncidentService` with `handleDeviceEvent(event)`, `attachClip({ clip_id, device_id, incident_ref?, seconds })`, `caregiverAction(incidentId, action): Promise<ActionOutcome>`, `toView(incident)`, `publishIncident(incident, now)`; constructor deps `{ repo, bus, clock?, onEffect?, clipUrl?, logger? }`; plus `isOnline(device, now)` and `ONLINE_WINDOW_MS`.
- `ActionOutcome = { ok: true; incident } | { ok: false; error: "not_found" | "invalid_transition" }`.
- `onEffect(effect, incident): Promise<Incident>` is the hook P4 uses to start the escalation (default: nothing happens).

- [ ] **Step 1: Create `api/test/alerts/service.test.ts`**

```ts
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
```

- [ ] **Step 2: Run (it must FAIL)**

```bash
pnpm --filter @nolie/api exec vitest run test/alerts/service.test.ts
```

Expected: FAIL: cannot resolve `../../src/alerts/incident/service.js`.

- [ ] **Step 3: Create `api/src/db/update.ts`**

```ts
import type { Repository } from "./repository.js";
import type { Incident } from "./types.js";

const MAX_ATTEMPTS = 5;

/**
 * Read, change, store. If someone else stored a change first (the repository refuses a stale
 * version), read again and retry. `mutate` returns the changed copy, or undefined to store nothing.
 * Returns the stored incident, or undefined if it does not exist or nothing was stored.
 */
export async function updateIncidentWithRetry(
  repo: Repository,
  id: string,
  mutate: (current: Incident) => Incident | undefined,
): Promise<Incident | undefined> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const current = await repo.getIncident(id);
    if (!current) return undefined;
    const next = mutate(current);
    if (!next) return undefined;
    const stored = await repo.replaceIncident(next);
    if (stored) return stored;
  }
  throw new Error("could not store the incident: too many concurrent changes");
}
```

- [ ] **Step 4: Create `api/src/alerts/incident/view.ts`**

```ts
import type { IncidentView } from "@nolie/shared";
import type { Incident } from "../../db/types.js";

const iso = (date: Date): string => date.toISOString();
const isoOrUndefined = (date: Date | undefined): string | undefined => (date ? date.toISOString() : undefined);

/** The incident as the dashboard receives it: ISO times, no internal fields (`key`, `version`), the clip as a URL. */
export function toIncidentView(incident: Incident, clipUrl: (clipId: string) => string): IncidentView {
  return {
    id: incident.id,
    person_id: incident.person_id,
    device_id: incident.device_id,
    type: incident.type,
    status: incident.status,
    opened_at: iso(incident.opened_at),
    updated_at: iso(incident.updated_at),
    closed_at: isoOrUndefined(incident.closed_at),
    resolution: incident.resolution,
    resolved_by: incident.resolved_by,
    note: incident.note,
    sensor_trace: incident.sensor_trace,
    clip: incident.clip
      ? {
          clip_id: incident.clip.clip_id,
          seconds: incident.clip.seconds,
          url: clipUrl(incident.clip.clip_id),
          received_at: iso(incident.clip.received_at),
        }
      : undefined,
    location: incident.location
      ? { ...incident.location, captured_at: iso(incident.location.captured_at) }
      : undefined,
    repeats: incident.repeats.map((r) => ({ at: iso(r.at), impact_g: r.impact_g })),
    timeline: incident.timeline.map((t) => ({
      at: iso(t.at),
      kind: t.kind,
      actor: t.actor,
      caregiver_id: t.caregiver_id,
      text: t.text,
      data: t.data,
    })),
    escalation: incident.escalation
      ? {
          started_at: iso(incident.escalation.started_at),
          next_due_at: isoOrUndefined(incident.escalation.next_due_at),
          samu_guidance_at: isoOrUndefined(incident.escalation.samu_guidance_at),
          steps: incident.escalation.steps.map((s) => ({
            order: s.order,
            caregiver_id: s.caregiver_id,
            channel: s.channel,
            wait_s: s.wait_s,
            status: s.status,
            sent_at: isoOrUndefined(s.sent_at),
            detail: s.detail,
          })),
        }
      : undefined,
  };
}
```

- [ ] **Step 5: Create `api/src/alerts/incident/service.ts`**

```ts
import type { DeviceEvent, IncidentView } from "@nolie/shared";
import { DuplicateKeyError, type Repository } from "../../db/repository.js";
import { updateIncidentWithRetry } from "../../db/update.js";
import type { Device, Incident } from "../../db/types.js";
import type { EventBus } from "../../services/bus.js";
import {
  applyCaregiverAction,
  applyDeviceEvent,
  type ActionResult,
  type CaregiverAction,
  type Effect,
} from "./state-machine.js";
import { toIncidentView } from "./view.js";

/** A wristband counts as online if it reported within the last 3 minutes (three heartbeats). */
export const ONLINE_WINDOW_MS = 3 * 60 * 1000;

export function isOnline(device: Pick<Device, "last_seen_at">, now: Date): boolean {
  return device.last_seen_at !== undefined && now.getTime() - device.last_seen_at.getTime() <= ONLINE_WINDOW_MS;
}

export interface IncidentServiceDeps {
  repo: Repository;
  bus: EventBus;
  /** Injectable for tests. Default: the real clock. */
  clock?: () => Date;
  /**
   * Runs the effects the state machine asks for (for example starting the escalation).
   * Must return the latest stored incident. Default: nothing happens.
   */
  onEffect?: (effect: Effect, incident: Incident) => Promise<Incident>;
  clipUrl?: (clipId: string) => string;
  logger?: { warn: (message: string) => void };
}

export interface ClipRef {
  clip_id: string;
  device_id: string;
  incident_ref?: string;
  seconds: number;
}

export type ActionOutcome =
  | { ok: true; incident: Incident }
  | { ok: false; error: "not_found" | "invalid_transition" };

/**
 * Connects the state machine to storage and to the dashboard:
 * dedupes events, finds the incident an event belongs to, stores the result with
 * optimistic concurrency, runs effects and publishes `incident_updated`.
 */
export class IncidentService {
  constructor(private readonly deps: IncidentServiceDeps) {}

  private now(): Date {
    return (this.deps.clock ?? (() => new Date()))();
  }

  toView(incident: Incident): IncidentView {
    return toIncidentView(incident, this.deps.clipUrl ?? ((id) => `/api/clips/${id}/audio.wav`));
  }

  async handleDeviceEvent(event: DeviceEvent): Promise<void> {
    const { repo } = this.deps;
    const device = await repo.getDevice(event.device_id);
    if (!device) {
      this.deps.logger?.warn(`event from unknown device ${event.device_id} ignored`);
      return;
    }
    const now = this.now();

    if (event.type === "heartbeat") {
      const updated = await repo.updateDeviceStatus(device.device_id, {
        last_seen_at: now,
        battery: event.battery,
        wifi_rssi: event.wifi_rssi,
        boot_id: event.boot_id,
      });
      if (updated) this.publishDeviceStatus(updated, now);
      return;
    }

    await repo.updateDeviceStatus(device.device_id, { last_seen_at: now, boot_id: event.boot_id });

    if (event.id) {
      const isNew = await repo.recordDeviceEvent({
        device_id: device.device_id,
        event_id: event.id,
        type: event.type,
        received_at: now,
        payload: event,
      });
      if (!isNew) return; // a resend of something already handled
    }

    const ctx = { now, person_id: device.person_id };
    let effects: Effect[] = [];
    const mutate = (current: Incident): Incident | undefined => {
      effects = [];
      const transition = applyDeviceEvent(current, event, ctx);
      if (transition.kind !== "update") return undefined;
      effects = transition.effects;
      return transition.incident;
    };

    let stored: Incident | undefined;
    if (event.type === "fall_detected" || event.type === "sos") {
      const open = (await repo.findNonFinalByPerson(device.person_id))[0];
      if (open) {
        stored = await updateIncidentWithRetry(this.deps.repo, open.id, mutate);
      } else {
        const transition = applyDeviceEvent(null, event, ctx);
        if (transition.kind !== "create") return;
        try {
          stored = await repo.createIncident(transition.draft);
        } catch (error) {
          if (error instanceof DuplicateKeyError) return;
          throw error;
        }
        effects = transition.effects;
      }
    } else {
      const target = await this.findTarget(event);
      if (!target) {
        this.deps.logger?.warn(`${event.type} from ${event.device_id} has no incident`);
        return;
      }
      stored = await updateIncidentWithRetry(this.deps.repo, target.id, mutate);
    }
    if (!stored) return;

    for (const effect of effects) {
      stored = (await this.deps.onEffect?.(effect, stored)) ?? stored;
    }
    this.publishIncident(stored, now);
  }

  async attachClip(clip: ClipRef): Promise<void> {
    const target = await this.findTarget({ device_id: clip.device_id, incident_ref: clip.incident_ref });
    if (!target) return;
    const now = this.now();
    const stored = await updateIncidentWithRetry(this.deps.repo, target.id, (current) => {
      const next = structuredClone(current);
      next.clip = { clip_id: clip.clip_id, seconds: clip.seconds, received_at: now };
      next.updated_at = now;
      next.timeline.push({
        at: now,
        kind: "clip_attached",
        actor: "system",
        text: `Áudio de ${Math.round(clip.seconds)} s gravado`,
        data: { clip_id: clip.clip_id },
      });
      return next;
    });
    if (stored) this.publishIncident(stored, now);
  }

  async caregiverAction(incidentId: string, action: CaregiverAction): Promise<ActionOutcome> {
    const now = this.now();
    let outcome: ActionResult | undefined;
    const stored = await updateIncidentWithRetry(this.deps.repo, incidentId, (current) => {
      outcome = applyCaregiverAction(current, action, { now });
      return outcome.ok ? outcome.incident : undefined;
    });
    if (!stored) {
      if (outcome && !outcome.ok) return outcome;
      return { ok: false, error: "not_found" };
    }
    this.publishIncident(stored, now);
    return { ok: true, incident: stored };
  }

  /** The incident named by `incident_ref` (any status), or else the device's latest non-final one. */
  private async findTarget(ref: { device_id: string; incident_ref?: string }): Promise<Incident | undefined> {
    const { repo } = this.deps;
    if (ref.incident_ref) {
      const byKey = await repo.getIncidentByKey(`${ref.device_id}:${ref.incident_ref}`);
      if (byKey) return byKey;
    }
    return repo.findLatestNonFinalByDevice(ref.device_id);
  }

  /** Tells every dashboard that the incident changed. */
  publishIncident(incident: Incident, now: Date): void {
    this.deps.bus.publish({
      source: "system",
      received_at: now.toISOString(),
      event: { type: "incident_updated", incident: this.toView(incident) },
    });
  }

  private publishDeviceStatus(device: Device, now: Date): void {
    this.deps.bus.publish({
      source: "system",
      received_at: now.toISOString(),
      event: {
        type: "device_status",
        device_id: device.device_id,
        online: isOnline(device, now),
        battery: device.battery,
        wifi_rssi: device.wifi_rssi,
        last_seen_at: device.last_seen_at?.toISOString(),
      },
    });
  }
}
```

- [ ] **Step 6: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/alerts/service.test.ts
```

Expected: **19 tests pass**.

- [ ] **Step 7: Run**

```bash
pnpm -r typecheck
```

Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add api/src/db/update.ts api/src/alerts/incident api/test/alerts/service.test.ts
git commit -m "feat(api): incident service with dedupe, optimistic retry and live updates"
```


### Task 4: Wire the service into the wristband WebSocket and add the REST routes

**Files:**
- Replace: `api/src/ws/device.ts`, `api/src/app.ts`
- Create: `api/src/routes/incidents.ts`
- Modify: `api/src/config.ts`, `api/src/server.ts`
- Test: `api/test/incident-routes.test.ts`

**Interfaces:**
Consumes: `IncidentService`, `isOnline` (Task 3); `registerIncidentRoutes` is created here.
Produces: `buildApp` options `{ repository, clock, demoToken, ... }` and decorators `app.repository`, `app.incidents`; routes `GET /api/persons/:personId/status`, `GET /api/persons/:personId/incidents?status=open|all&limit=`, `GET /api/incidents/:id`, `POST /api/incidents/:id/ack`, `POST /api/incidents/:id/resolve`, `POST /api/incidents/:id/false-alarm`; env var `DEMO_TOKEN`. The wristband WebSocket now acknowledges an event only after `incidents.handleDeviceEvent` finished.

- [ ] **Step 1: Create `api/test/incident-routes.test.ts`**

```ts
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { incidentViewSchema } from "@nolie/shared";
import { buildApp } from "../src/app.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";
import type { Incident } from "../src/db/types.js";
import { draftIncident } from "./helpers/incidents.js";

const now = new Date("2026-11-19T12:10:00.000Z");
let app: FastifyInstance;
let repo: InMemoryRepository;

async function make(options: { demoToken?: string } = {}): Promise<void> {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  app = await buildApp({ repository: repo, clock: () => now, ...options });
}

async function createIncident(over: Parameters<typeof draftIncident>[0] = {}): Promise<Incident> {
  return repo.createIncident(draftIncident({ key: `d:${Math.random()}`, ...over }));
}

afterEach(async () => {
  await app.close();
});

describe("GET /api/persons/:id/status", () => {
  beforeEach(() => make());

  it("shows the wristband offline until it reports", async () => {
    const response = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/status` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      person_id: DEMO_PERSON_ID,
      device: { device_id: DEMO_DEVICE_ID, online: false, battery: null, wifi_rssi: null, last_seen_at: null },
      active_incident_id: null,
    });
  });

  it("shows online, battery and the active incident", async () => {
    await repo.updateDeviceStatus(DEMO_DEVICE_ID, { last_seen_at: new Date(now.getTime() - 60_000), battery: 78 });
    const active = await createIncident({ status: "escalating" });
    const response = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/status` });
    expect(response.json()).toMatchObject({
      device: { online: true, battery: 78 },
      active_incident_id: active.id,
    });
  });

  it("answers 404 for an unknown person", async () => {
    const response = await app.inject({ method: "GET", url: "/api/persons/nobody/status" });
    expect(response.statusCode).toBe(404);
  });
});

describe("incident reads", () => {
  beforeEach(() => make());

  it("lists incidents newest first, as valid views", async () => {
    await createIncident({ opened_at: new Date("2026-11-19T10:00:00Z"), status: "resolved" });
    const open = await createIncident({ opened_at: new Date("2026-11-19T11:00:00Z"), status: "escalating" });
    const all = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/incidents` });
    expect(all.statusCode).toBe(200);
    const body = all.json();
    expect(body.incidents).toHaveLength(2);
    expect(body.incidents[0].id).toBe(open.id);
    for (const view of body.incidents) expect(incidentViewSchema.safeParse(view).success).toBe(true);

    const onlyOpen = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/incidents?status=open` });
    expect(onlyOpen.json().incidents).toHaveLength(1);
    const limited = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/incidents?limit=1` });
    expect(limited.json().incidents).toHaveLength(1);
  });

  it("rejects a bad query", async () => {
    const response = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/incidents?limit=0` });
    expect(response.statusCode).toBe(400);
  });

  it("returns one incident with the clip as a URL, and 404 for an unknown id", async () => {
    const incident = await createIncident({
      clip: { clip_id: "clp_1", seconds: 30, received_at: now },
      timeline: [{ at: now, kind: "detected", actor: "device" }],
    });
    const response = await app.inject({ method: "GET", url: `/api/incidents/${incident.id}` });
    expect(response.statusCode).toBe(200);
    const view = response.json();
    expect(incidentViewSchema.safeParse(view).success).toBe(true);
    expect(view.clip).toMatchObject({ clip_id: "clp_1", url: "/api/clips/clp_1/audio.wav" });
    expect(view).not.toHaveProperty("key");
    expect(view).not.toHaveProperty("version");
    expect((await app.inject({ method: "GET", url: "/api/incidents/nope" })).statusCode).toBe(404);
  });
});

describe("caregiver actions over REST", () => {
  beforeEach(() => make());

  const post = (url: string, payload: unknown) => app.inject({ method: "POST", url, payload: payload as object });

  it("ack then resolve", async () => {
    const incident = await createIncident({ status: "escalating" });
    const ack = await post(`/api/incidents/${incident.id}/ack`, { caregiver_id: "cg_maria" });
    expect(ack.statusCode).toBe(200);
    expect(ack.json().status).toBe("acknowledged");
    const resolve = await post(`/api/incidents/${incident.id}/resolve`, {
      caregiver_id: "cg_maria",
      resolution: "ok_confirmed",
      note: "Ele escorregou, está bem",
    });
    expect(resolve.statusCode).toBe(200);
    expect(resolve.json()).toMatchObject({ status: "resolved", resolution: "ok_confirmed", resolved_by: "cg_maria" });
  });

  it("false-alarm resolves with false_alarm", async () => {
    const incident = await createIncident({ status: "escalating" });
    const response = await post(`/api/incidents/${incident.id}/false-alarm`, { caregiver_id: "cg_pedro" });
    expect(response.json()).toMatchObject({ status: "resolved", resolution: "false_alarm" });
  });

  it("answers 409 for a transition that does not make sense", async () => {
    const incident = await createIncident({ status: "dismissed" });
    const response = await post(`/api/incidents/${incident.id}/resolve`, {
      caregiver_id: "cg_maria",
      resolution: "false_alarm",
    });
    expect(response.statusCode).toBe(409);
    expect((await repo.getIncident(incident.id))?.status).toBe("dismissed");
  });

  it("answers 404, and 400 for a bad body or an unknown caregiver", async () => {
    expect((await post("/api/incidents/nope/ack", { caregiver_id: "cg_maria" })).statusCode).toBe(404);
    const incident = await createIncident({ status: "escalating" });
    expect((await post(`/api/incidents/${incident.id}/ack`, {})).statusCode).toBe(400);
    expect((await post(`/api/incidents/${incident.id}/resolve`, { caregiver_id: "cg_maria", resolution: "weird" })).statusCode).toBe(400);
    expect((await post(`/api/incidents/${incident.id}/ack`, { caregiver_id: "ghost" })).statusCode).toBe(400);
    expect((await repo.getIncident(incident.id))?.status).toBe("escalating");
  });
});

describe("demo token", () => {
  beforeEach(() => make({ demoToken: "demo-secret-123" }));

  it("refuses requests without the right token", async () => {
    const url = `/api/persons/${DEMO_PERSON_ID}/incidents`;
    expect((await app.inject({ method: "GET", url })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url, headers: { authorization: "Bearer wrong-secret-000" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url, headers: { authorization: "Bearer demo-secret-123" } })).statusCode).toBe(200);
  });

  it("protects the actions too", async () => {
    const incident = await createIncident({ status: "escalating" });
    const response = await app.inject({ method: "POST", url: `/api/incidents/${incident.id}/ack`, payload: { caregiver_id: "cg_maria" } });
    expect(response.statusCode).toBe(401);
  });
});
```

- [ ] **Step 2: Run (it must FAIL)**

```bash
pnpm --filter @nolie/api exec vitest run test/incident-routes.test.ts
```

Expected: FAIL: the routes answer 404 and `buildApp` ignores the `clock` and `demoToken` options.

- [ ] **Step 3: Create `api/src/ws/device.ts`**

```ts
import type { FastifyInstance } from "fastify";
import type { RawData } from "ws";
import { deviceMessageSchema, type AudioStart } from "@nolie/shared";
import type { IncidentService } from "../alerts/incident/service.js";
import type { EventBus } from "../services/bus.js";
import { ClipStore, MAX_CLIP_BYTES, clipSeconds } from "../services/clips.js";

function toBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

interface ActiveClip {
  start: AudioStart;
  chunks: Buffer[];
  bytes: number;
}

/**
 * Wristband connection: JSON events and audio clips up, commands down (later).
 * Audio protocol: `audio_start`, binary PCM frames, `audio_end` (docs/24-api-contract-draft.md).
 *
 * Messages are handled one at a time, in arrival order. A wristband event is
 * acknowledged only AFTER the incident logic handled it, so the wristband's outbox keeps
 * resending until it is safely stored (at-least-once; duplicates are ignored by id).
 * No authentication yet (open question).
 */
export function registerDeviceWs(
  app: FastifyInstance,
  bus: EventBus,
  clips: ClipStore,
  incidents: IncidentService,
): void {
  app.get("/ws/device", { websocket: true }, (socket) => {
    let active: ActiveClip | undefined;
    let chain: Promise<void> = Promise.resolve();

    const send = (message: object) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
    };

    async function handle(data: RawData, isBinary: boolean): Promise<void> {
      if (isBinary) {
        if (!active) {
          send({ type: "error", message: "audio frame without audio_start" });
          return;
        }
        const chunk = toBuffer(data);
        if (active.bytes + chunk.length > MAX_CLIP_BYTES) {
          active = undefined;
          send({ type: "error", message: "clip too large" });
          return;
        }
        active.chunks.push(chunk);
        active.bytes += chunk.length;
        return;
      }

      let json: unknown;
      try {
        json = JSON.parse(data.toString());
      } catch {
        send({ type: "error", message: "invalid JSON" });
        return;
      }

      const parsed = deviceMessageSchema.safeParse(json);
      if (!parsed.success) {
        send({ type: "error", message: "invalid event" });
        return;
      }
      const message = parsed.data;

      if (message.type === "audio_start") {
        active = { start: message, chunks: [], bytes: 0 };
        return;
      }

      if (message.type === "audio_end") {
        if (!active || active.start.clip_id !== message.clip_id) {
          send({ type: "error", message: "audio_end without matching audio_start" });
          return;
        }
        const { start, chunks, bytes } = active;
        active = undefined;
        if (bytes !== message.bytes) {
          send({ type: "error", message: `clip incomplete: got ${bytes} of ${message.bytes} bytes` });
          return;
        }
        const clip = clips.save(start, Buffer.concat(chunks));
        bus.publish({
          source: "device",
          received_at: new Date().toISOString(),
          event: {
            type: "clip_ready",
            clip_id: clip.clip_id,
            device_id: clip.device_id,
            incident_ref: clip.incident_ref,
            seconds: clipSeconds(clip),
            bytes: clip.pcm.length,
          },
        });
        await incidents.attachClip({
          clip_id: clip.clip_id,
          device_id: clip.device_id,
          incident_ref: clip.incident_ref,
          seconds: clipSeconds(clip),
        });
        send({ type: "ack", id: clip.clip_id });
        return;
      }

      // A wristband event: show it live as it is, then let the incident logic handle it.
      bus.publish({ source: "device", received_at: new Date().toISOString(), event: message });
      await incidents.handleDeviceEvent(message);
      if (message.id) send({ type: "ack", id: message.id });
    }

    socket.on("close", () => {
      active = undefined; // an unfinished clip is discarded
    });

    socket.on("message", (data, isBinary) => {
      chain = chain
        .then(() => handle(data, isBinary))
        .catch((error) => app.log.error({ err: error }, "wristband message failed"));
    });
  });
}
```

- [ ] **Step 4: Create `api/src/app.ts`**

```ts
import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import { IncidentService } from "./alerts/incident/service.js";
import { InMemoryRepository } from "./db/memory.js";
import type { Repository } from "./db/repository.js";
import { EventBus } from "./services/bus.js";
import { LocationStore } from "./services/locations.js";
import { ClipStore } from "./services/clips.js";
import { registerLocationRoutes } from "./routes/location.js";
import { registerClipRoutes } from "./routes/clips.js";
import { registerIncidentRoutes } from "./routes/incidents.js";
import { registerDeviceWs } from "./ws/device.js";
import { registerDashboardWs } from "./ws/dashboard.js";
import { registerPhoneWs } from "./ws/phone.js";

declare module "fastify" {
  interface FastifyInstance {
    repository: Repository;
    incidents: IncidentService;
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
}

/** Builds the server without starting it (tests start it on a free port). */
export async function buildApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? false });
  const bus = new EventBus();
  const repository = options.repository ?? new InMemoryRepository();
  const clips = new ClipStore(options.clipsDir || undefined);
  const incidents = new IncidentService({
    repo: repository,
    bus,
    clock: options.clock,
    logger: { warn: (message) => app.log.warn(message) },
  });
  app.decorate("repository", repository);
  app.decorate("incidents", incidents);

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

  return app;
}
```

- [ ] **Step 5: Create `api/src/routes/incidents.ts`**

```ts
import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { isOnline, type IncidentService } from "../alerts/incident/service.js";
import type { CaregiverAction } from "../alerts/incident/state-machine.js";

const resolutionSchema = z.enum(["false_alarm", "ok_confirmed", "help_arrived", "emergency_called"]);
const ackBody = z.object({ caregiver_id: z.string().min(1) });
const resolveBody = z.object({
  caregiver_id: z.string().min(1),
  resolution: resolutionSchema,
  note: z.string().max(500).optional(),
});
const falseAlarmBody = z.object({ caregiver_id: z.string().min(1), note: z.string().max(500).optional() });
const listQuery = z.object({
  status: z.enum(["open", "all"]).default("all"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export interface IncidentRouteOptions {
  /** If set, requests must send `Authorization: Bearer <token>`. A demo secret, not real authentication. */
  demoToken?: string;
  clock?: () => Date;
}

/** REST for the dashboard: status, incident list and detail, and the caregiver actions. */
export function registerIncidentRoutes(
  app: FastifyInstance,
  service: IncidentService,
  options: IncidentRouteOptions = {},
): void {
  const { demoToken, clock = () => new Date() } = options;

  const authorized = (request: FastifyRequest): boolean => {
    if (!demoToken) return true;
    const given = Buffer.from(request.headers.authorization ?? "");
    const expected = Buffer.from(`Bearer ${demoToken}`);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };
  const deny = (reply: FastifyReply) => reply.code(401).send({ error: "unauthorized" });

  app.get<{ Params: { personId: string } }>("/api/persons/:personId/status", async (request, reply) => {
    if (!authorized(request)) return deny(reply);
    const { personId } = request.params;
    if (!(await app.repository.getPerson(personId))) return reply.code(404).send({ error: "unknown person" });

    const now = clock();
    const [device] = await app.repository.listDevicesByPerson(personId);
    const [active] = await app.repository.findNonFinalByPerson(personId);
    return {
      person_id: personId,
      device: device
        ? {
            device_id: device.device_id,
            online: isOnline(device, now),
            battery: device.battery ?? null,
            wifi_rssi: device.wifi_rssi ?? null,
            last_seen_at: device.last_seen_at?.toISOString() ?? null,
          }
        : null,
      active_incident_id: active?.id ?? null,
    };
  });

  app.get<{ Params: { personId: string } }>("/api/persons/:personId/incidents", async (request, reply) => {
    if (!authorized(request)) return deny(reply);
    const query = listQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: "invalid query" });
    const incidents = await app.repository.listIncidentsByPerson(request.params.personId, query.data);
    return { incidents: incidents.map((i) => service.toView(i)) };
  });

  app.get<{ Params: { id: string } }>("/api/incidents/:id", async (request, reply) => {
    if (!authorized(request)) return deny(reply);
    const incident = await app.repository.getIncident(request.params.id);
    if (!incident) return reply.code(404).send({ error: "unknown incident" });
    return service.toView(incident);
  });

  async function act(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply,
    parse: (body: unknown) => { ok: true; action: CaregiverAction } | { ok: false },
  ) {
    if (!authorized(request)) return deny(reply);
    const parsed = parse(request.body);
    if (!parsed.ok) return reply.code(400).send({ error: "invalid body" });
    if (!(await app.repository.getCaregiver(parsed.action.caregiver_id))) {
      return reply.code(400).send({ error: "unknown caregiver" });
    }
    const outcome = await service.caregiverAction(request.params.id, parsed.action);
    if (!outcome.ok) {
      return reply.code(outcome.error === "not_found" ? 404 : 409).send({ error: outcome.error });
    }
    return service.toView(outcome.incident);
  }

  app.post<{ Params: { id: string } }>("/api/incidents/:id/ack", (request, reply) =>
    act(request, reply, (body) => {
      const parsed = ackBody.safeParse(body);
      return parsed.success ? { ok: true, action: { type: "ack", caregiver_id: parsed.data.caregiver_id } } : { ok: false };
    }),
  );

  app.post<{ Params: { id: string } }>("/api/incidents/:id/resolve", (request, reply) =>
    act(request, reply, (body) => {
      const parsed = resolveBody.safeParse(body);
      return parsed.success
        ? {
            ok: true,
            action: {
              type: "resolve",
              caregiver_id: parsed.data.caregiver_id,
              resolution: parsed.data.resolution,
              note: parsed.data.note,
            },
          }
        : { ok: false };
    }),
  );

  app.post<{ Params: { id: string } }>("/api/incidents/:id/false-alarm", (request, reply) =>
    act(request, reply, (body) => {
      const parsed = falseAlarmBody.safeParse(body);
      return parsed.success
        ? { ok: true, action: { type: "false_alarm", caregiver_id: parsed.data.caregiver_id, note: parsed.data.note } }
        : { ok: false };
    }),
  );
}
```

- [ ] **Step 6: Edit `api/src/config.ts`**

Replace this exact text:

```ts
  /** MongoDB connection string. Empty = the in-memory repository (data is lost on restart). */
```

with:

```ts
  /** Shared secret for the incident routes (at least 8 characters). Empty = open, for local development only. */
  DEMO_TOKEN: z.string().min(8).optional(),
  /** MongoDB connection string. Empty = the in-memory repository (data is lost on restart). */
```

- [ ] **Step 7: Edit `api/src/server.ts`**

Replace this exact text:

```ts
  locationToken: config.LOCATION_TOKEN,
  clipsDir: config.CLIPS_DIR,
```

with:

```ts
  locationToken: config.LOCATION_TOKEN,
  demoToken: config.DEMO_TOKEN,
  clipsDir: config.CLIPS_DIR,
```

- [ ] **Step 8: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/incident-routes.test.ts
```

Expected: **12 tests pass**.

- [ ] **Step 9: Run**

```bash
pnpm -r typecheck
pnpm --filter @nolie/api test
```

Expected: no type errors, and the whole suite passes (**105 tests**), including the existing WebSocket, clip and location tests: they must not change.

- [ ] **Step 10: Commit**

```bash
git add api/src api/test/incident-routes.test.ts
git commit -m "feat(api): incident routes and wristband events handled by the incident service"
```


### Task 5: The fake wristband and the end-to-end flow

**Files:**
- Create: `api/tools/fake-wristband.ts`
- Modify: `api/tsconfig.json`, `api/package.json`
- Test: `api/test/incident-flow.test.ts`

**Interfaces:**
Consumes: the running server (Task 4).
Produces: `class FakeWristband` with `connect()`, `close()`, `send(fields, id?)`, `heartbeat(battery?)`, `sendClip({ seconds, incidentRef? })`, `fall("confirmed" | "cancelled" | "dismissed", { clipSeconds? })`, `sos()`; and the script `pnpm --filter @nolie/api fake <scenario>`. Robério and Mateus use it to build without hardware.

- [ ] **Step 1: Create `api/test/incident-flow.test.ts`**

```ts
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { FastifyInstance } from "fastify";
import { incidentViewSchema, liveMessageSchema, type IncidentView, type LiveMessage } from "@nolie/shared";
import { buildApp } from "../src/app.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";
import { FakeWristband } from "../tools/fake-wristband.js";

let app: FastifyInstance;
let base: string;
let dashboard: WebSocket;
let live: LiveMessage[];
let wristband: FakeWristband;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for the condition");
    await sleep(10);
  }
}

const updates = (): IncidentView[] =>
  live.flatMap((m) => (m.event.type === "incident_updated" ? [m.event.incident] : []));

async function incidents(): Promise<IncidentView[]> {
  const response = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/incidents` });
  return response.json().incidents;
}

beforeEach(async () => {
  const repo = new InMemoryRepository();
  await seedDemoData(repo);
  app = await buildApp({ repository: repo });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  base = `127.0.0.1:${address.port}`;

  live = [];
  dashboard = new WebSocket(`ws://${base}/ws/dashboard`);
  dashboard.on("message", (data) => live.push(liveMessageSchema.parse(JSON.parse(data.toString()))));
  await new Promise<void>((resolve, reject) => {
    dashboard.once("open", () => resolve());
    dashboard.once("error", reject);
  });
  await sleep(30);

  wristband = new FakeWristband({ url: `ws://${base}/ws/device` });
  await wristband.connect();
});

afterEach(async () => {
  wristband.close();
  dashboard.close();
  await app.close();
});

describe("the fake wristband against the real server", () => {
  it("a fall that nobody cancels becomes an escalating incident with its clip", async () => {
    const { incidentRef } = await wristband.fall("confirmed", { clipSeconds: 1 });
    await until(() => updates().at(-1)?.status === "escalating");

    const [incident] = await incidents();
    expect(incident).toBeDefined();
    expect(incidentViewSchema.safeParse(incident).success).toBe(true);
    expect(incident!.status).toBe("escalating");
    expect(incident!.sensor_trace).toMatchObject({
      thresholds_version: "v2",
      trigger: "free_fall_impact",
      impact_g: 8.9,
      free_fall_ms: 168,
      checked: { calm: true },
    });
    expect(incident!.timeline.map((t) => t.kind)).toEqual([
      "detected",
      "clip_attached",
      "checked",
      "alarm_started",
      "confirmed",
    ]);
    expect(incident!.clip?.seconds).toBeCloseTo(1);

    const audio = await app.inject({ method: "GET", url: incident!.clip!.url });
    expect(audio.statusCode).toBe(200);
    expect(audio.rawPayload.length).toBe(44 + 32000);
    expect(incidentRef).toMatch(/-1$/);
  });

  it("a cancelled fall ends as cancelled and an active person is dismissed", async () => {
    await wristband.fall("cancelled");
    await wristband.fall("dismissed");
    await until(() => updates().some((u) => u.status === "dismissed"));
    const statuses = (await incidents()).map((i) => i.status).sort();
    expect(statuses).toEqual(["cancelled", "dismissed"]);
  });

  it("sos escalates at once", async () => {
    await wristband.sos();
    await until(() => updates().at(-1)?.status === "escalating");
    expect((await incidents())[0]).toMatchObject({ type: "sos", status: "escalating" });
  });

  it("a resend with the same id is counted once", async () => {
    const id = await wristband.send({ type: "fall_detected", impact_g: 8.9, trigger: "strong" });
    await wristband.send({ type: "fall_detected", impact_g: 8.9, trigger: "strong" }, id);
    await until(() => updates().length >= 1);
    await sleep(50);
    const list = await incidents();
    expect(list).toHaveLength(1);
    expect(list[0]!.timeline.map((t) => t.kind)).toEqual(["detected"]);
  });

  it("a heartbeat shows the wristband online with its battery", async () => {
    await wristband.heartbeat(64);
    await until(() => live.some((m) => m.event.type === "device_status"));
    const response = await app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/status` });
    expect(response.json().device).toMatchObject({ online: true, battery: 64 });
  });

  it("a caregiver resolves the incident over REST and the dashboard hears about it", async () => {
    await wristband.fall("confirmed");
    await until(() => updates().at(-1)?.status === "escalating");
    const [incident] = await incidents();

    const response = await app.inject({
      method: "POST",
      url: `/api/incidents/${incident!.id}/resolve`,
      payload: { caregiver_id: "cg_maria", resolution: "ok_confirmed", note: "Está bem" },
    });
    expect(response.statusCode).toBe(200);
    await until(() => updates().at(-1)?.status === "resolved");
    expect(updates().at(-1)).toMatchObject({ resolution: "ok_confirmed", resolved_by: "cg_maria" });
  });

  it("invalid events get an error and the connection stays usable", async () => {
    (wristband as unknown as { ws: WebSocket }).ws.send(JSON.stringify({ type: "fall_detected", device_id: "wristband-001" }));
    await until(() => wristband.errors.length > 0);
    await wristband.heartbeat();
    expect(wristband.errors).toEqual(["invalid event"]);
  });
});
```

- [ ] **Step 2: Run (it must FAIL)**

```bash
pnpm --filter @nolie/api exec vitest run test/incident-flow.test.ts
```

Expected: FAIL: cannot resolve `../tools/fake-wristband.js`.

- [ ] **Step 3: Create `api/tools/fake-wristband.ts`**

```ts
// A pretend wristband for building and testing without the hardware.
//
//   pnpm --filter @nolie/api fake confirmed            a fall nobody cancels (starts the escalation)
//   pnpm --filter @nolie/api fake cancelled            a fall the person cancels ("estou bem")
//   pnpm --filter @nolie/api fake dismissed            an impact followed by vigorous movement
//   pnpm --filter @nolie/api fake sos                  the SOS button
//   pnpm --filter @nolie/api fake heartbeat            one heartbeat
//   options: --url ws://127.0.0.1:4000/ws/device  --device wristband-001  --clip-seconds 30
//
// It speaks the same protocol as the real firmware (docs/24-api-contract-draft.md).

import { pathToFileURL } from "node:url";
import WebSocket from "ws";

export type FallOutcome = "confirmed" | "cancelled" | "dismissed";

export interface FakeWristbandOptions {
  url?: string;
  deviceId?: string;
  bootId?: string;
}

type Pending = { resolve: () => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

export class FakeWristband {
  readonly deviceId: string;
  readonly bootId: string;
  /** Errors the server sent back (`{ type: "error" }`). */
  readonly errors: string[] = [];
  private readonly url: string;
  private ws?: WebSocket;
  private seq = 0;
  private readonly startedAt = Date.now();
  private readonly pending = new Map<string, Pending>();

  constructor(options: FakeWristbandOptions = {}) {
    this.url = options.url ?? "ws://127.0.0.1:4000/ws/device";
    this.deviceId = options.deviceId ?? "wristband-001";
    this.bootId = options.bootId ?? `fake${Date.now().toString(36)}`;
  }

  async connect(): Promise<void> {
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.on("message", (data) => {
      const message = JSON.parse(data.toString()) as { type: string; id?: string; message?: string };
      if (message.type === "ack" && message.id) {
        const waiting = this.pending.get(message.id);
        if (waiting) {
          clearTimeout(waiting.timer);
          this.pending.delete(message.id);
          waiting.resolve();
        }
      } else if (message.type === "error") {
        this.errors.push(message.message ?? "error");
      }
    });
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
  }

  close(): void {
    this.ws?.close();
  }

  /** The next event id: `<boot_id>-<seq>`, like the firmware. */
  nextId(): string {
    this.seq += 1;
    return `${this.bootId}-${this.seq}`;
  }

  private waitForAck(id: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`no ack for ${id}`));
      }, 5000);
      this.pending.set(id, { resolve, reject, timer });
    });
  }

  /** Sends an event and waits for the server's ack. Returns the event id (use `id` to resend the same event). */
  async send(fields: Record<string, unknown> & { type: string }, id: string = this.nextId()): Promise<string> {
    const seq = Number(id.split("-").pop());
    const event = {
      ...fields,
      id,
      device_id: this.deviceId,
      boot_id: this.bootId,
      seq: Number.isFinite(seq) ? seq : 0,
      device_ms: Date.now() - this.startedAt,
    };
    const ack = this.waitForAck(id);
    this.ws!.send(JSON.stringify(event));
    await ack;
    return id;
  }

  async heartbeat(battery = 78): Promise<void> {
    await this.send({ type: "heartbeat", battery, wifi_rssi: -58 });
  }

  /** Streams a synthetic tone as a clip. Resolves when the server has acknowledged it. */
  async sendClip(options: { seconds: number; incidentRef?: string; clipId?: string }): Promise<string> {
    const sampleRate = 16000;
    const clipId = options.clipId ?? `clp_${this.bootId}_${this.seq}`;
    const totalSamples = Math.round(options.seconds * sampleRate);
    const pcm = Buffer.alloc(totalSamples * 2);
    for (let i = 0; i < totalSamples; i++) {
      pcm.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 8000), i * 2);
    }
    const ack = this.waitForAck(clipId);
    this.ws!.send(
      JSON.stringify({
        type: "audio_start",
        device_id: this.deviceId,
        clip_id: clipId,
        incident_ref: options.incidentRef,
        sample_rate: sampleRate,
        bits: 16,
        channels: 1,
        pre_ms: 0,
        post_ms: Math.round(options.seconds * 1000),
      }),
    );
    for (let offset = 0; offset < pcm.length; offset += 4096) {
      this.ws!.send(pcm.subarray(offset, Math.min(offset + 4096, pcm.length)));
    }
    this.ws!.send(JSON.stringify({ type: "audio_end", clip_id: clipId, bytes: pcm.length }));
    await ack;
    return clipId;
  }

  /** A whole fall, like the stage-1 firmware: detected, (clip), checked, then confirmed or cancelled. */
  async fall(outcome: FallOutcome, options: { clipSeconds?: number } = {}): Promise<{ incidentRef: string }> {
    const incidentRef = await this.send({
      type: "fall_detected",
      impact_g: 8.9,
      trigger: "free_fall_impact",
      free_fall_ms: 168,
      thresholds_version: "v2",
    });
    if (options.clipSeconds && options.clipSeconds > 0) {
      await this.sendClip({ seconds: options.clipSeconds, incidentRef });
    }
    const calm = outcome !== "dismissed";
    await this.send({
      type: "fall_checked",
      incident_ref: incidentRef,
      mad_g: calm ? 0.009 : 0.42,
      gyro_median_dps: calm ? 3 : 310,
      calm,
    });
    if (outcome === "confirmed") {
      await this.send({ type: "fall_confirmed", incident_ref: incidentRef, impact_g: 8.9 });
    } else if (outcome === "cancelled") {
      await this.send({ type: "fall_cancelled", incident_ref: incidentRef });
    }
    return { incidentRef };
  }

  async sos(): Promise<string> {
    return this.send({ type: "sos" });
  }
}

function argument(name: string, fallback?: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

async function main(): Promise<void> {
  const scenario = process.argv[2];
  const wristband = new FakeWristband({ url: argument("url"), deviceId: argument("device") });
  const clipSeconds = Number(argument("clip-seconds", "30"));
  await wristband.connect();
  switch (scenario) {
    case "confirmed":
    case "cancelled":
    case "dismissed": {
      const { incidentRef } = await wristband.fall(scenario, { clipSeconds });
      console.log(`${scenario}: fall sent (incident_ref ${incidentRef}), clip ${clipSeconds}s`);
      break;
    }
    case "sos":
      console.log(`sos sent (${await wristband.sos()})`);
      break;
    case "heartbeat":
      await wristband.heartbeat();
      console.log("heartbeat sent");
      break;
    default:
      console.error("usage: fake-wristband <confirmed|cancelled|dismissed|sos|heartbeat> [--url ...] [--device ...] [--clip-seconds N]");
      process.exitCode = 1;
  }
  wristband.close();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
```

- [ ] **Step 4: Edit `api/tsconfig.json`**

Replace this exact text:

```json
"include": ["src", "test"]
```

with:

```json
"include": ["src", "test", "tools"]
```

- [ ] **Step 5: Edit `api/package.json`**

Replace this exact text:

```json
    "seed": "tsx src/scripts/seed.ts",
```

with:

```json
    "seed": "tsx src/scripts/seed.ts",
    "fake": "tsx tools/fake-wristband.ts",
```

- [ ] **Step 6: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/incident-flow.test.ts
```

Expected: **7 tests pass**.

- [ ] **Step 7: Run**

```bash
pnpm -r typecheck
pnpm --filter @nolie/api test
```

Expected: no type errors and **112 tests pass** in total.

- [ ] **Step 8: Try it by hand (this is the demo of P2)**

In one terminal start the server; in another run the fake wristband and read the incident back.

```bash
pnpm dev:api
```

```bash
pnpm --filter @nolie/api fake confirmed --clip-seconds 2
curl -s http://127.0.0.1:4000/api/persons/person_seu_jose/incidents
```

Expected: the fake prints `confirmed: fall sent ...`; the JSON has one incident with `"status":"escalating"`, a `sensor_trace` with `impact_g` 8.9, a `clip` with a `url`, and a `timeline` of `detected`, `clip_attached`, `checked`, `alarm_started`, `confirmed`. The audio plays from `http://127.0.0.1:4000` plus the `clip.url`.

- [ ] **Step 9: Run**

```bash
(cd api && PORT=4013 HOST=127.0.0.1 CLIPS_DIR= npx tsx src/server.ts > /tmp/nolie-p2.log 2>&1 &)
sleep 4
(cd api && npx tsx tools/fake-wristband.ts confirmed --clip-seconds 2 --url ws://127.0.0.1:4013/ws/device)
curl -s http://127.0.0.1:4013/api/persons/person_seu_jose/incidents
kill $(lsof -ti tcp:4013); rm -f /tmp/nolie-p2.log
```

Expected: (the same check, on port 4013) the fake prints `confirmed: fall sent` and the JSON contains `"status":"escalating"`.

- [ ] **Step 10: Commit**

```bash
git add api/tools api/tsconfig.json api/package.json api/test/incident-flow.test.ts
git commit -m "feat(api): fake wristband and end-to-end incident flow test"
```
