# P1: Server foundation (repository, MongoDB, seed) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the API durable storage: a `Repository` interface with an in-memory twin and a MongoDB implementation, the demo seed, and the wiring that selects one.

**Architecture:** A `Repository` interface hides the database. The in-memory twin serves tests and local development; the Mongoose implementation serves the demo. Both are proven by one shared contract suite. `buildApp` receives the repository and exposes it as `app.repository`; the server chooses MongoDB when `MONGODB_URI` is set and seeds the demo data at start.

**Tech Stack:** TypeScript, Fastify 5, Mongoose (CommonJS, default import), `mongodb-memory-server` for tests, Vitest, Zod.

**Spec:** `docs/superpowers/specs/2026-11-19-fall-incident-system-design.md` (read it first; this plan implements part of it)

## Prerequisites

- The repository is at the baseline described in Task 1 (API skeleton, audio clips, docs 20 to 24 committed or about to be).
- Nothing here needs hardware, accounts or network access beyond installing packages and the first `mongod` download.

## Global Constraints

- Repository: MongoDB through Mongoose, behind a `Repository` interface with an in-memory twin; both pass the same contract suite (spec B4).
- Ids are string UUIDs created by the app, not Mongo ObjectIds. Incident `key` is `${device_id}:${event_id}` and is unique.
- Optimistic concurrency: `replaceIncident(next)` stores only if the stored `version` equals `next.version`, then stores `version + 1`. This is how the spec's "conditional updates" are implemented (a deliberate, equivalent choice).
- All times are `Date` objects in the server clock.
- TypeScript strict, ESM (`.js` suffix in imports), Node >= 22, tests with Vitest. Use only the dependencies this plan names.
- mongoose is a CommonJS package: under Node's ESM loader take every value from its **default** import (a named import such as `models` passes in Vitest and fails when the server runs).
- Seed data uses obviously fake phone numbers. The demo device token is a placeholder; only its SHA-256 hash is stored.
- Repository content is in English; user-facing text (timeline texts later) is pt-BR.

## Notes for the executor

- Every code block in this plan was run and passed before it was written here; if a command fails, stop and investigate instead of editing the code to make a test pass.
- Do not change an expected test count to match a different result without understanding why.

---

### Task 1: Baseline check and dependencies

**Files:**
- Modify: `api/package.json`, `pnpm-lock.yaml`

**Interfaces:**
Produces: `mongoose` (runtime) and `mongodb-memory-server` (dev) available to `@nolie/api`.

- [ ] **Step 1: Make sure the starting point is clean and green**

The plans assume the repository holds the API skeleton, the audio-clip code and docs 20 to 24 (everything this session produced). If `git status` shows uncommitted work, review it and commit it first:

```bash
git status --short
```

Then:

- [ ] **Step 2: Run**

```bash
pnpm install
pnpm -r typecheck
pnpm --filter @nolie/api test
```

Expected: typecheck prints no errors and **21 tests pass** (`pnpm install` may print `ERR_PNPM_IGNORED_BUILDS` for `esbuild`; that is expected and harmless, see `api/README.md`).

- [ ] **Step 3: Run**

```bash
pnpm --filter @nolie/api add mongoose
pnpm --filter @nolie/api add -D mongodb-memory-server
```

Expected: both packages added. pnpm may again print `ERR_PNPM_IGNORED_BUILDS` (now also for `mongodb-memory-server`). **Do not approve the build scripts**: the in-memory MongoDB downloads its binary the first time it runs, not at install.

- [ ] **Step 4: Run**

```bash
grep -E '"mongoose"|"mongodb-memory-server"' api/package.json
```

Expected: two lines, one for each package (the exact versions are whatever pnpm resolved).

- [ ] **Step 5: Commit**

```bash
git add api/package.json pnpm-lock.yaml
git commit -m "chore(api): add mongoose and mongodb-memory-server"
```


### Task 2: Domain types, the Repository interface and its in-memory twin

**Files:**
- Create: `api/src/db/types.ts`, `api/src/db/repository.ts`, `api/src/db/memory.ts`
- Create: `api/test/helpers/incidents.ts`, `api/test/db/repository.contract.ts`, `api/test/db/memory.test.ts`

**Interfaces:**
Produces (used by every later plan):
- `types.ts`: `Incident`, `NewIncident`, `IncidentStatus`, `isFinal(status)`, `Escalation`, `EscalationStep`, `TimelineEntry`, `Person`, `Caregiver`, `Membership`, `Device`, `EscalationPolicy`, `Channel`, `Resolution`.
- `repository.ts`: `interface Repository`, `class DuplicateKeyError`, `DeviceStatusPatch`, `DeviceEventRecord`, `ListIncidentsOptions`.
- `memory.ts`: `class InMemoryRepository implements Repository`.
- `test/db/repository.contract.ts`: `repositoryContract(name, make)`, reused for MongoDB in Task 4.
- `test/helpers/incidents.ts`: `draftIncident(overrides)`.

- [ ] **Step 1: Write the tests first**

The contract suite describes what *any* repository must do. The in-memory twin is the first implementation to satisfy it.

- [ ] **Step 2: Create `api/test/helpers/incidents.ts`**

```ts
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
```

- [ ] **Step 3: Create `api/test/db/repository.contract.ts`**

