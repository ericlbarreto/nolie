# P5: Where It Happened (Incident Location) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every new incident records where the person probably is (the phone's last location with its age, or the registered room), and the family's messages say so.

**Architecture:** A `Locator` reads the phone's last known location (already stored by the location route) or the person's first registered room when an incident opens. `describeLocation` turns it into a short speakable text and, for written messages, a map link. The conductor and the WhatsApp adapter use it.

**Tech Stack:** TypeScript, Fastify 5, Vitest. No new dependencies.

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

- P1 to P4 and P7 (tasks 1 to 7) are merged and `pnpm --filter @nolie/api test` passes.

## Notes for whoever runs this

- The wristband has no GPS: the location is where the **phone** last reported, shown with its age, not where the person fell. Readings older than 6 hours are ignored.
- Apply P5, P8 and P6 in that order: their edits to `api/src/app.ts` were tested in that order.

---


### Task 1: Where the person is: find it and describe it

**Files:**
- Create: `api/src/alerts/incident/location.ts`
- Test: `api/test/incident-location-unit.test.ts`

**Interfaces:**
Consumes: `LocationStore` (`api/src/services/locations.ts`), `Repository.getPerson`, `IncidentLocation` (`api/src/db/types.ts`).
Produces:
- `type Locator = (personId, now) => Promise<IncidentLocation | undefined>` and `createLocator({ store, repo })`: the phone's last location with its age when it is at most `PHONE_LOCATION_MAX_AGE_S` (6 h) old, else the person's first registered room, else nothing.
- `describeLocation(location | undefined) => { text, link? }`: `text` is short and speakable (read aloud on calls), `link` is a map link for written messages only.

- [ ] **Step 1: Write the failing test `api/test/incident-location-unit.test.ts`**

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { PHONE_LOCATION_MAX_AGE_S, createLocator, describeLocation } from "../src/alerts/incident/location.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";
import { LocationStore } from "../src/services/locations.js";

const now = new Date("2026-11-21T15:00:00.000Z");
const secondsAgo = (s: number) => new Date(now.getTime() - s * 1000).toISOString();

let store: LocationStore;
let repo: InMemoryRepository;

beforeEach(async () => {
  store = new LocationStore();
  repo = new InMemoryRepository();
  await seedDemoData(repo);
});

describe("createLocator", () => {
  it("uses the phone's last location with its age when it is recent", async () => {
    store.set(DEMO_PERSON_ID, { lat: -23.55, lng: -46.63, accuracy_m: 12, captured_at: secondsAgo(180), received_at: secondsAgo(179) });
    const location = await createLocator({ store, repo })(DEMO_PERSON_ID, now);
    expect(location).toEqual({
      source: "phone",
      lat: -23.55,
      lng: -46.63,
      accuracy_m: 12,
      captured_at: new Date(secondsAgo(180)),
      age_s_at_open: 180,
    });
  });

  it("falls back to the registered place when the phone reading is too old", async () => {
    store.set(DEMO_PERSON_ID, { lat: 1, lng: 2, captured_at: secondsAgo(PHONE_LOCATION_MAX_AGE_S + 60), received_at: secondsAgo(1) });
    expect(await createLocator({ store, repo })(DEMO_PERSON_ID, now)).toEqual({
      source: "registered",
      room: "sala",
      captured_at: now,
      age_s_at_open: 0,
    });
  });

  it("uses the registered place when the phone never reported", async () => {
    expect((await createLocator({ store, repo })(DEMO_PERSON_ID, now))?.source).toBe("registered");
  });

  it("has nothing when there is neither a phone reading nor a room", async () => {
    await repo.upsertPerson({ person_id: "p2", display_name: "Sem cômodos" });
    expect(await createLocator({ store, repo })("p2", now)).toBeUndefined();
    expect(await createLocator({ store, repo })("unknown", now)).toBeUndefined();
  });

  it("ignores a phone reading with an unreadable time", async () => {
    store.set(DEMO_PERSON_ID, { lat: 1, lng: 2, captured_at: "not a date", received_at: secondsAgo(1) });
    expect((await createLocator({ store, repo })(DEMO_PERSON_ID, now))?.source).toBe("registered");
  });
});

