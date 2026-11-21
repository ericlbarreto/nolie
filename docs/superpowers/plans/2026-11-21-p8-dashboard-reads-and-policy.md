# P8: Dashboard Reads and the Escalation Policy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the dashboard what its screens ask for: a home overview, the day timeline of incidents, and reading and changing who is told and in which order.

**Architecture:** Three read-mostly routes built on the repository, with their response shapes as zod schemas in `@nolie/shared` (the contract for Roberto). The policy route validates that a step's caregiver is a member and the channel is one they agreed to, and applies to the next incident only.

**Tech Stack:** TypeScript, Fastify 5, zod, Vitest. No new dependencies.

**Spec:** [`../specs/2026-11-19-fall-incident-system-design.md`](../specs/2026-11-19-fall-incident-system-design.md), and [`../../20-ui-to-api-map.md`](../../20-ui-to-api-map.md) for what the screens need.

## Global Constraints

- Timeline and any text the family or the person reads are pt-BR (the wristband's font has no accents, so text for the wristband screen is plain ASCII). Code and docs are English.
- The wristband stays autonomous: the local alarm, the 20 s question and the events never depend on the server or the network.
- The system never calls SAMU 192 itself; it only shows the guidance.
- No secret in the repository. Settings are read only in `api/src/config.ts`.
- All new routes follow the demo token (`DEMO_TOKEN`) like the existing incident routes, except the development ones (`DEV_ENDPOINTS=1`).
- Out of scope, decided with Eric: pairing a wristband to a person, login and accounts, and create/edit/delete of caregivers (create them directly in the database).
- Every code block in the task steps was run before it was written here, in the order of the plans (P5, then P8, then P6); the files that result are identical to the ones that were tested.

## Prerequisites

- P5 is applied (P8 edits `api/src/app.ts` after it).

## Notes for whoever runs this

- Messages and routine events in the day timeline come from Mateus's side and are not included; incidents are.
- The wristband's answer window and the demo seed use 20 s (`triage_wait_s`).

---


### Task 1: The contracts and the two dashboard reads: overview and day timeline

**Files:**
- Create: `shared/src/dashboard.ts`, `api/src/routes/authorize.ts`, `api/src/routes/dashboard.ts`
- Modify: `shared/src/index.ts`, `api/src/app.ts`
- Test: `api/test/dashboard.test.ts`

**Interfaces:**
Consumes: `Repository` (`getPerson`, `listDevicesByPerson`, `findNonFinalByPerson`, `listMemberships`, `getCaregiver`, `getPolicy`, `listIncidentsByPerson`), `IncidentService.toView`, `isOnline`.
Produces:
- In `@nolie/shared`: `overviewSchema`, `dayTimelineSchema`, `memberViewSchema`, `policyViewSchema`, `policyUpdateSchema`, `weekStatsSchema` and their types (the contract for Roberto).
- `GET /api/persons/:personId/overview`: person, wristband (online, battery), active incident, members, policy, and the last 7 days as `{ falls, sos, false_alarms, total }`. A false alarm is an incident that was cancelled, dismissed or closed as false alarm.
- `GET /api/persons/:personId/timeline?date=YYYY-MM-DD` (default today, Brasília time): the incidents opened that day, in order, each with a readable title. Messages and routine events of the day come from Mateus's side and are not here.
- `bearerAuthorizer(token)` and `policyView(repo, policy)` (used again by Task 2). Both routes follow the demo token.

- [ ] **Step 1: Write the failing test `api/test/dashboard.test.ts`**

```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { dayTimelineSchema, overviewSchema, type DeviceEvent } from "@nolie/shared";
import { buildApp } from "../src/app.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";

const t0 = new Date("2026-11-21T15:00:00.000Z"); // 12:00 in Brasília
let nowMs: number;
let app: FastifyInstance;
let repo: InMemoryRepository;

const overview = (personId = DEMO_PERSON_ID) => app.inject({ method: "GET", url: `/api/persons/${personId}/overview` });
const timeline = (query = "") => app.inject({ method: "GET", url: `/api/persons/${DEMO_PERSON_ID}/timeline${query}` });

async function fall(tag: string, finish: "confirm" | "cancel" | "dismiss"): Promise<void> {
  const send = (event: DeviceEvent) => app.incidents.handleDeviceEvent(event);
  await send({ type: "fall_detected", device_id: DEMO_DEVICE_ID, id: `${tag}-1`, impact_g: 8.9 });
  await send({
    type: "fall_checked",
    device_id: DEMO_DEVICE_ID,
    id: `${tag}-2`,
    incident_ref: `${tag}-1`,
    mad_g: 0.01,
    gyro_median_dps: finish === "dismiss" ? 400 : 3,
    calm: finish !== "dismiss",
  });
  if (finish === "confirm") await send({ type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: `${tag}-3`, incident_ref: `${tag}-1`, impact_g: 8.9 });
  if (finish === "cancel") await send({ type: "fall_cancelled", device_id: DEMO_DEVICE_ID, id: `${tag}-3`, incident_ref: `${tag}-1` });
}

async function closeAs(resolution: string): Promise<void> {
  const [open] = await repo.findNonFinalByPerson(DEMO_PERSON_ID);
  await app.inject({
    method: "POST",
    url: `/api/incidents/${open!.id}/resolve`,
    payload: { caregiver_id: DEMO_CAREGIVERS.maria, resolution },
  });
}

async function closeAsFalseAlarm(): Promise<void> {
  const [open] = await repo.findNonFinalByPerson(DEMO_PERSON_ID);
  await app.inject({
    method: "POST",
    url: `/api/incidents/${open!.id}/false-alarm`,
    payload: { caregiver_id: DEMO_CAREGIVERS.maria },
  });
}

beforeEach(async () => {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  nowMs = t0.getTime();
  app = await buildApp({ repository: repo, clock: () => new Date(nowMs) });
});

describe("overview", () => {
  it("describes the person, the wristband, the members and the policy for the home screen", async () => {
    const response = await overview();
    expect(response.statusCode).toBe(200);
    const body = overviewSchema.parse(response.json());
    expect(body.person).toMatchObject({ person_id: DEMO_PERSON_ID, display_name: "Seu José", age: 78 });
    expect(body.device).toMatchObject({ device_id: DEMO_DEVICE_ID, online: false });
    expect(body.active_incident).toBeNull();
    expect(body.members.map((m) => [m.name, m.channels])).toEqual(
      expect.arrayContaining([["Maria", ["whatsapp_message"]], ["Pedro", ["phone_call", "whatsapp_call"]]]),
    );
    expect(body.policy?.steps.map((s) => [s.order, s.caregiver_name, s.channel])).toEqual([
      [1, "Maria", "whatsapp_message"],
      [2, "Pedro", "phone_call"],
    ]);
    expect(body.last_7_days).toEqual({ falls: 0, sos: 0, false_alarms: 0, total: 0 });
  });

  it("shows the wristband online after a heartbeat, with its battery", async () => {
    await app.incidents.handleDeviceEvent({ type: "heartbeat", device_id: DEMO_DEVICE_ID, id: "b1-1", battery: 77, wifi_rssi: -55 });
    expect((await overview()).json().device).toMatchObject({ online: true, battery: 77, wifi_rssi: -55 });
    nowMs += 4 * 60 * 1000;
    expect((await overview()).json().device.online).toBe(false);
  });

  it("includes the active incident", async () => {
    await fall("b1", "confirm");
    const body = (await overview()).json();
    expect(body.active_incident).toMatchObject({ status: "escalating", type: "fall" });
  });

  it("counts the last 7 days: real falls apart from false alarms", async () => {
    await fall("b1", "confirm");
    await closeAsFalseAlarm(); // false alarm 1
    await fall("b2", "confirm");
    await closeAs("help_arrived"); // a real fall
    await fall("b3", "cancel"); // false alarm 2: cancelled on the wristband
    await fall("b4", "dismiss"); // false alarm 3: normal movement
    await app.incidents.handleDeviceEvent({ type: "sos", device_id: DEMO_DEVICE_ID, id: "b5-1" }); // a real SOS
    expect((await overview()).json().last_7_days).toEqual({ falls: 1, sos: 1, false_alarms: 3, total: 5 });
  });

  it("does not count incidents older than 7 days", async () => {
    await fall("b1", "confirm");
    nowMs += 8 * 24 * 60 * 60 * 1000;
    expect((await overview()).json().last_7_days.total).toBe(0);
  });

  it("answers 404 for an unknown person", async () => {
    expect((await overview("nobody")).statusCode).toBe(404);
  });
});

describe("day timeline", () => {
  it("lists the incidents of today in order, with a readable title", async () => {
    await fall("b1", "confirm");
    await closeAsFalseAlarm();
    nowMs += 60 * 60 * 1000;
    await fall("b2", "confirm");
    const body = dayTimelineSchema.parse((await timeline()).json());
    expect(body.date).toBe("2026-11-21");
    expect(body.items.map((i) => [i.at, i.title])).toEqual([
      ["2026-11-21T15:00:00.000Z", "Possível queda: falso alarme"],
      ["2026-11-21T16:00:00.000Z", "Possível queda: avisando a família"],
    ]);
    expect(body.items[0]).toMatchObject({ kind: "incident", type: "fall", status: "resolved", resolution: "false_alarm", room: "sala" });
  });

  it("uses Brasília days: 01:00 UTC belongs to the evening before", async () => {
    nowMs = new Date("2026-11-22T01:00:00.000Z").getTime(); // 22:00 on the 21st in Brasília
    await fall("b1", "confirm");
    expect((await timeline("?date=2026-11-21")).json().items).toHaveLength(1);
    expect((await timeline("?date=2026-11-22")).json().items).toHaveLength(0);
  });

  it("is empty on a day with nothing, and defaults to today", async () => {
    await fall("b1", "confirm");
    expect((await timeline("?date=2026-11-20")).json()).toEqual({ date: "2026-11-20", items: [] });
    expect((await timeline()).json().items).toHaveLength(1);
  });

  it("rejects a bad date and an unknown person", async () => {
    expect((await timeline("?date=yesterday")).statusCode).toBe(400);
    expect((await timeline("?date=2026-13-45")).statusCode).toBe(400);
    const missing = await app.inject({ method: "GET", url: "/api/persons/nobody/timeline" });
    expect(missing.statusCode).toBe(404);
  });
});

describe("the demo token", () => {
  it("protects both reads when it is set", async () => {
    const protectedApp = await buildApp({ repository: repo, demoToken: "demo-secret-1" });
    for (const url of [`/api/persons/${DEMO_PERSON_ID}/overview`, `/api/persons/${DEMO_PERSON_ID}/timeline`]) {
      expect((await protectedApp.inject({ method: "GET", url })).statusCode).toBe(401);
      const ok = await protectedApp.inject({ method: "GET", url, headers: { authorization: "Bearer demo-secret-1" } });
      expect(ok.statusCode).toBe(200);
    }
  });
});
```

- [ ] **Step 2: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/dashboard.test.ts
```

Expected (it must fail first): FAIL: `dayTimelineSchema` and `overviewSchema` do not exist and the routes answer 404.

- [ ] **Step 3: Create `shared/src/dashboard.ts`**

```ts
// What the dashboard reads for the home screen, the day timeline and the escalation settings.
// Draft contracts for the front end (docs/20-ui-to-api-map.md); additive changes only.

import { z } from "zod";
import { incidentStatusSchema, incidentViewSchema } from "./incident.js";

const iso = z.string().datetime();
const channelSchema = z.enum(["whatsapp_message", "whatsapp_call", "phone_call"]);

export const memberViewSchema = z.object({
  caregiver_id: z.string(),
  name: z.string(),
  /** Free text: "filha", "vizinho", "enfermeira". */
  label: z.string(),
  kind: z.enum(["family", "friend", "neighbor", "professional"]),
  role: z.enum(["owner", "caregiver", "viewer"]),
  channels: z.array(channelSchema),
  accepts_ai_calls: z.boolean(),
});
export type MemberView = z.infer<typeof memberViewSchema>;

export const policyViewSchema = z.object({
  triage_wait_s: z.number(),
  failure_retry_s: z.number(),
  samu_guidance_after_s: z.number(),
  steps: z.array(
    z.object({
      order: z.number().int(),
      caregiver_id: z.string(),
      caregiver_name: z.string(),
      channel: channelSchema,
      wait_s: z.number(),
    }),
  ),
});
export type PolicyView = z.infer<typeof policyViewSchema>;

/** What a caregiver may change: who is told, by which channel, and how long to wait. It applies to the next incident. */
export const policyUpdateSchema = z.object({
  steps: z
    .array(z.object({ caregiver_id: z.string().min(1), channel: channelSchema, wait_s: z.number().int().min(10).max(900) }))
    .max(6),
  failure_retry_s: z.number().int().min(5).max(300).optional(),
  samu_guidance_after_s: z.number().int().min(0).max(900).optional(),
});
export type PolicyUpdate = z.infer<typeof policyUpdateSchema>;

/** The last 7 days. A false alarm is an incident cancelled, dismissed or closed as false alarm. */
export const weekStatsSchema = z.object({
  falls: z.number().int(),
  sos: z.number().int(),
  false_alarms: z.number().int(),
  total: z.number().int(),
});
export type WeekStats = z.infer<typeof weekStatsSchema>;

export const overviewSchema = z.object({
  person: z.object({
    person_id: z.string(),
    display_name: z.string(),
    age: z.number().optional(),
    rooms: z.array(z.string()).optional(),
  }),
  device: z
    .object({
      device_id: z.string(),
      online: z.boolean(),
      battery: z.number().optional(),
      wifi_rssi: z.number().optional(),
      last_seen_at: iso.optional(),
    })
    .nullable(),
  active_incident: incidentViewSchema.nullable(),
  members: z.array(memberViewSchema),
  policy: policyViewSchema.nullable(),
  last_7_days: weekStatsSchema,
});
export type Overview = z.infer<typeof overviewSchema>;

export const timelineItemSchema = z.object({
  at: iso,
  kind: z.literal("incident"),
  incident_id: z.string(),
  type: z.enum(["fall", "sos"]),
  status: incidentStatusSchema,
  resolution: z.enum(["false_alarm", "ok_confirmed", "help_arrived", "emergency_called"]).optional(),
  /** For example "Possível queda: avisando a família". */
  title: z.string(),
  room: z.string().optional(),
});
export const dayTimelineSchema = z.object({
  /** The day shown, YYYY-MM-DD, in Brasília time. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z.array(timelineItemSchema),
});
export type DayTimeline = z.infer<typeof dayTimelineSchema>;
```

- [ ] **Step 4: Edit `shared/src/index.ts`**

Replace this exact text:

```ts
export * from "./events.js";
```

with:

```ts
export * from "./dashboard.js";
export * from "./events.js";
```

- [ ] **Step 5: Create `api/src/routes/authorize.ts`**

```ts
import { timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";

/** `Authorization: Bearer <token>` check shared by the dashboard routes. With no token configured every request passes (local development). */
export function bearerAuthorizer(token: string | undefined): (request: FastifyRequest) => boolean {
  return (request) => {
    if (!token) return true;
    const given = Buffer.from(request.headers.authorization ?? "");
    const expected = Buffer.from(`Bearer ${token}`);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };
}
```

- [ ] **Step 6: Create `api/src/routes/dashboard.ts`**

```ts
import type { FastifyInstance } from "fastify";
import type { DayTimeline, Overview, PolicyView, WeekStats } from "@nolie/shared";
import { isOnline, type IncidentService } from "../alerts/incident/service.js";
import type { Repository } from "../db/repository.js";
import type { EscalationPolicy, Incident } from "../db/types.js";
import { bearerAuthorizer } from "./authorize.js";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Brasília time is UTC-3 all year (no daylight saving since 2019). */
const BRASILIA_OFFSET_MS = 3 * 60 * 60 * 1000;

export async function policyView(repo: Repository, policy: EscalationPolicy): Promise<PolicyView> {
  const steps = [];
  for (const step of [...policy.steps].sort((a, b) => a.order - b.order)) {
    const caregiver = await repo.getCaregiver(step.caregiver_id);
    steps.push({
      order: step.order,
      caregiver_id: step.caregiver_id,
      caregiver_name: caregiver?.name ?? step.caregiver_id,
      channel: step.channel,
      wait_s: step.wait_s,
    });
  }
  return {
    triage_wait_s: policy.triage_wait_s,
    failure_retry_s: policy.failure_retry_s,
    samu_guidance_after_s: policy.samu_guidance_after_s,
    steps,
  };
}

const isFalseAlarm = (i: Incident) => i.status === "cancelled" || i.status === "dismissed" || i.resolution === "false_alarm";

export function weekStats(incidents: Incident[], now: Date): WeekStats {
  const recent = incidents.filter((i) => now.getTime() - i.opened_at.getTime() <= WEEK_MS);
  const real = recent.filter((i) => !isFalseAlarm(i));
  return {
    falls: real.filter((i) => i.type === "fall").length,
    sos: real.filter((i) => i.type === "sos").length,
    false_alarms: recent.length - real.length,
    total: recent.length,
  };
}

const RESOLUTION_TEXT: Record<string, string> = {
  false_alarm: "falso alarme",
  ok_confirmed: "estava bem",
  help_arrived: "ajuda chegou",
  emergency_called: "SAMU acionado",
};

const STATUS_TEXT: Record<string, string> = {
  detected: "em verificação",
  alarm: "alarme tocando",
  escalating: "avisando a família",
  acknowledged: "alguém viu o alerta",
  dismissed: "movimento normal, sem alerta",
  cancelled: "cancelado na pulseira",
};

function incidentTitle(incident: Incident): string {
  const base = incident.type === "sos" ? "Pedido de ajuda (SOS)" : "Possível queda";
  const detail = incident.status === "resolved" ? RESOLUTION_TEXT[incident.resolution ?? ""] ?? "encerrado" : STATUS_TEXT[incident.status];
  return `${base}: ${detail}`;
}

/** Brasília calendar day (YYYY-MM-DD) of an instant. */
export const brasiliaDate = (instant: Date): string => new Date(instant.getTime() - BRASILIA_OFFSET_MS).toISOString().slice(0, 10);

export interface DashboardRouteOptions {
  demoToken?: string;
  clock?: () => Date;
}

/** Reads for the home screen and the day timeline (docs/20-ui-to-api-map.md). */
export function registerDashboardRoutes(
  app: FastifyInstance,
  repo: Repository,
  service: IncidentService,
  options: DashboardRouteOptions = {},
): void {
  const authorized = bearerAuthorizer(options.demoToken);
  const now = () => (options.clock ?? (() => new Date()))();

  app.get<{ Params: { personId: string } }>("/api/persons/:personId/overview", async (request, reply) => {
    if (!authorized(request)) return reply.code(401).send({ error: "unauthorized" });
    const { personId } = request.params;
    const person = await repo.getPerson(personId);
    if (!person) return reply.code(404).send({ error: "unknown person" });
    const at = now();

    const device = (await repo.listDevicesByPerson(personId))[0];
    const active = (await repo.findNonFinalByPerson(personId))[0];
    const memberships = await repo.listMemberships(personId);
    const members = [];
    for (const m of memberships) {
      const caregiver = await repo.getCaregiver(m.caregiver_id);
      members.push({
        caregiver_id: m.caregiver_id,
        name: caregiver?.name ?? m.caregiver_id,
        label: m.label,
        kind: m.kind,
        role: m.role,
        channels: m.channels,
        accepts_ai_calls: m.accepts_ai_calls,
      });
    }
    const policy = await repo.getPolicy(personId);
    const recent = await repo.listIncidentsByPerson(personId, { limit: 200 });

    const body: Overview = {
      person: { person_id: person.person_id, display_name: person.display_name, age: person.age, rooms: person.rooms },
      device: device
        ? {
            device_id: device.device_id,
            online: isOnline(device, at),
            battery: device.battery,
            wifi_rssi: device.wifi_rssi,
            last_seen_at: device.last_seen_at?.toISOString(),
          }
        : null,
      active_incident: active ? service.toView(active) : null,
      members,
      policy: policy ? await policyView(repo, policy) : null,
      last_7_days: weekStats(recent, at),
    };
    return body;
  });

  app.get<{ Params: { personId: string }; Querystring: { date?: string } }>(
    "/api/persons/:personId/timeline",
    async (request, reply) => {
      if (!authorized(request)) return reply.code(401).send({ error: "unauthorized" });
      const { personId } = request.params;
      if (!(await repo.getPerson(personId))) return reply.code(404).send({ error: "unknown person" });
      const date = request.query.date ?? brasiliaDate(now());
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
        return reply.code(400).send({ error: "date must be YYYY-MM-DD" });
      }
      const start = new Date(Date.parse(`${date}T00:00:00Z`) + BRASILIA_OFFSET_MS);
      const end = new Date(start.getTime() + DAY_MS);
      const incidents = await repo.listIncidentsByPerson(personId, { limit: 200 });
      const items = incidents
        .filter((i) => i.opened_at >= start && i.opened_at < end)
        .sort((a, b) => a.opened_at.getTime() - b.opened_at.getTime())
        .map((i) => ({
          at: i.opened_at.toISOString(),
          kind: "incident" as const,
          incident_id: i.id,
          type: i.type,
          status: i.status,
          resolution: i.resolution,
          title: incidentTitle(i),
          room: i.location?.room,
        }));
      const body: DayTimeline = { date, items };
      return body;
    },
  );
}
```

- [ ] **Step 7: Edit `api/src/app.ts`**

Replace this exact text:

```ts
import { registerDevRoutes } from "./routes/dev.js";
```

with:

```ts
import { registerDevRoutes } from "./routes/dev.js";
import { registerDashboardRoutes } from "./routes/dashboard.js";
```

- [ ] **Step 8: Edit `api/src/app.ts`**

Replace this exact text:

```ts
  registerIncidentRoutes(app, incidents, { demoToken: options.demoToken, clock: options.clock });
```

with:

```ts
  registerIncidentRoutes(app, incidents, { demoToken: options.demoToken, clock: options.clock });
  registerDashboardRoutes(app, repository, incidents, { demoToken: options.demoToken, clock: options.clock });
```

- [ ] **Step 9: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/dashboard.test.ts
```

Expected: **11 tests pass**.

- [ ] **Step 10: Run**

```bash
pnpm -r typecheck
```

Expected: no errors.

- [ ] **Step 11: Commit**

```bash
git add shared/src api/src api/test/dashboard.test.ts
git commit -m "feat(api): overview and day timeline for the dashboard"
```

---

### Task 2: Read and change the escalation policy

**Files:**
- Create: `api/src/routes/policy.ts`
- Modify: `api/src/app.ts`
- Test: `api/test/policy.test.ts`

**Interfaces:**
Consumes: Task 1 (`policyUpdateSchema`, `policyView`, `bearerAuthorizer`); `Repository.upsertPolicy`.
Produces:
- `GET /api/persons/:personId/escalation-policy`: steps with the caregivers' names, and the delays.
- `PUT /api/persons/:personId/escalation-policy` with `{ steps: [{ caregiver_id, channel, wait_s }], failure_retry_s?, samu_guidance_after_s? }`: replaces the steps (numbered in the order given). A caregiver must be a member of the person and the channel must be one they agreed to (`400` with `not_a_member` or `channel_not_allowed`). It applies to the next incident only; a running escalation keeps its copy.
- `DEFAULT_TRIAGE_WAIT_S = 20`, the window the wristband gives the person to answer. The demo seed now uses 20 s too (it was 30): the wristband's countdown has always been 20 s (`CANCEL_MS`).

- [ ] **Step 1: Write the failing test `api/test/policy.test.ts`**

```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { policyViewSchema } from "@nolie/shared";
import { buildApp } from "../src/app.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";

let app: FastifyInstance;
let repo: InMemoryRepository;
let nowMs: number;
const url = `/api/persons/${DEMO_PERSON_ID}/escalation-policy`;

const put = (payload: unknown) => app.inject({ method: "PUT", url, payload: payload as object });

beforeEach(async () => {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  nowMs = new Date("2026-11-21T15:00:00.000Z").getTime();
  app = await buildApp({ repository: repo, clock: () => new Date(nowMs) });
});

describe("reading the policy", () => {
  it("shows the steps with the caregivers' names", async () => {
    const response = await app.inject({ method: "GET", url });
    expect(response.statusCode).toBe(200);
    const body = policyViewSchema.parse(response.json());
    expect(body.steps.map((s) => [s.order, s.caregiver_name, s.channel, s.wait_s])).toEqual([
      [1, "Maria", "whatsapp_message", 120],
      [2, "Pedro", "phone_call", 120],
    ]);
    expect(body).toMatchObject({ failure_retry_s: 10, samu_guidance_after_s: 120 });
  });

  it("answers 404 when there is no policy, or no person", async () => {
    await repo.upsertPerson({ person_id: "p2", display_name: "Outra pessoa" });
    expect((await app.inject({ method: "GET", url: "/api/persons/p2/escalation-policy" })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/persons/nobody/escalation-policy" })).statusCode).toBe(404);
  });
});

describe("changing the policy", () => {
  it("replaces the steps, numbers them in order and keeps the other settings", async () => {
    const response = await put({
      steps: [
        { caregiver_id: DEMO_CAREGIVERS.pedro, channel: "phone_call", wait_s: 60 },
        { caregiver_id: DEMO_CAREGIVERS.ana, channel: "whatsapp_message", wait_s: 90 },
      ],
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().steps.map((s: { order: number; caregiver_name: string; wait_s: number }) => [s.order, s.caregiver_name, s.wait_s])).toEqual([
      [1, "Pedro", 60],
      [2, "Ana", 90],
    ]);
    expect(response.json()).toMatchObject({ triage_wait_s: 20, failure_retry_s: 10, samu_guidance_after_s: 120 });
  });

  it("changes the retry and SAMU delays when asked", async () => {
    const response = await put({ steps: [], failure_retry_s: 20, samu_guidance_after_s: 60 });
    expect(response.json()).toMatchObject({ steps: [], failure_retry_s: 20, samu_guidance_after_s: 60 });
  });

  it("refuses a caregiver who is not a member of this person", async () => {
    const response = await put({ steps: [{ caregiver_id: "cg_stranger", channel: "whatsapp_message", wait_s: 60 }] });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "not_a_member", caregiver_id: "cg_stranger" });
  });

  it("refuses a channel the caregiver did not agree to", async () => {
    const response = await put({ steps: [{ caregiver_id: DEMO_CAREGIVERS.ana, channel: "phone_call", wait_s: 60 }] });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "channel_not_allowed", caregiver_id: DEMO_CAREGIVERS.ana, channel: "phone_call" });
  });

  it("refuses an invalid body: too many steps, a wait that is too short, an unknown channel", async () => {
    const step = { caregiver_id: DEMO_CAREGIVERS.maria, channel: "whatsapp_message", wait_s: 60 };
    expect((await put({ steps: Array(7).fill(step) })).statusCode).toBe(400);
    expect((await put({ steps: [{ ...step, wait_s: 1 }] })).statusCode).toBe(400);
    expect((await put({ steps: [{ ...step, channel: "carrier_pigeon" }] })).statusCode).toBe(400);
    expect((await put({})).statusCode).toBe(400);
    expect((await app.inject({ method: "PUT", url: "/api/persons/nobody/escalation-policy", payload: { steps: [] } })).statusCode).toBe(404);
  });

  it("applies to the next incident, and does not touch one that is already escalating", async () => {
    const send = (event: Parameters<typeof app.incidents.handleDeviceEvent>[0]) => app.incidents.handleDeviceEvent(event);
    await send({ type: "fall_detected", device_id: DEMO_DEVICE_ID, id: "b1-1", impact_g: 8.9 });
    await send({ type: "fall_checked", device_id: DEMO_DEVICE_ID, id: "b1-2", incident_ref: "b1-1", mad_g: 0.01, gyro_median_dps: 3, calm: true });
    await send({ type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: "b1-3", incident_ref: "b1-1", impact_g: 8.9 });
    await put({ steps: [{ caregiver_id: DEMO_CAREGIVERS.ana, channel: "whatsapp_message", wait_s: 30 }] });
    const [first] = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    expect(first!.escalation!.steps.map((s) => s.caregiver_id)).toEqual([DEMO_CAREGIVERS.maria, DEMO_CAREGIVERS.pedro]);

    await app.inject({ method: "POST", url: `/api/incidents/${first!.id}/false-alarm`, payload: { caregiver_id: DEMO_CAREGIVERS.maria } });
    nowMs += 60_000;
    await send({ type: "fall_detected", device_id: DEMO_DEVICE_ID, id: "b2-1", impact_g: 8.9 });
    await send({ type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: "b2-3", incident_ref: "b2-1", impact_g: 8.9 });
    const [second] = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    expect(second!.escalation!.steps.map((s) => s.caregiver_id)).toEqual([DEMO_CAREGIVERS.ana]);
  });

  it("needs the demo token when it is set", async () => {
    const protectedApp = await buildApp({ repository: repo, demoToken: "demo-secret-1" });
    expect((await protectedApp.inject({ method: "GET", url })).statusCode).toBe(401);
    expect((await protectedApp.inject({ method: "PUT", url, payload: { steps: [] } })).statusCode).toBe(401);
  });
});
```

- [ ] **Step 2: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/policy.test.ts
```

Expected (it must fail first): FAIL: the routes answer 404.

- [ ] **Step 3: Create `api/src/routes/policy.ts`**

```ts
import type { FastifyInstance } from "fastify";
import { policyUpdateSchema } from "@nolie/shared";
import type { Repository } from "../db/repository.js";
import { bearerAuthorizer } from "./authorize.js";
import { policyView } from "./dashboard.js";

/** Used when a person has no policy yet: the wristband's window to answer. */
export const DEFAULT_TRIAGE_WAIT_S = 20;

/**
 * Who is told, in which order and how long to wait (the escalation policy). Changing it affects the
 * next incident only: a running escalation keeps the copy it started with.
 */
export function registerPolicyRoutes(app: FastifyInstance, repo: Repository, demoToken?: string): void {
  const authorized = bearerAuthorizer(demoToken);

  app.get<{ Params: { personId: string } }>("/api/persons/:personId/escalation-policy", async (request, reply) => {
    if (!authorized(request)) return reply.code(401).send({ error: "unauthorized" });
    const policy = await repo.getPolicy(request.params.personId);
    if (!policy) return reply.code(404).send({ error: "no policy" });
    return policyView(repo, policy);
  });

  app.put<{ Params: { personId: string } }>("/api/persons/:personId/escalation-policy", async (request, reply) => {
    if (!authorized(request)) return reply.code(401).send({ error: "unauthorized" });
    const { personId } = request.params;
    if (!(await repo.getPerson(personId))) return reply.code(404).send({ error: "unknown person" });
    const parsed = policyUpdateSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid body" });

    const memberships = await repo.listMemberships(personId);
    for (const step of parsed.data.steps) {
      const membership = memberships.find((m) => m.caregiver_id === step.caregiver_id);
      if (!membership) return reply.code(400).send({ error: "not_a_member", caregiver_id: step.caregiver_id });
      if (!membership.channels.includes(step.channel)) {
        return reply.code(400).send({ error: "channel_not_allowed", caregiver_id: step.caregiver_id, channel: step.channel });
      }
    }

    const current = await repo.getPolicy(personId);
    await repo.upsertPolicy({
      person_id: personId,
      triage_wait_s: current?.triage_wait_s ?? DEFAULT_TRIAGE_WAIT_S,
      failure_retry_s: parsed.data.failure_retry_s ?? current?.failure_retry_s ?? 10,
      samu_guidance_after_s: parsed.data.samu_guidance_after_s ?? current?.samu_guidance_after_s ?? 120,
      steps: parsed.data.steps.map((step, index) => ({ order: index + 1, ...step })),
    });
    return policyView(repo, (await repo.getPolicy(personId))!);
  });
}
```

- [ ] **Step 4: Edit `api/src/db/seed.ts`**

Replace this exact text:

```ts
    triage_wait_s: 30,
```

with:

```ts
    triage_wait_s: 20,
```

- [ ] **Step 5: Edit `api/test/db/seed.test.ts`**

Replace this exact text:

```ts
triage_wait_s: 30
```

with:

```ts
triage_wait_s: 20
```

- [ ] **Step 6: Edit `api/src/app.ts`**

Replace this exact text:

```ts
import { registerDashboardRoutes } from "./routes/dashboard.js";
```

with:

```ts
import { registerDashboardRoutes } from "./routes/dashboard.js";
import { registerPolicyRoutes } from "./routes/policy.js";
```

- [ ] **Step 7: Edit `api/src/app.ts`**

Replace this exact text:

```ts
  registerDashboardRoutes(app, repository, incidents, { demoToken: options.demoToken, clock: options.clock });
```

with:

```ts
  registerDashboardRoutes(app, repository, incidents, { demoToken: options.demoToken, clock: options.clock });
  registerPolicyRoutes(app, repository, options.demoToken);
```

- [ ] **Step 8: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/policy.test.ts
```

Expected: **9 tests pass**.

- [ ] **Step 9: Run**

```bash
pnpm -r typecheck
MONGO_MEMORY=1 pnpm --filter @nolie/api test
```

Expected: no type errors and the whole suite passes (**273 tests**).

- [ ] **Step 10: Commit**

```bash
git add api/src api/test
git commit -m "feat(api): read and change the escalation policy; the triage window is 20 s"
```

---