```ts
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DuplicateKeyError, type Repository } from "../../src/db/repository.js";
import type { Device, EscalationPolicy, Membership } from "../../src/db/types.js";
import { draftIncident } from "../helpers/incidents.js";

export interface RepositoryHandle {
  repo: Repository;
  cleanup?: () => Promise<void>;
}

const device: Device = {
  device_id: "wristband-001",
  person_id: "person_seu_jose",
  token_hash: "hash",
};

const policy: EscalationPolicy = {
  person_id: "person_seu_jose",
  triage_wait_s: 30,
  failure_retry_s: 10,
  samu_guidance_after_s: 120,
  steps: [{ order: 1, caregiver_id: "cg_maria", channel: "whatsapp_message", wait_s: 120 }],
};

/** The behaviour every Repository implementation must have. */
export function repositoryContract(name: string, make: () => Promise<RepositoryHandle>): void {
  describe(`Repository contract: ${name}`, () => {
    let repo: Repository;
    let cleanup: (() => Promise<void>) | undefined;

    beforeEach(async () => {
      const handle = await make();
      repo = handle.repo;
      cleanup = handle.cleanup;
    });

    afterEach(async () => {
      await cleanup?.();
    });

    it("stores and reads people and caregivers", async () => {
      await repo.upsertPerson({ person_id: "p1", display_name: "Seu José", age: 78 });
      await repo.upsertCaregiver({ caregiver_id: "cg1", name: "Maria", phone: "+55 00 00000-0001" });
      expect(await repo.getPerson("p1")).toMatchObject({ display_name: "Seu José", age: 78 });
      expect(await repo.getCaregiver("cg1")).toMatchObject({ name: "Maria" });
      expect(await repo.getPerson("nope")).toBeUndefined();
    });

    it("upserts replace the previous value", async () => {
      await repo.upsertPerson({ person_id: "p1", display_name: "Antes" });
      await repo.upsertPerson({ person_id: "p1", display_name: "Depois" });
      expect((await repo.getPerson("p1"))?.display_name).toBe("Depois");
    });

    it("lists the memberships of one person", async () => {
      const base: Membership = {
        person_id: "p1",
        caregiver_id: "cg1",
        label: "filha",
        kind: "family",
        role: "owner",
        channels: ["whatsapp_message"],
        accepts_ai_calls: false,
      };
      await repo.upsertMembership(base);
      await repo.upsertMembership({ ...base, caregiver_id: "cg2", label: "vizinho", kind: "neighbor" });
      await repo.upsertMembership({ ...base, person_id: "p2" });
      const list = await repo.listMemberships("p1");
      expect(list.map((m) => m.caregiver_id).sort()).toEqual(["cg1", "cg2"]);
    });

    it("merges device status patches and keeps other fields", async () => {
      await repo.upsertDevice(device);
      const seen = new Date("2026-11-19T12:00:00.000Z");
      const updated = await repo.updateDeviceStatus("wristband-001", { last_seen_at: seen, battery: 78 });
      expect(updated).toMatchObject({ battery: 78, person_id: "person_seu_jose" });
      expect(updated?.last_seen_at).toEqual(seen);
      const again = await repo.updateDeviceStatus("wristband-001", { wifi_rssi: -60 });
      expect(again).toMatchObject({ battery: 78, wifi_rssi: -60 });
      expect(await repo.updateDeviceStatus("unknown", { battery: 1 })).toBeUndefined();
    });

    it("lists the devices of one person", async () => {
      await repo.upsertDevice(device);
      await repo.upsertDevice({ ...device, device_id: "wristband-002" });
      await repo.upsertDevice({ ...device, device_id: "wristband-003", person_id: "other" });
      const list = await repo.listDevicesByPerson("person_seu_jose");
      expect(list.map((d) => d.device_id).sort()).toEqual(["wristband-001", "wristband-002"]);
    });

    it("stores and reads an escalation policy", async () => {
      await repo.upsertPolicy(policy);
      expect(await repo.getPolicy("person_seu_jose")).toEqual(policy);
      expect(await repo.getPolicy("nope")).toBeUndefined();
    });

    it("records each device event once", async () => {
      const record = {
        device_id: "wristband-001",
        event_id: "boot1-1",
        type: "fall_detected",
        received_at: new Date(),
        payload: { impact_g: 8.9 },
      };
      expect(await repo.recordDeviceEvent(record)).toBe(true);
      expect(await repo.recordDeviceEvent(record)).toBe(false);
      expect(await repo.recordDeviceEvent({ ...record, event_id: "boot1-2" })).toBe(true);
      expect(await repo.recordDeviceEvent({ ...record, device_id: "other" })).toBe(true);
    });

    it("creates an incident with an id and version 0, and reads it back", async () => {
      const created = await repo.createIncident(draftIncident());
      expect(created.id).toBeTruthy();
      expect(created.version).toBe(0);
      const byId = await repo.getIncident(created.id);
      expect(byId).toMatchObject({ key: "wristband-001:boot1-1", status: "detected", version: 0 });
      expect(byId?.opened_at).toEqual(new Date("2026-11-19T12:00:00.000Z"));
      expect((await repo.getIncidentByKey("wristband-001:boot1-1"))?.id).toBe(created.id);
      expect(await repo.getIncident("nope")).toBeUndefined();
      expect(await repo.getIncidentByKey("nope")).toBeUndefined();
    });

    it("refuses a second incident with the same key", async () => {
      await repo.createIncident(draftIncident());
      await expect(repo.createIncident(draftIncident())).rejects.toBeInstanceOf(DuplicateKeyError);
    });

    it("finds the latest non-final incident of a device", async () => {
      await repo.createIncident(
        draftIncident({ key: "d:1", status: "cancelled", opened_at: new Date("2026-11-19T10:00:00Z") }),
      );
      const older = await repo.createIncident(
        draftIncident({ key: "d:2", status: "alarm", opened_at: new Date("2026-11-19T11:00:00Z") }),
      );
      const newer = await repo.createIncident(
        draftIncident({ key: "d:3", status: "escalating", opened_at: new Date("2026-11-19T12:00:00Z") }),
      );
      expect((await repo.findLatestNonFinalByDevice("wristband-001"))?.id).toBe(newer.id);
      const open = await repo.findNonFinalByPerson("person_seu_jose");
      expect(open.map((i) => i.id)).toEqual([newer.id, older.id]);
      expect(await repo.findLatestNonFinalByDevice("other-device")).toBeUndefined();
    });

    it("lists a person's incidents newest first, with a status filter and a limit", async () => {
      await repo.createIncident(draftIncident({ key: "d:1", status: "resolved", opened_at: new Date("2026-11-19T10:00:00Z") }));
      await repo.createIncident(draftIncident({ key: "d:2", status: "escalating", opened_at: new Date("2026-11-19T11:00:00Z") }));
      await repo.createIncident(draftIncident({ key: "d:3", status: "dismissed", opened_at: new Date("2026-11-19T12:00:00Z") }));
      await repo.createIncident(draftIncident({ key: "d:4", person_id: "other", opened_at: new Date("2026-11-19T13:00:00Z") }));

      const all = await repo.listIncidentsByPerson("person_seu_jose");
      expect(all.map((i) => i.key)).toEqual(["d:3", "d:2", "d:1"]);
      const open = await repo.listIncidentsByPerson("person_seu_jose", { status: "open" });
      expect(open.map((i) => i.key)).toEqual(["d:2"]);
      const one = await repo.listIncidentsByPerson("person_seu_jose", { limit: 1 });
      expect(one.map((i) => i.key)).toEqual(["d:3"]);
    });

    it("lists the escalations that are due", async () => {
      const due = new Date("2026-11-19T12:00:00Z");
      const make = (key: string, status: "escalating" | "acknowledged", next?: Date) =>
        draftIncident({
          key,
          status,
          escalation: { started_at: due, next_due_at: next, steps: [] },
        });
      await repo.createIncident(make("d:due", "escalating", new Date("2026-11-19T11:59:59Z")));
      await repo.createIncident(make("d:exact", "escalating", due));
      await repo.createIncident(make("d:later", "escalating", new Date("2026-11-19T12:00:01Z")));
      await repo.createIncident(make("d:none", "escalating", undefined));
      await repo.createIncident(make("d:ack", "acknowledged", new Date("2026-11-19T11:00:00Z")));
      const found = await repo.listDueEscalations(due);
      expect(found.map((i) => i.key).sort()).toEqual(["d:due", "d:exact"]);
    });

    it("replaceIncident stores the change and bumps the version", async () => {
      const created = await repo.createIncident(draftIncident());
      const stored = await repo.replaceIncident({ ...created, status: "alarm", note: "x" });
      expect(stored).toMatchObject({ status: "alarm", note: "x", version: 1 });
      expect(await repo.getIncident(created.id)).toMatchObject({ status: "alarm", version: 1 });
    });

    it("replaceIncident refuses a stale version", async () => {
      const created = await repo.createIncident(draftIncident());
      await repo.replaceIncident({ ...created, status: "alarm" });
      const stale = await repo.replaceIncident({ ...created, status: "cancelled" });
      expect(stale).toBeUndefined();
      expect((await repo.getIncident(created.id))?.status).toBe("alarm");
    });

    it("keeps dates and nested data through a round trip", async () => {
      const at = new Date("2026-11-19T12:00:05.123Z");
      const created = await repo.createIncident(
        draftIncident({
          sensor_trace: { impact_g: 8.9, checked: { mad_g: 0.009, gyro_median_dps: 3, calm: true } },
          timeline: [{ at, kind: "detected", actor: "device", data: { impact_g: 8.9 } }],
          clip: { clip_id: "clp_1", seconds: 30, received_at: at },
        }),
      );
      const read = await repo.getIncident(created.id);
      expect(read?.timeline[0]?.at).toEqual(at);
      expect(read?.timeline[0]?.data).toEqual({ impact_g: 8.9 });
      expect(read?.sensor_trace.checked?.calm).toBe(true);
      expect(read?.clip?.received_at).toEqual(at);
    });

    it("returns copies: changing a result does not change the stored incident", async () => {
      const created = await repo.createIncident(draftIncident());
      const read = await repo.getIncident(created.id);
      read!.timeline.push({ at: new Date(), kind: "note", actor: "system" });
      expect((await repo.getIncident(created.id))?.timeline).toHaveLength(0);
    });
  });
}
```