describe("describeLocation", () => {
  const phone = (age: number) => ({ source: "phone" as const, lat: -23.55, lng: -46.63, captured_at: now, age_s_at_open: age });

  it("says nothing is known when there is no location", () => {
    expect(describeLocation(undefined)).toEqual({ text: "local desconhecido" });
  });

  it("names a registered room with the right preposition", () => {
    const room = (name: string) => describeLocation({ source: "registered", room: name, captured_at: now, age_s_at_open: 0 }).text;
    expect([room("sala"), room("cozinha"), room("quarto"), room("banheiro"), room("varanda")]).toEqual([
      "na sala",
      "na cozinha",
      "no quarto",
      "no banheiro",
      "em varanda",
    ]);
  });

  it("describes the phone location with its age and a map link, in speakable text", () => {
    expect(describeLocation(phone(20))).toEqual({
      text: "última localização do celular, agora há pouco",
      link: "https://maps.google.com/?q=-23.55,-46.63",
    });
    expect(describeLocation(phone(180)).text).toBe("última localização do celular, há 3 min");
    expect(describeLocation(phone(7200)).text).toBe("última localização do celular, há 2 h");
    expect(describeLocation(phone(180)).text).not.toContain("http");
  });
});
```

- [ ] **Step 2: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/incident-location-unit.test.ts
```

Expected (it must fail first): FAIL: cannot resolve `../src/alerts/incident/location.js`.

- [ ] **Step 3: Create `api/src/alerts/incident/location.ts`**

```ts
import type { Repository } from "../../db/repository.js";
import type { IncidentLocation } from "../../db/types.js";
import type { LocationStore } from "../../services/locations.js";

/** A phone reading older than this is not used: it would mislead more than help. */
export const PHONE_LOCATION_MAX_AGE_S = 6 * 60 * 60;

/** Finds where the person is when an incident opens. */
export type Locator = (personId: string, now: Date) => Promise<IncidentLocation | undefined>;

/**
 * The phone's last known location, with its age, if there is one that is recent enough;
 * otherwise the registered place (the person's first room); otherwise nothing.
 * The wristband has no GPS, so this is where the phone was, not where the person fell.
 */
export function createLocator(deps: { store: LocationStore; repo: Repository }): Locator {
  return async (personId, now) => {
    const phone = deps.store.get(personId);
    if (phone) {
      const capturedAt = new Date(phone.captured_at);
      const age = Math.max(0, Math.round((now.getTime() - capturedAt.getTime()) / 1000));
      if (!Number.isNaN(capturedAt.getTime()) && age <= PHONE_LOCATION_MAX_AGE_S) {
        const location: IncidentLocation = { source: "phone", lat: phone.lat, lng: phone.lng, captured_at: capturedAt, age_s_at_open: age };
        if (phone.accuracy_m !== undefined) location.accuracy_m = phone.accuracy_m;
        return location;
      }
    }
    const room = (await deps.repo.getPerson(personId))?.rooms?.[0];
    return room ? { source: "registered", room, captured_at: now, age_s_at_open: 0 } : undefined;
  };
}

export interface LocationDescription {
  /** Short and speakable: it is read aloud on a phone call. */
  text: string;
  /** A map link, for written messages only. */
  link?: string;
}

const ROOM_PREPOSITION: Record<string, string> = { sala: "na", cozinha: "na", quarto: "no", banheiro: "no" };

function ageText(seconds: number): string {
  if (seconds < 60) return "agora há pouco";
  if (seconds < 3600) return `há ${Math.round(seconds / 60)} min`;
  return `há ${Math.round(seconds / 3600)} h`;
}

/** What the family reads or hears about where it happened. */
export function describeLocation(location: IncidentLocation | undefined): LocationDescription {
  if (!location) return { text: "local desconhecido" };
  if (location.source === "phone" && location.lat !== undefined && location.lng !== undefined) {
    return {
      text: `última localização do celular, ${ageText(location.age_s_at_open)}`,
      link: `https://maps.google.com/?q=${location.lat},${location.lng}`,
    };
  }
  if (location.room) return { text: `${ROOM_PREPOSITION[location.room] ?? "em"} ${location.room}` };
  return { text: "local desconhecido" };
}
```

- [ ] **Step 4: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/incident-location-unit.test.ts
```