- [ ] **Step 4: Create `api/test/db/memory.test.ts`**

```ts
import { InMemoryRepository } from "../../src/db/memory.js";
import { repositoryContract } from "./repository.contract.js";

repositoryContract("in-memory", async () => ({ repo: new InMemoryRepository() }));
```

- [ ] **Step 5: Run (it must FAIL)**

```bash
pnpm --filter @nolie/api exec vitest run test/db/memory.test.ts
```

Expected: FAIL: the test file cannot resolve `../../src/db/memory.js` (and the other `src/db` files).

- [ ] **Step 6: Create `api/src/db/types.ts`**

```ts
// Domain types stored by the Repository (docs/superpowers/specs/2026-11-19-fall-incident-system-design.md, section 5).
// Times are Date objects in the SERVER clock.

export type IncidentType = "fall" | "sos";

export type IncidentStatus =
  | "detected"
  | "alarm"
  | "escalating"
  | "acknowledged"
  | "resolved"
  | "dismissed"
  | "cancelled";

export const FINAL_STATUSES: readonly IncidentStatus[] = ["resolved", "dismissed", "cancelled"];

export function isFinal(status: IncidentStatus): boolean {
  return FINAL_STATUSES.includes(status);
}

export type Resolution = "false_alarm" | "ok_confirmed" | "help_arrived" | "emergency_called";

export type Channel = "whatsapp_message" | "whatsapp_call" | "phone_call";

export type StepStatus =
  | "pending"
  | "sending"
  | "sent"
  | "delivered"
  | "read"
  | "answered"
  | "failed"
  | "skipped";

export type TimelineKind =
  | "detected"
  | "checked"
  | "alarm_started"
  | "cancelled"
  | "confirmed"
  | "sos"
  | "clip_attached"
  | "repeat"
  | "escalation_started"
  | "step_sent"
  | "step_delivered"
  | "step_read"
  | "step_answered"
  | "step_failed"
  | "step_skipped"
  | "acknowledged"
  | "samu_guidance"
  | "resolved"
  | "note";

export interface TimelineEntry {
  at: Date;
  kind: TimelineKind;
  actor: "device" | "system" | "caregiver";
  caregiver_id?: string;
  text?: string;
  data?: Record<string, unknown>;
}

export interface SensorTrace {
  thresholds_version?: string;
  trigger?: "strong" | "free_fall_impact";
  impact_g?: number;
  free_fall_ms?: number;
  detected_device_ms?: number;
  checked?: {
    mad_g: number;
    gyro_median_dps: number;
    calm: boolean;
    checked_device_ms?: number;
  };
}

export interface IncidentClip {
  clip_id: string;
  seconds: number;
  received_at: Date;
}

export interface IncidentLocation {
  source: "phone" | "registered";
  room?: string;
  lat?: number;
  lng?: number;
  accuracy_m?: number;
  captured_at: Date;
  age_s_at_open: number;
}

export interface EscalationStep {
  order: number;
  caregiver_id: string;
  channel: Channel;
  wait_s: number;
  status: StepStatus;
  claimed_at?: Date;
  sent_at?: Date;
  provider_ref?: string;
  detail?: string;
}

export interface Escalation {
  started_at: Date;
  /** Copied from the policy when the escalation starts. */
  failure_retry_s?: number;
  /** Copied from the policy when the escalation starts. */
  samu_guidance_after_s?: number;
  next_due_at?: Date;
  samu_guidance_at?: Date;
  samu_guidance_done?: boolean;
  steps: EscalationStep[];
}

export interface Incident {
  id: string;
  /** `${device_id}:${event_id}` of the fall_detected (or sos) event. Unique. */
  key: string;
  person_id: string;
  device_id: string;
  type: IncidentType;
  status: IncidentStatus;
  /** Optimistic-concurrency counter: starts at 0 and grows by 1 on every stored change. */
  version: number;
  opened_at: Date;
  updated_at: Date;
  closed_at?: Date;
  resolution?: Resolution;
  resolved_by?: string;
  note?: string;
  sensor_trace: SensorTrace;
  clip?: IncidentClip;
  location?: IncidentLocation;
  repeats: { at: Date; impact_g?: number }[];
  timeline: TimelineEntry[];
  escalation?: Escalation;
}

/** What a caller supplies to create an incident (the repository adds `id` and `version`). */
export type NewIncident = Omit<Incident, "id" | "version">;

export interface Person {
  person_id: string;
  display_name: string;
  age?: number;
  phone?: string;
  address?: string;
  rooms?: string[];
}

export interface Caregiver {
  caregiver_id: string;
  name: string;
  phone: string;
}

export type CaregiverKind = "family" | "friend" | "neighbor" | "professional";

export interface Membership {
  person_id: string;
  caregiver_id: string;
  /** Free text: "filha", "vizinho", "enfermeira". */
  label: string;
  kind: CaregiverKind;
  role: "owner" | "caregiver" | "viewer";
  channels: Channel[];
  accepts_ai_calls: boolean;
  consented_at?: Date;
}

export interface Device {
  device_id: string;
  person_id: string;
  token_hash: string;
  last_seen_at?: Date;
  battery?: number;
  wifi_rssi?: number;
  firmware?: string;
  boot_id?: string;
}

export interface PolicyStep {
  order: number;
  caregiver_id: string;
  channel: Channel;
  wait_s: number;
}

export interface EscalationPolicy {
  person_id: string;
  /** Seconds the wristband waits for the person's answer before it counts as "no response". */
  triage_wait_s: number;
  /** Seconds to wait before the next step when a send fails. */
  failure_retry_s: number;
  /** Seconds after the last step before the SAMU 192 guidance is shown. */
  samu_guidance_after_s: number;
  steps: PolicyStep[];
}
```

- [ ] **Step 7: Create `api/src/db/repository.ts`**

```ts
import type {
  Caregiver,
  Device,
  EscalationPolicy,
  Incident,
  Membership,
  NewIncident,
  Person,
} from "./types.js";

export interface DeviceStatusPatch {
  last_seen_at?: Date;
  battery?: number;
  wifi_rssi?: number;
  firmware?: string;
  boot_id?: string;
}

export interface DeviceEventRecord {
  device_id: string;
  event_id: string;
  type: string;
  received_at: Date;
  payload: unknown;
}

export interface ListIncidentsOptions {
  /** "open" = not in a final status. Default "all". */
  status?: "open" | "all";
  /** Default 50. */
  limit?: number;
}

/** Thrown when creating an incident whose `key` already exists. */
export class DuplicateKeyError extends Error {
  constructor(key: string) {
    super(`duplicate key: ${key}`);
    this.name = "DuplicateKeyError";
  }
}

/**
 * Storage for everything the alerts code needs. Two implementations:
 * an in-memory twin (tests, no database) and MongoDB (Mongoose).
 * Both must pass the same contract suite (api/test/db/repository.contract.ts).
 */
export interface Repository {
  upsertPerson(person: Person): Promise<void>;
  getPerson(personId: string): Promise<Person | undefined>;

  upsertCaregiver(caregiver: Caregiver): Promise<void>;
  getCaregiver(caregiverId: string): Promise<Caregiver | undefined>;

  upsertMembership(membership: Membership): Promise<void>;
  listMemberships(personId: string): Promise<Membership[]>;

  upsertDevice(device: Device): Promise<void>;
  getDevice(deviceId: string): Promise<Device | undefined>;
  listDevicesByPerson(personId: string): Promise<Device[]>;
  /** Merges the given fields into the device. Returns the updated device, or undefined if unknown. */
  updateDeviceStatus(deviceId: string, patch: DeviceStatusPatch): Promise<Device | undefined>;

  upsertPolicy(policy: EscalationPolicy): Promise<void>;
  getPolicy(personId: string): Promise<EscalationPolicy | undefined>;

  /** Returns true if this (device_id, event_id) is new, false if it was already recorded. */
  recordDeviceEvent(record: DeviceEventRecord): Promise<boolean>;

  /** Throws DuplicateKeyError if an incident with the same `key` exists. */
  createIncident(draft: NewIncident): Promise<Incident>;
  getIncident(id: string): Promise<Incident | undefined>;
  getIncidentByKey(key: string): Promise<Incident | undefined>;
  /** The most recently opened incident of the device that is not in a final status. */
  findLatestNonFinalByDevice(deviceId: string): Promise<Incident | undefined>;
  findNonFinalByPerson(personId: string): Promise<Incident[]>;
  /** Newest first (by opened_at). */
  listIncidentsByPerson(personId: string, options?: ListIncidentsOptions): Promise<Incident[]>;
  /** Incidents with status "escalating" whose escalation.next_due_at is at or before `now`. */
  listDueEscalations(now: Date): Promise<Incident[]>;

  /**
   * Optimistic concurrency. Stores `next` only if the stored incident still has
   * version `next.version`; the stored copy gets `version + 1` and is returned.
   * Returns undefined when the versions differ (someone else changed it first).
   */
  replaceIncident(next: Incident): Promise<Incident | undefined>;
}
```

- [ ] **Step 8: Create `api/src/db/memory.ts`**

```ts
import { randomUUID } from "node:crypto";
import {
  DuplicateKeyError,
  type DeviceEventRecord,
  type DeviceStatusPatch,
  type ListIncidentsOptions,
  type Repository,
} from "./repository.js";
import {
  isFinal,
  type Caregiver,
  type Device,
  type EscalationPolicy,
  type Incident,
  type Membership,
  type NewIncident,
  type Person,
} from "./types.js";

/** Values are cloned on the way in and out, so callers can never change stored data by accident. */
const copy = <T>(value: T): T => structuredClone(value);

/** The in-memory twin of the MongoDB repository: same behaviour, no database. */
export class InMemoryRepository implements Repository {
  private people = new Map<string, Person>();
  private caregivers = new Map<string, Caregiver>();
  private memberships = new Map<string, Membership>();
  private devices = new Map<string, Device>();
  private policies = new Map<string, EscalationPolicy>();
  private events = new Set<string>();
  private incidents = new Map<string, Incident>();

  async upsertPerson(person: Person): Promise<void> {
    this.people.set(person.person_id, copy(person));
  }

  async getPerson(personId: string): Promise<Person | undefined> {
    return copyOrUndefined(this.people.get(personId));
  }

  async upsertCaregiver(caregiver: Caregiver): Promise<void> {
    this.caregivers.set(caregiver.caregiver_id, copy(caregiver));
  }

  async getCaregiver(caregiverId: string): Promise<Caregiver | undefined> {
    return copyOrUndefined(this.caregivers.get(caregiverId));
  }

  async upsertMembership(membership: Membership): Promise<void> {
    this.memberships.set(`${membership.person_id}:${membership.caregiver_id}`, copy(membership));
  }

  async listMemberships(personId: string): Promise<Membership[]> {
    return [...this.memberships.values()].filter((m) => m.person_id === personId).map(copy);
  }

  async upsertDevice(device: Device): Promise<void> {
    this.devices.set(device.device_id, copy(device));
  }

  async getDevice(deviceId: string): Promise<Device | undefined> {
    return copyOrUndefined(this.devices.get(deviceId));
  }

  async listDevicesByPerson(personId: string): Promise<Device[]> {
    return [...this.devices.values()].filter((d) => d.person_id === personId).map(copy);
  }

  async updateDeviceStatus(deviceId: string, patch: DeviceStatusPatch): Promise<Device | undefined> {
    const device = this.devices.get(deviceId);
    if (!device) return undefined;
    for (const [field, value] of Object.entries(patch)) {
      if (value !== undefined) (device as unknown as Record<string, unknown>)[field] = value;
    }
    return copy(device);
  }

  async upsertPolicy(policy: EscalationPolicy): Promise<void> {
    this.policies.set(policy.person_id, copy(policy));
  }

  async getPolicy(personId: string): Promise<EscalationPolicy | undefined> {
    return copyOrUndefined(this.policies.get(personId));
  }

  async recordDeviceEvent(record: DeviceEventRecord): Promise<boolean> {
    const id = `${record.device_id}:${record.event_id}`;
    if (this.events.has(id)) return false;
    this.events.add(id);
    return true;
  }

  async createIncident(draft: NewIncident): Promise<Incident> {
    for (const existing of this.incidents.values()) {
      if (existing.key === draft.key) throw new DuplicateKeyError(draft.key);
    }
    const incident: Incident = { ...copy(draft), id: randomUUID(), version: 0 };
    this.incidents.set(incident.id, incident);
    return copy(incident);
  }

  async getIncident(id: string): Promise<Incident | undefined> {
    return copyOrUndefined(this.incidents.get(id));
  }

  async getIncidentByKey(key: string): Promise<Incident | undefined> {
    for (const incident of this.incidents.values()) {
      if (incident.key === key) return copy(incident);
    }
    return undefined;
  }

  async findLatestNonFinalByDevice(deviceId: string): Promise<Incident | undefined> {
    const open = [...this.incidents.values()]
      .filter((i) => i.device_id === deviceId && !isFinal(i.status))
      .sort(newestFirst);
    return copyOrUndefined(open[0]);
  }

  async findNonFinalByPerson(personId: string): Promise<Incident[]> {
    return [...this.incidents.values()]
      .filter((i) => i.person_id === personId && !isFinal(i.status))
      .sort(newestFirst)
      .map(copy);
  }

  async listIncidentsByPerson(
    personId: string,
    options: ListIncidentsOptions = {},
  ): Promise<Incident[]> {
    const { status = "all", limit = 50 } = options;
    return [...this.incidents.values()]
      .filter((i) => i.person_id === personId)
      .filter((i) => status === "all" || !isFinal(i.status))
      .sort(newestFirst)
      .slice(0, limit)
      .map(copy);
  }

  async listDueEscalations(now: Date): Promise<Incident[]> {
    return [...this.incidents.values()]
      .filter((i) => i.status === "escalating")
      .filter((i) => i.escalation?.next_due_at && i.escalation.next_due_at.getTime() <= now.getTime())
      .map(copy);
  }

  async replaceIncident(next: Incident): Promise<Incident | undefined> {
    const stored = this.incidents.get(next.id);
    if (!stored || stored.version !== next.version) return undefined;
    const updated: Incident = { ...copy(next), version: next.version + 1 };
    this.incidents.set(updated.id, updated);
    return copy(updated);
  }
}

function copyOrUndefined<T>(value: T | undefined): T | undefined {
  return value === undefined ? undefined : copy(value);
}

function newestFirst(a: Incident, b: Incident): number {
  return b.opened_at.getTime() - a.opened_at.getTime();
}
```