Expected: **8 tests pass**.

- [ ] **Step 5: Run**

```bash
pnpm -r typecheck
```

Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add api/src/alerts/incident/location.ts api/test/incident-location-unit.test.ts
git commit -m "feat(api): find and describe where the person is"
```

---

### Task 2: Put the location in every new incident and in the family's messages

**Files:**
- Modify: `api/src/alerts/incident/service.ts`, `api/src/app.ts`, `api/src/alerts/escalation/types.ts`, `api/src/alerts/escalation/conductor.ts`, `api/src/alerts/escalation/providers/whatsapp-message.ts`
- Test: `api/test/incident-location.test.ts`

**Interfaces:**
Consumes: Task 1 (`createLocator`, `describeLocation`, `Locator`); `LocationStore`; the P4 conductor and the P7 WhatsApp adapter.
Produces:
- `IncidentServiceDeps.locate?: Locator`: when a new incident is created the service stores `location` on it (a failing locator is logged and the incident is still created).
- `IncidentContext.locationLink?: string`; `locationText` now comes from `describeLocation`. The WhatsApp message sends the text and then the link in the same parameter; a phone call reads only the text.
- One `LocationStore` shared by the location routes and the service.

- [ ] **Step 1: Write the failing test `api/test/incident-location.test.ts`**

```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { DeviceEvent } from "@nolie/shared";
import { buildApp } from "../src/app.js";
import { createSimulatedAdapters } from "../src/alerts/escalation/adapters/simulated.js";
import { createWhatsAppMessageAdapter } from "../src/alerts/escalation/providers/whatsapp-message.js";
import type { WhatsAppClient } from "../src/alerts/escalation/providers/whatsapp-client.js";
import type { IncidentContext } from "../src/alerts/escalation/types.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";
import type { Incident } from "../src/db/types.js";

const t0 = new Date("2026-11-21T15:00:00.000Z");

const events: DeviceEvent[] = [
  { type: "fall_detected", device_id: DEMO_DEVICE_ID, id: "b1-1", impact_g: 8.9 },
  { type: "fall_checked", device_id: DEMO_DEVICE_ID, id: "b1-2", incident_ref: "b1-1", mad_g: 0.01, gyro_median_dps: 3, calm: true },
  { type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: "b1-3", incident_ref: "b1-1", impact_g: 8.9 },
];

let repo: InMemoryRepository;
let contexts: IncidentContext[];

async function fall(app: FastifyInstance): Promise<Incident> {
  for (const event of events) await app.incidents.handleDeviceEvent(event);
  await app.conductor.tick();
  return (await repo.listIncidentsByPerson(DEMO_PERSON_ID))[0]!;
}

beforeEach(async () => {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  contexts = [];
});

const build = () =>
  buildApp({
    repository: repo,
    clock: () => t0,
    adapters: createSimulatedAdapters({ onSend: (_step, context) => contexts.push(context) }),
  });