- [ ] **Step 9: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/db/memory.test.ts
```

Expected: **16 tests pass** (the whole contract suite against the in-memory twin).

- [ ] **Step 10: Run**

```bash
pnpm -r typecheck
```

Expected: no output other than the two `tsc --noEmit` lines.

- [ ] **Step 11: Commit**

```bash
git add api/src/db api/test/helpers api/test/db
git commit -m "feat(api): repository interface, domain types and in-memory twin"
```


### Task 3: Seed data (Seu José, three caregivers, the escalation policy)

**Files:**
- Create: `api/src/db/seed.ts`, `api/test/db/seed.test.ts`

**Interfaces:**
Produces: `seedDemoData(repo)`, `DEMO_PERSON_ID` (`person_seu_jose`), `DEMO_DEVICE_ID` (`wristband-001`), `DEMO_CAREGIVERS` (`cg_maria`, `cg_pedro`, `cg_ana`), `DEMO_DEVICE_TOKEN`.

- [ ] **Step 1: Create `api/test/db/seed.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";

describe("seedDemoData", () => {
  it("creates Seu José, his wristband, three caregivers and the policy of the UI", async () => {
    const repo = new InMemoryRepository();
    await seedDemoData(repo);

    expect(await repo.getPerson(DEMO_PERSON_ID)).toMatchObject({ display_name: "Seu José", age: 78 });
    expect(await repo.getDevice(DEMO_DEVICE_ID)).toMatchObject({ person_id: DEMO_PERSON_ID });

    const memberships = await repo.listMemberships(DEMO_PERSON_ID);
    expect(memberships.map((m) => m.label).sort()).toEqual(["filha", "filho", "neta"]);

    const policy = await repo.getPolicy(DEMO_PERSON_ID);
    expect(policy?.steps).toEqual([
      { order: 1, caregiver_id: DEMO_CAREGIVERS.maria, channel: "whatsapp_message", wait_s: 120 },
      { order: 2, caregiver_id: DEMO_CAREGIVERS.pedro, channel: "phone_call", wait_s: 120 },
    ]);
    expect(policy).toMatchObject({ triage_wait_s: 30, failure_retry_s: 10, samu_guidance_after_s: 120 });
  });

  it("every step of the policy points to a caregiver that exists and listed that channel", async () => {
    const repo = new InMemoryRepository();
    await seedDemoData(repo);
    const policy = await repo.getPolicy(DEMO_PERSON_ID);
    const memberships = await repo.listMemberships(DEMO_PERSON_ID);
    for (const step of policy!.steps) {
      expect(await repo.getCaregiver(step.caregiver_id)).toBeDefined();
      const membership = memberships.find((m) => m.caregiver_id === step.caregiver_id);
      expect(membership?.channels).toContain(step.channel);
    }
  });

  it("can run twice without duplicating anything", async () => {
    const repo = new InMemoryRepository();
    await seedDemoData(repo);
    await seedDemoData(repo);
    expect(await repo.listMemberships(DEMO_PERSON_ID)).toHaveLength(3);
  });

  it("stores only a hash of the device token", async () => {
    const repo = new InMemoryRepository();
    await seedDemoData(repo);
    const device = await repo.getDevice(DEMO_DEVICE_ID);
    expect(device?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(device?.token_hash).not.toContain("demo-token");
  });
});
```

- [ ] **Step 2: Run (it must FAIL)**

```bash
pnpm --filter @nolie/api exec vitest run test/db/seed.test.ts
```

Expected: FAIL: cannot resolve `../../src/db/seed.js`.

- [ ] **Step 3: Create `api/src/db/seed.ts`**

```ts
import { createHash } from "node:crypto";
import type { Repository } from "./repository.js";

export const DEMO_PERSON_ID = "person_seu_jose";
export const DEMO_DEVICE_ID = "wristband-001";
export const DEMO_CAREGIVERS = {
  maria: "cg_maria",
  pedro: "cg_pedro",
  ana: "cg_ana",
} as const;

/** Not a secret: the demo device token is only a placeholder until real device authentication exists. */
export const DEMO_DEVICE_TOKEN = "wristband-001-demo-token";

/**
 * Loads the demo data of the Paper UI: Seu José, his wristband, three caregivers
 * and the escalation policy (WhatsApp to Maria, then a call to Pedro, then SAMU guidance).
 * Safe to run many times: everything is an upsert. Phone numbers are fake on purpose.
 */
export async function seedDemoData(repo: Repository): Promise<void> {
  await repo.upsertPerson({
    person_id: DEMO_PERSON_ID,
    display_name: "Seu José",
    age: 78,
    phone: "+55 00 00000-0000",
    rooms: ["sala", "cozinha", "quarto", "banheiro"],
  });

  await repo.upsertCaregiver({ caregiver_id: DEMO_CAREGIVERS.maria, name: "Maria", phone: "+55 00 00000-0001" });
  await repo.upsertCaregiver({ caregiver_id: DEMO_CAREGIVERS.pedro, name: "Pedro", phone: "+55 00 00000-0002" });
  await repo.upsertCaregiver({ caregiver_id: DEMO_CAREGIVERS.ana, name: "Ana", phone: "+55 00 00000-0003" });

  await repo.upsertMembership({
    person_id: DEMO_PERSON_ID,
    caregiver_id: DEMO_CAREGIVERS.maria,
    label: "filha",
    kind: "family",
    role: "owner",
    channels: ["whatsapp_message"],
    accepts_ai_calls: false,
  });
  await repo.upsertMembership({
    person_id: DEMO_PERSON_ID,
    caregiver_id: DEMO_CAREGIVERS.pedro,
    label: "filho",
    kind: "family",
    role: "caregiver",
    channels: ["phone_call", "whatsapp_call"],
    accepts_ai_calls: true,
  });
  await repo.upsertMembership({
    person_id: DEMO_PERSON_ID,
    caregiver_id: DEMO_CAREGIVERS.ana,
    label: "neta",
    kind: "family",
    role: "caregiver",
    channels: ["whatsapp_message"],
    accepts_ai_calls: false,
  });

  await repo.upsertDevice({
    device_id: DEMO_DEVICE_ID,
    person_id: DEMO_PERSON_ID,
    token_hash: createHash("sha256").update(DEMO_DEVICE_TOKEN).digest("hex"),
  });

  await repo.upsertPolicy({
    person_id: DEMO_PERSON_ID,
    triage_wait_s: 30,
    failure_retry_s: 10,
    samu_guidance_after_s: 120,
    steps: [
      { order: 1, caregiver_id: DEMO_CAREGIVERS.maria, channel: "whatsapp_message", wait_s: 120 },
      { order: 2, caregiver_id: DEMO_CAREGIVERS.pedro, channel: "phone_call", wait_s: 120 },
    ],
  });
}
```

- [ ] **Step 4: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/db/seed.test.ts
```

Expected: **4 tests pass**.

- [ ] **Step 5: Commit**

```bash
git add api/src/db/seed.ts api/test/db/seed.test.ts
git commit -m "feat(api): demo seed data"
```


### Task 4: MongoDB models and repository

**Files:**
- Create: `api/src/db/mongo/models.ts`, `api/src/db/mongo/repository.ts`, `api/test/db/mongo.test.ts`

**Interfaces:**
Consumes: `Repository`, `DuplicateKeyError`, the domain types and `repositoryContract` from Task 2.
Produces: `class MongoRepository implements Repository` (needs `mongoose.connect(uri, { ignoreUndefined: true })` first).

- [ ] **Step 1: How the MongoDB tests find a database**

`mongo.test.ts` is skipped unless one of these is set:

- `MONGO_MEMORY=1`: starts a temporary MongoDB with `mongodb-memory-server` (downloads a `mongod` binary on the first run, which can take a minute; no setup).
- `MONGODB_URI=mongodb://127.0.0.1:27017/nolie_test`: uses a real instance. **The test database is dropped**, so never point it at data you want to keep.

- [ ] **Step 2: Create `api/test/db/mongo.test.ts`**

```ts
import { describe } from "vitest";
import mongoose from "mongoose";
import { MongoRepository } from "../../src/db/mongo/repository.js";
import { repositoryContract } from "./repository.contract.js";

// Runs only when a MongoDB is available:
//   MONGODB_URI=mongodb://127.0.0.1:27017/nolie_test   (a real instance; the database is emptied)
//   MONGO_MEMORY=1                                      (downloads a temporary mongod, no setup)
const uri = process.env.MONGODB_URI;
const useMemory = process.env.MONGO_MEMORY === "1";
const enabled = Boolean(uri) || useMemory;

describe.skipIf(!enabled)("MongoDB", () => {
  let stop: (() => Promise<void>) | undefined;

  repositoryContract("mongodb", async () => {
    let connectionUri = uri;
    if (!connectionUri && useMemory) {
      const { MongoMemoryServer } = await import("mongodb-memory-server");
      const server = await MongoMemoryServer.create();
      connectionUri = server.getUri("nolie_test");
      stop = async () => {
        await server.stop();
      };
    }
    await mongoose.connect(connectionUri!, { ignoreUndefined: true });
    await mongoose.connection.dropDatabase();
    await mongoose.syncIndexes();
    return {
      repo: new MongoRepository(),
      cleanup: async () => {
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
        await stop?.();
        stop = undefined;
      },
    };
  });
});
```

- [ ] **Step 3: Run (it must FAIL)**

```bash
pnpm --filter @nolie/api exec vitest run test/db/mongo.test.ts --testTimeout 120000 --hookTimeout 240000
```

Expected: FAIL: cannot resolve `../../src/db/mongo/repository.js`.

- [ ] **Step 4: Create `api/src/db/mongo/models.ts`**

```ts
import mongoose from "mongoose";
import type { Model, Schema as MongooseSchema } from "mongoose";

// mongoose is a CommonJS package: under Node's ESM loader only the default import is reliable,
// so every value is taken from it (a named import such as `models` fails at runtime, while the tests still pass).
const { model, models, Schema } = mongoose;

// Business ids are used as `_id` (strings) so lookups are direct and upserts are simple.
// Nested objects that the app owns are stored as Mixed: the TypeScript types in ../types.ts are the schema.
const options = { versionKey: false, minimize: false } as const;

const personSchema = new Schema({ _id: String, display_name: String, age: Number, phone: String, address: String, rooms: [String] }, options);

const caregiverSchema = new Schema({ _id: String, name: String, phone: String }, options);

const membershipSchema = new Schema(
  {
    _id: String,
    person_id: { type: String, index: true },
    caregiver_id: String,
    label: String,
    kind: String,
    role: String,
    channels: [String],
    accepts_ai_calls: Boolean,
    consented_at: Date,
  },
  options,
);

const deviceSchema = new Schema(
  {
    _id: String,
    person_id: String,
    token_hash: String,
    last_seen_at: Date,
    battery: Number,
    wifi_rssi: Number,
    firmware: String,
    boot_id: String,
  },
  options,
);

const policySchema = new Schema(
  {
    _id: String,
    triage_wait_s: Number,
    failure_retry_s: Number,
    samu_guidance_after_s: Number,
    steps: [Schema.Types.Mixed],
  },
  options,
);

const deviceEventSchema = new Schema(
  { device_id: String, event_id: String, type: String, received_at: Date, payload: Schema.Types.Mixed },
  options,
);
deviceEventSchema.index({ device_id: 1, event_id: 1 }, { unique: true });

const incidentSchema = new Schema(
  {
    _id: String,
    key: { type: String, required: true, unique: true },
    person_id: { type: String, index: true },
    device_id: { type: String, index: true },
    type: String,
    status: String,
    version: { type: Number, required: true },
    opened_at: Date,
    updated_at: Date,
    closed_at: Date,
    resolution: String,
    resolved_by: String,
    note: String,
    sensor_trace: Schema.Types.Mixed,
    clip: Schema.Types.Mixed,
    location: Schema.Types.Mixed,
    repeats: [Schema.Types.Mixed],
    timeline: [Schema.Types.Mixed],
    escalation: Schema.Types.Mixed,
  },
  options,
);
incidentSchema.index({ status: 1, "escalation.next_due_at": 1 });

// `models.X ?? model(...)` keeps this safe when the module is imported twice (watch mode, tests).
function define(name: string, schema: MongooseSchema): Model<any> {
  return (models[name] ?? model(name, schema)) as unknown as Model<any>;
}

export const PersonModel = define("Person", personSchema);
export const CaregiverModel = define("Caregiver", caregiverSchema);
export const MembershipModel = define("Membership", membershipSchema);
export const DeviceModel = define("Device", deviceSchema);
export const PolicyModel = define("EscalationPolicy", policySchema);
export const DeviceEventModel = define("DeviceEvent", deviceEventSchema);
export const IncidentModel = define("Incident", incidentSchema);
```

- [ ] **Step 5: Create `api/src/db/mongo/repository.ts`**

```ts
import { randomUUID } from "node:crypto";
import {
  DuplicateKeyError,
  type DeviceEventRecord,
  type DeviceStatusPatch,
  type ListIncidentsOptions,
  type Repository,
} from "../repository.js";
import type {
  Caregiver,
  Device,
  EscalationPolicy,
  Incident,
  Membership,
  NewIncident,
  Person,
} from "../types.js";
import {
  CaregiverModel,
  DeviceEventModel,
  DeviceModel,
  IncidentModel,
  MembershipModel,
  PersonModel,
  PolicyModel,
} from "./models.js";

const FINAL = ["resolved", "dismissed", "cancelled"];

function isDuplicateKey(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: number }).code === 11000;
}

/** Turns a lean Mongo document into the domain object: `_id` becomes the business id field. */
function fromDoc<T>(doc: Record<string, any> | null | undefined, idField: string): T | undefined {
  if (!doc) return undefined;
  const { _id, ...rest } = doc;
  return { [idField]: _id, ...rest } as T;
}

function toDoc(value: object, id: string): Record<string, unknown> {
  return { _id: id, ...value };
}

function incidentFromDoc(doc: Record<string, any> | null | undefined): Incident | undefined {
  return fromDoc<Incident>(doc, "id");
}

/** MongoDB implementation. Connect with mongoose.connect(uri, { ignoreUndefined: true }) first. */
export class MongoRepository implements Repository {
  async upsertPerson(person: Person): Promise<void> {
    await PersonModel.replaceOne({ _id: person.person_id }, toDoc(withoutField(person, "person_id"), person.person_id), { upsert: true });
  }

  async getPerson(personId: string): Promise<Person | undefined> {
    return fromDoc<Person>(await PersonModel.findById(personId).lean(), "person_id");
  }

  async upsertCaregiver(caregiver: Caregiver): Promise<void> {
    await CaregiverModel.replaceOne({ _id: caregiver.caregiver_id }, toDoc(withoutField(caregiver, "caregiver_id"), caregiver.caregiver_id), { upsert: true });
  }

  async getCaregiver(caregiverId: string): Promise<Caregiver | undefined> {
    return fromDoc<Caregiver>(await CaregiverModel.findById(caregiverId).lean(), "caregiver_id");
  }

  async upsertMembership(membership: Membership): Promise<void> {
    const id = `${membership.person_id}:${membership.caregiver_id}`;
    await MembershipModel.replaceOne({ _id: id }, toDoc(membership, id), { upsert: true });
  }

  async listMemberships(personId: string): Promise<Membership[]> {
    const docs = await MembershipModel.find({ person_id: personId }).lean();
    return docs.map((doc: Record<string, any>) => {
      const { _id, ...rest } = doc;
      return rest as Membership;
    });
  }

  async upsertDevice(device: Device): Promise<void> {
    await DeviceModel.replaceOne({ _id: device.device_id }, toDoc(withoutField(device, "device_id"), device.device_id), { upsert: true });
  }

  async getDevice(deviceId: string): Promise<Device | undefined> {
    return fromDoc<Device>(await DeviceModel.findById(deviceId).lean(), "device_id");
  }

  async listDevicesByPerson(personId: string): Promise<Device[]> {
    const docs = await DeviceModel.find({ person_id: personId }).lean();
    return docs.map((doc: Record<string, any>) => fromDoc<Device>(doc, "device_id")!);
  }

  async updateDeviceStatus(deviceId: string, patch: DeviceStatusPatch): Promise<Device | undefined> {
    const fields = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
    const doc = await DeviceModel.findOneAndUpdate({ _id: deviceId }, { $set: fields }, { returnDocument: "after", lean: true });
    return fromDoc<Device>(doc, "device_id");
  }

  async upsertPolicy(policy: EscalationPolicy): Promise<void> {
    await PolicyModel.replaceOne({ _id: policy.person_id }, toDoc(withoutField(policy, "person_id"), policy.person_id), { upsert: true });
  }

  async getPolicy(personId: string): Promise<EscalationPolicy | undefined> {
    return fromDoc<EscalationPolicy>(await PolicyModel.findById(personId).lean(), "person_id");
  }

  async recordDeviceEvent(record: DeviceEventRecord): Promise<boolean> {
    try {
      await DeviceEventModel.create(record);
      return true;
    } catch (error) {
      if (isDuplicateKey(error)) return false;
      throw error;
    }
  }

  async createIncident(draft: NewIncident): Promise<Incident> {
    try {
      const created = await IncidentModel.create({ ...draft, _id: randomUUID(), version: 0 });
      return incidentFromDoc(created.toObject())!;
    } catch (error) {
      if (isDuplicateKey(error)) throw new DuplicateKeyError(draft.key);
      throw error;
    }
  }

  async getIncident(id: string): Promise<Incident | undefined> {
    return incidentFromDoc(await IncidentModel.findById(id).lean());
  }

  async getIncidentByKey(key: string): Promise<Incident | undefined> {
    return incidentFromDoc(await IncidentModel.findOne({ key }).lean());
  }

  async findLatestNonFinalByDevice(deviceId: string): Promise<Incident | undefined> {
    const doc = await IncidentModel.findOne({ device_id: deviceId, status: { $nin: FINAL } })
      .sort({ opened_at: -1 })
      .lean();
    return incidentFromDoc(doc);
  }

  async findNonFinalByPerson(personId: string): Promise<Incident[]> {
    const docs = await IncidentModel.find({ person_id: personId, status: { $nin: FINAL } })
      .sort({ opened_at: -1 })
      .lean();
    return docs.map((doc: Record<string, any>) => incidentFromDoc(doc)!);
  }

  async listIncidentsByPerson(personId: string, options: ListIncidentsOptions = {}): Promise<Incident[]> {
    const { status = "all", limit = 50 } = options;
    const filter: Record<string, unknown> = { person_id: personId };
    if (status === "open") filter.status = { $nin: FINAL };
    const docs = await IncidentModel.find(filter).sort({ opened_at: -1 }).limit(limit).lean();
    return docs.map((doc: Record<string, any>) => incidentFromDoc(doc)!);
  }

  async listDueEscalations(now: Date): Promise<Incident[]> {
    const docs = await IncidentModel.find({
      status: "escalating",
      "escalation.next_due_at": { $lte: now },
    }).lean();
    return docs.map((doc: Record<string, any>) => incidentFromDoc(doc)!);
  }

  async replaceIncident(next: Incident): Promise<Incident | undefined> {
    const { id, ...fields } = next;
    const doc = await IncidentModel.findOneAndUpdate(
      { _id: id, version: next.version },
      { $set: { ...fields, version: next.version + 1 } },
      { returnDocument: "after", lean: true },
    );
    return incidentFromDoc(doc);
  }
}

function withoutField<T extends object>(value: T, field: string): Record<string, unknown> {
  const { [field]: _removed, ...rest } = value as Record<string, unknown>;
  return rest;
}
```

- [ ] **Step 6: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/db/mongo.test.ts --testTimeout 120000 --hookTimeout 240000
```

Expected: **16 tests pass**: the same contract suite, now against MongoDB. (Without `MONGO_MEMORY` or `MONGODB_URI` they are reported as skipped.)

- [ ] **Step 7: Run**

```bash
pnpm -r typecheck
```

Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add api/src/db/mongo api/test/db/mongo.test.ts
git commit -m "feat(api): MongoDB repository passing the shared contract suite"
```


### Task 5: Wire the repository into the server, plus the seed script

**Files:**
- Create: `api/src/db/factory.ts`, `api/src/scripts/seed.ts`, `api/test/app-repository.test.ts`
- Modify: `api/src/config.ts`, `api/src/app.ts`, `api/src/server.ts`, `api/package.json`

**Interfaces:**
Consumes: `Repository`, `InMemoryRepository`, `MongoRepository`, `seedDemoData`.
Produces: `createRepository(mongoUri?)` returning `{ repo, kind, close }`; `buildApp({ repository })` decorating the app with `app.repository`; env var `MONGODB_URI`; script `pnpm --filter @nolie/api seed`.

- [ ] **Step 1: Create `api/test/app-repository.test.ts`**

```ts
import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { createRepository } from "../src/db/factory.js";
import { InMemoryRepository } from "../src/db/memory.js";

let app: FastifyInstance;

afterEach(async () => {
  await app.close();
});

describe("repository wiring", () => {
  it("uses the repository it is given", async () => {
    const repo = new InMemoryRepository();
    app = await buildApp({ repository: repo });
    expect(app.repository).toBe(repo);
  });

  it("falls back to an empty in-memory repository", async () => {
    app = await buildApp();
    expect(app.repository).toBeInstanceOf(InMemoryRepository);
  });
});

describe("createRepository", () => {
  it("returns the in-memory repository when there is no MongoDB URI", async () => {
    const handle = await createRepository(undefined);
    expect(handle.kind).toBe("memory");
    expect(handle.repo).toBeInstanceOf(InMemoryRepository);
    await handle.close();
  });
});
```

- [ ] **Step 2: Run (it must FAIL)**

```bash
pnpm --filter @nolie/api exec vitest run test/app-repository.test.ts
```

Expected: FAIL: `app.repository` is undefined and `src/db/factory.js` is missing.

- [ ] **Step 3: Create `api/src/db/factory.ts`**

```ts
import mongoose from "mongoose";
import { InMemoryRepository } from "./memory.js";
import { MongoRepository } from "./mongo/repository.js";
import type { Repository } from "./repository.js";

export interface RepositoryHandle {
  repo: Repository;
  /** "mongodb" when a URI was given, otherwise "memory". */
  kind: "mongodb" | "memory";
  close: () => Promise<void>;
}

/** MongoDB when `mongoUri` is set, otherwise the in-memory twin (data is lost on restart). */
export async function createRepository(mongoUri?: string): Promise<RepositoryHandle> {
  if (!mongoUri) {
    return { repo: new InMemoryRepository(), kind: "memory", close: async () => {} };
  }
  await mongoose.connect(mongoUri, { ignoreUndefined: true });
  return {
    repo: new MongoRepository(),
    kind: "mongodb",
    close: async () => {
      await mongoose.disconnect();
    },
  };
}
```

- [ ] **Step 4: Create `api/src/scripts/seed.ts`**

```ts
// Loads the demo data into the configured database: `pnpm --filter @nolie/api seed`.
import { loadConfig } from "../config.js";
import { createRepository } from "../db/factory.js";
import { seedDemoData } from "../db/seed.js";

const config = loadConfig();
const { repo, kind, close } = await createRepository(config.MONGODB_URI);
await seedDemoData(repo);
console.log(`Demo data loaded (${kind}).`);
await close();
```

- [ ] **Step 5: Edit `api/src/config.ts`**

Replace this exact text:

```ts
  /** Folder where the 30 s clips are saved (git-ignored). Empty = memory only. */
```

with:

```ts
  /** MongoDB connection string. Empty = the in-memory repository (data is lost on restart). */
  MONGODB_URI: z.string().min(1).optional(),
  /** Folder where the 30 s clips are saved (git-ignored). Empty = memory only. */
```

- [ ] **Step 6: Edit `api/src/app.ts`**

Replace this exact text:

```ts
import { EventBus } from "./services/bus.js";
```

with:

```ts
import { InMemoryRepository } from "./db/memory.js";
import type { Repository } from "./db/repository.js";
import { EventBus } from "./services/bus.js";
```

- [ ] **Step 7: Edit `api/src/app.ts`**

Replace this exact text:

```ts
export interface AppOptions {
  webOrigin?: string;
  logger?: boolean;
```

with:

```ts
declare module "fastify" {
  interface FastifyInstance {
    repository: Repository;
  }
}

export interface AppOptions {
  webOrigin?: string;
  logger?: boolean;
  /** Storage for incidents and the rest. Defaults to an empty in-memory repository. */
  repository?: Repository;
```

- [ ] **Step 8: Edit `api/src/app.ts`**

Replace this exact text:

```ts
  const bus = new EventBus();
```

with:

```ts
  const bus = new EventBus();
  app.decorate("repository", options.repository ?? new InMemoryRepository());
```

- [ ] **Step 9: Edit `api/src/server.ts`**

Replace this exact text:

```ts
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";

const config = loadConfig();
const app = await buildApp({
  webOrigin: config.WEB_ORIGIN,
  logger: true,
  locationToken: config.LOCATION_TOKEN,
  clipsDir: config.CLIPS_DIR,
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
```

with:

```ts
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createRepository } from "./db/factory.js";
import { seedDemoData } from "./db/seed.js";

const config = loadConfig();
const { repo, kind, close: closeRepository } = await createRepository(config.MONGODB_URI);
await seedDemoData(repo);

const app = await buildApp({
  webOrigin: config.WEB_ORIGIN,
  logger: true,
  locationToken: config.LOCATION_TOKEN,
  clipsDir: config.CLIPS_DIR,
  repository: repo,
});
app.log.info(`storage: ${kind}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void app.close().then(closeRepository).then(() => process.exit(0));
  });
}
```

- [ ] **Step 10: Edit `api/package.json`**

Replace this exact text:

```json
    "start": "tsx src/server.ts",