describe("the incident knows where it happened", () => {
  it("records the phone's last location, with its age, when a fall opens the incident", async () => {
    const app = await build();
    const posted = await app.inject({
      method: "POST",
      url: `/api/persons/${DEMO_PERSON_ID}/location`,
      payload: { lat: -23.55, lng: -46.63, accuracy_m: 10, captured_at: "2026-11-21T14:57:00.000Z" },
    });
    expect(posted.statusCode).toBe(200);
    const incident = await fall(app);
    expect(incident.location).toMatchObject({ source: "phone", lat: -23.55, lng: -46.63, age_s_at_open: 180 });
    const view = await app.inject({ method: "GET", url: `/api/incidents/${incident.id}` });
    expect(view.json().location).toMatchObject({ source: "phone", age_s_at_open: 180 });
  });

  it("falls back to the registered room when the phone never reported", async () => {
    const app = await build();
    const incident = await fall(app);
    expect(incident.location).toMatchObject({ source: "registered", room: "sala" });
  });

  it("gives the family the place in words, and the link only for written messages", async () => {
    const app = await build();
    await app.inject({
      method: "POST",
      url: `/api/persons/${DEMO_PERSON_ID}/location`,
      payload: { lat: -23.55, lng: -46.63, captured_at: "2026-11-21T14:57:00.000Z" },
    });
    await fall(app);
    expect(contexts[0]!.locationText).toBe("última localização do celular, há 3 min");
    expect(contexts[0]!.locationLink).toBe("https://maps.google.com/?q=-23.55,-46.63");
  });

  it("a later location does not change the place of an incident that is already open", async () => {
    const app = await build();
    const incident = await fall(app);
    await app.inject({ method: "POST", url: `/api/persons/${DEMO_PERSON_ID}/location`, payload: { lat: 9, lng: 9 } });
    expect((await repo.getIncident(incident.id))!.location?.source).toBe("registered");
  });
});

describe("the WhatsApp message carries the link", () => {
  const client = (sent: string[][]): WhatsAppClient => ({
    async sendTemplate(options) {
      sent.push(options.params);
      return { ok: true, id: "wamid.1" };
    },
  });
  const step = { order: 1, caregiver_id: "cg_maria", channel: "whatsapp_message" as const, wait_s: 120, status: "sending" as const };
  const context = (extra: Partial<IncidentContext>): IncidentContext => ({
    incident: { id: "inc-1" } as Incident,
    person: { person_id: "p", display_name: "Seu José" },
    caregiver: { caregiver_id: "cg_maria", name: "Maria", phone: "+5511999990001" },
    membership: {} as IncidentContext["membership"],
    at: t0,
    locationText: "última localização do celular, há 3 min",
    ...extra,
  });

  it("puts the map link after the place", async () => {
    const sent: string[][] = [];
    const adapter = createWhatsAppMessageAdapter({ client: client(sent), template: "queda_detectada" });
    await adapter.send(step, context({ locationLink: "https://maps.google.com/?q=1,2" }));
    expect(sent[0]![1]).toBe("última localização do celular, há 3 min https://maps.google.com/?q=1,2");
  });

  it("sends only the place when there is no link", async () => {
    const sent: string[][] = [];
    const adapter = createWhatsAppMessageAdapter({ client: client(sent), template: "queda_detectada" });
    await adapter.send(step, context({ locationText: "na sala" }));
    expect(sent[0]![1]).toBe("na sala");
  });
});
```

- [ ] **Step 2: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/incident-location.test.ts
```

Expected (it must fail first): FAIL: the incident has no `location`, and the WhatsApp parameter has no link.

- [ ] **Step 3: Edit `api/src/alerts/incident/service.ts`**

Replace this exact text:

```ts
import { toIncidentView } from "./view.js";
```

with:

```ts
import type { Locator } from "./location.js";
import { toIncidentView } from "./view.js";
```

- [ ] **Step 4: Edit `api/src/alerts/incident/service.ts`**

Replace this exact text:

```ts
  clipUrl?: (clipId: string) => string;
  logger?: { warn: (message: string) => void };
}
```

with:

```ts
  clipUrl?: (clipId: string) => string;
  /** Finds where the person is when an incident opens. Default: unknown. */
  locate?: Locator;
  logger?: { warn: (message: string) => void };
}
```

- [ ] **Step 5: Edit `api/src/alerts/incident/service.ts`**

Replace this exact text:

```ts
      try {
        const created = await repo.createIncident(transition.draft);
```

with:

```ts
      const draft = { ...transition.draft };
      const location = await this.locate(device.person_id, now);
      if (location) draft.location = location;
      try {
        const created = await repo.createIncident(draft);
```