```

with:

```json
    "start": "tsx src/server.ts",
    "seed": "tsx src/scripts/seed.ts",
```

- [ ] **Step 11: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/app-repository.test.ts
```

Expected: **3 tests pass**.

- [ ] **Step 12: Run**

```bash
pnpm -r typecheck
```

Expected: no errors.

- [ ] **Step 13: Run**

```bash
pnpm --filter @nolie/api seed
```

Expected: prints `Demo data loaded (memory).` (with `MONGODB_URI` set it prints `(mongodb)` and the data is stored there).

- [ ] **Step 14: Run**

```bash
(cd api && PORT=4012 HOST=127.0.0.1 CLIPS_DIR= npx tsx src/server.ts > /tmp/nolie-p1.log 2>&1 &)
sleep 4
curl -s http://127.0.0.1:4012/health
kill $(lsof -ti tcp:4012)
grep -o '"msg":"storage: [a-z]*"' /tmp/nolie-p1.log; rm -f /tmp/nolie-p1.log
```

Expected: prints `{"status":"ok"}` and `"msg":"storage: memory"`. This catches the ESM import problem that the unit tests cannot.

- [ ] **Step 15: Run**

```bash
pnpm --filter @nolie/api exec vitest run --testTimeout 120000 --hookTimeout 240000
```

Expected: **60 tests pass** in total, none skipped.

- [ ] **Step 16: Commit**

```bash
git add api/src api/test/app-repository.test.ts api/package.json
git commit -m "feat(api): repository wiring, MONGODB_URI and seed script"
```