- [ ] **Step 6: Edit `api/src/alerts/incident/service.ts`**

Replace this exact text:

```ts
  async attachClip(clip: ClipRef): Promise<void> {
```

with:

```ts
  /** The location is useful, never essential: a failing locator must not stop an alert from being created. */
  private async locate(personId: string, now: Date) {
    try {
      return await this.deps.locate?.(personId, now);
    } catch (error) {
      this.deps.logger?.warn(`locating ${personId} failed: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }

  async attachClip(clip: ClipRef): Promise<void> {
```

- [ ] **Step 7: Edit `api/src/app.ts`**

Replace this exact text:

```ts
import { IncidentService } from "./alerts/incident/service.js";
```

with:

```ts
import { IncidentService } from "./alerts/incident/service.js";
import { createLocator } from "./alerts/incident/location.js";
```

- [ ] **Step 8: Edit `api/src/app.ts`**

Replace this exact text:

```ts
  const clips = new ClipStore(options.clipsDir || undefined);
```

with:

```ts
  const clips = new ClipStore(options.clipsDir || undefined);
  const locations = new LocationStore();
```

- [ ] **Step 9: Edit `api/src/app.ts`**

Replace this exact text:

```ts
    clock: options.clock,
    onEffect: (effect, incident) => conductor.handleEffect(effect, incident),
```

with:

```ts
    clock: options.clock,
    onEffect: (effect, incident) => conductor.handleEffect(effect, incident),
    locate: createLocator({ store: locations, repo: repository }),
```

- [ ] **Step 10: Edit `api/src/app.ts`**

Replace this exact text:

```ts
registerLocationRoutes(app, bus, new LocationStore(), options.locationToken);
```

with:

```ts
registerLocationRoutes(app, bus, locations, options.locationToken);
```

- [ ] **Step 11: Edit `api/src/alerts/escalation/types.ts`**

Replace this exact text:

```ts
  /** For example "na sala" or "local desconhecido". The text the family sees about where it happened. */
  locationText: string;
```

with:

```ts
  /** For example "na sala" or "local desconhecido". Short and speakable: a phone call reads it aloud. */
  locationText: string;
  /** A map link, for written messages only (never read aloud). */
  locationLink?: string;
```

- [ ] **Step 12: Edit `api/src/alerts/escalation/conductor.ts`**

Replace this exact text:

```ts
        locationText: claimed.location?.room ? `na ${claimed.location.room}` : "local desconhecido",
```

with:

```ts
        locationText: place.text,
        locationLink: place.link,
```

- [ ] **Step 13: Edit `api/src/alerts/escalation/conductor.ts`**

Replace this exact text:

```ts
      const context: IncidentContext = {
```

with:

```ts
      const place = describeLocation(claimed.location);
      const context: IncidentContext = {
```

- [ ] **Step 14: Edit `api/src/alerts/escalation/conductor.ts`**

Replace this exact text:

```ts
import { updateIncidentWithRetry } from "../../db/update.js";
```

with:

```ts
import { updateIncidentWithRetry } from "../../db/update.js";
import { describeLocation } from "../incident/location.js";
```

- [ ] **Step 15: Edit `api/src/alerts/escalation/providers/whatsapp-message.ts`**

Replace this exact text:

```ts
        params: [context.person.display_name, context.locationText, clock(context.at)],
```

with:

```ts
        params: [
          context.person.display_name,
          context.locationLink ? `${context.locationText} ${context.locationLink}` : context.locationText,
          clock(context.at),
        ],
```

- [ ] **Step 16: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/incident-location.test.ts
```

Expected: **6 tests pass**.

- [ ] **Step 17: Run**

```bash
pnpm -r typecheck
MONGO_MEMORY=1 pnpm --filter @nolie/api test
```

Expected: no type errors and the whole suite still passes (**253 tests**).

- [ ] **Step 18: Commit**

```bash
git add api/src api/test
git commit -m "feat(api): the incident knows where it happened; the family's messages say where"
```

---
