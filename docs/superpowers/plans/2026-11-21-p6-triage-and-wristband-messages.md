# P6: The Question on the Wristband, Messages to It, and the Voice Hook Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The wristband asks "Voce esta bem?" with two buttons, the server tells the person on the wristband what is happening, and the clip can be classified by the voice side without ever deciding an alert.

**Architecture:** Stage 2 of the spec. A `CommandBus` sends short commands to the wristband (`show_message`, `ring`) over its WebSocket, with a 60 s expiry and a confirmation. A `VisorNotifier` turns incident updates into messages. A `TriageClassifier` interface (for Mateus) is called on the finished clip and its answer is shown to caregivers as advice. The firmware gains `triage_answer`, `command_ack` and a command parser, tested on the Mac with golden lines the API also checks.

**Tech Stack:** TypeScript, Fastify 5, zod, Vitest; Arduino C++ (M5Unified, WebSockets), Arduino CLI.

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

- P5 and P8 are applied.
- The wristband and the Arduino CLI with the ESP32 core (see `firmware/wristband/README.md`) for Task 5's compile step and for Task 6.

## Notes for whoever runs this

- **`ask_triage` was dropped on purpose:** the wristband asks the question itself when the alarm starts, so it does not depend on the network. Only `show_message` and `ring` exist.
- **The triage answer is advisory:** the clip is complete 30 s after the impact, later than the person's 20 s, and an automatic "he is fine" must not switch off an alert.
- **The screen stays landscape** (the Paper "Visor" is portrait): not changed here.
- **Task 6 was not run** (it needs the wristband). Tasks 1 to 5 were run, including compiling both variants of the sketch, but the layout and the buttons were never seen on the real screen.
- `/ws/device` is still unauthenticated (open decision 5 of `EXECUTION-NOTES.md`).

---


### Task 1: Commands to the wristband: the contract, the bus, and delivery over its connection

**Files:**
- Create: `shared/src/commands.ts`, `api/src/commands/command-bus.ts`
- Modify: `shared/src/index.ts`, `shared/src/events.ts`, `api/src/ws/device.ts`, `api/src/app.ts`, `api/tools/fake-wristband.ts`
- Test: `api/test/command-bus.test.ts`, `api/test/commands-ws.test.ts`

**Interfaces:**
Consumes: `registerDeviceWs`, the fake wristband (`FakeWristband`).
Produces:
- In `@nolie/shared`: `newCommandSchema` / `NewCommand` (`show_message { text, seconds }`, `ring { seconds }`), `serverCommandSchema` / `ServerCommand` (adds `type: "command"`, `id`, `expires_at`), and `commandAckSchema` (`{ type: "command_ack", device_id, id }`, now part of `deviceMessageSchema`). A message text is at most 60 characters with no quotes, backslashes or line breaks.
- `new CommandBus({ clock?, ttlMs?, newId? })` with `enqueue(deviceId, command)`, `attach(deviceId, send)` (returns a detach function), `ack(deviceId, id)` and `pending(deviceId)`. A command is sent at once if the wristband is connected, kept until confirmed, resent on reconnect, and never kept past 60 s (`COMMAND_TTL_MS`). `app.commands` is the bus.
- `/ws/device` connects a socket to a wristband by the first message that carries a `device_id` (any event, or the first heartbeat), flushes what is pending, and treats `command_ack` as a confirmation. This is as unauthenticated as the rest of `/ws/device` (open decision 5 of `EXECUTION-NOTES.md`): whoever claims a `device_id` receives its messages.
- `FakeWristband.commands`: the commands it received (it confirms each one, like the firmware).

- [ ] **Step 1: Write the failing test `api/test/command-bus.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { newCommandSchema, serverCommandSchema, type ServerCommand } from "@nolie/shared";
import { COMMAND_TTL_MS, CommandBus } from "../src/commands/command-bus.js";

let nowMs = Date.parse("2026-11-21T15:00:00.000Z");
let counter = 0;
const bus = () => new CommandBus({ clock: () => new Date(nowMs), newId: () => `cmd_${++counter}` });
const message = { name: "show_message", args: { text: "Avisamos Maria", seconds: 10 } } as const;

describe("CommandBus", () => {
  it("sends a command at once to a connected wristband, with an id and a 60 s expiry", () => {
    const b = bus();
    const received: ServerCommand[] = [];
    b.attach("w1", (c) => received.push(c));
    const sent = b.enqueue("w1", message);
    expect(received).toEqual([sent]);
    expect(serverCommandSchema.parse(sent)).toMatchObject({
      type: "command",
      name: "show_message",
      args: { text: "Avisamos Maria", seconds: 10 },
      expires_at: new Date(nowMs + COMMAND_TTL_MS).toISOString(),
    });
  });

  it("keeps a command for a wristband that is not connected and sends it on connect", () => {
    const b = bus();
    const sent = b.enqueue("w1", message);
    const received: ServerCommand[] = [];
    b.attach("w1", (c) => received.push(c));
    expect(received).toEqual([sent]);
  });

  it("forgets a command once the wristband confirmed it, and says so for an unknown id", () => {
    const b = bus();
    const sent = b.enqueue("w1", message);
    expect(b.ack("w1", sent.id)).toBe(true);
    expect(b.pending("w1")).toEqual([]);
    expect(b.ack("w1", sent.id)).toBe(false);
    expect(b.ack("w2", "nope")).toBe(false);
  });

  it("never sends a command after it expired", () => {
    const b = bus();
    b.enqueue("w1", message);
    nowMs += COMMAND_TTL_MS + 1;
    const received: ServerCommand[] = [];
    b.attach("w1", (c) => received.push(c));
    expect(received).toEqual([]);
    expect(b.pending("w1")).toEqual([]);
  });

  it("keeps wristbands apart, and a detached wristband gets nothing more live", () => {
    const b = bus();
    const one: ServerCommand[] = [];
    const two: ServerCommand[] = [];
    const detach = b.attach("w1", (c) => one.push(c));
    b.attach("w2", (c) => two.push(c));
    b.enqueue("w1", message);
    expect([one.length, two.length]).toEqual([1, 0]);
    detach();
    b.enqueue("w1", message);
    expect(one).toHaveLength(1);
    expect(b.pending("w1")).toHaveLength(2);
  });

  it("keeps the command when sending throws (the socket just closed)", () => {
    const b = bus();
    b.attach("w1", () => {
      throw new Error("closed");
    });
    expect(() => b.enqueue("w1", { name: "ring", args: { seconds: 3 } })).not.toThrow();
    expect(b.pending("w1")).toHaveLength(1);
  });
});

describe("command schemas", () => {
  it("accepts a plain message and a ring", () => {
    expect(newCommandSchema.safeParse(message).success).toBe(true);
    expect(newCommandSchema.safeParse({ name: "ring", args: { seconds: 5 } }).success).toBe(true);
  });
  it("refuses text the wristband could not read: quotes, backslashes, line breaks, too long, empty", () => {
    const text = (t: string) => newCommandSchema.safeParse({ name: "show_message", args: { text: t, seconds: 5 } }).success;
    expect([text('di"z'), text("a\\b"), text("a\nb"), text("x".repeat(61)), text("")]).toEqual([false, false, false, false, false]);
    expect(newCommandSchema.safeParse({ name: "show_message", args: { text: "oi", seconds: 0 } }).success).toBe(false);
    expect(newCommandSchema.safeParse({ name: "ring", args: { seconds: 31 } }).success).toBe(false);
    expect(newCommandSchema.safeParse({ name: "reboot", args: {} }).success).toBe(false);
  });
});
```

- [ ] **Step 2: Write the failing test `api/test/commands-ws.test.ts`**

```ts
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { COMMAND_TTL_MS } from "../src/commands/command-bus.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_DEVICE_ID, seedDemoData } from "../src/db/seed.js";
import { FakeWristband } from "../tools/fake-wristband.js";

let app: FastifyInstance;
let wristband: FakeWristband;
let nowMs: number;
let url: string;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for the condition");
    await sleep(10);
  }
}

beforeEach(async () => {
  const repo = new InMemoryRepository();
  await seedDemoData(repo);
  nowMs = Date.parse("2026-11-21T15:00:00.000Z");
  app = await buildApp({ repository: repo, clock: () => new Date(nowMs) });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  url = `ws://127.0.0.1:${address.port}/ws/device`;
  wristband = new FakeWristband({ url });
});

afterEach(async () => {
  wristband.close();
  await app.close();
});

describe("commands over /ws/device", () => {
  it("reach the wristband once it says who it is, and are removed when it confirms", async () => {
    await wristband.connect();
    await wristband.heartbeat(); // the first message tells the server which wristband this is
    const sent = app.commands.enqueue(DEMO_DEVICE_ID, { name: "show_message", args: { text: "Avisamos Maria", seconds: 10 } });
    await until(() => wristband.commands.length === 1);
    expect(wristband.commands[0]).toEqual({ name: "show_message", args: { text: "Avisamos Maria", seconds: 10 } });
    await until(() => app.commands.pending(DEMO_DEVICE_ID).length === 0);
    expect(app.commands.ack(DEMO_DEVICE_ID, sent.id)).toBe(false);
  });

  it("waiting commands are sent when the wristband connects", async () => {
    app.commands.enqueue(DEMO_DEVICE_ID, { name: "ring", args: { seconds: 3 } });
    await wristband.connect();
    await wristband.heartbeat();
    await until(() => wristband.commands.length === 1);
    expect(wristband.commands[0]!.name).toBe("ring");
  });

  it("a command that expired while the wristband was away is not sent", async () => {
    app.commands.enqueue(DEMO_DEVICE_ID, { name: "ring", args: { seconds: 3 } });
    nowMs += COMMAND_TTL_MS + 1;
    await wristband.connect();
    await wristband.heartbeat();
    await sleep(50);
    expect(wristband.commands).toEqual([]);
  });

  it("does not stop the wristband's events: a fall still becomes an incident", async () => {
    await wristband.connect();
    await wristband.heartbeat();
    await wristband.fall("confirmed");
    const response = await app.inject({ method: "GET", url: "/api/persons/person_seu_jose/incidents" });
    expect(response.json().incidents[0].status).toBe("escalating");
  });
});
```

- [ ] **Step 3: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/command-bus.test.ts test/commands-ws.test.ts
```

Expected (it must fail first): FAIL: cannot resolve `../src/commands/command-bus.js`.

- [ ] **Step 4: Create `shared/src/commands.ts`**

```ts
// Commands the server sends to a wristband, and what it answers. Draft contract (docs/24-api-contract-draft.md, section 3).
// Additive changes only.

import { z } from "zod";

/** The text must be plain: the wristband reads it with a very simple parser and its font has no accents. */
const showMessageArgs = z.object({
  text: z
    .string()
    .min(1)
    .max(60)
    .regex(/^[^"\\\n\r]+$/),
  seconds: z.number().int().min(1).max(60),
});
const ringArgs = z.object({ seconds: z.number().int().min(1).max(30) });

/** What a caller supplies; the bus adds the id and the expiry. */
export const newCommandSchema = z.discriminatedUnion("name", [
  z.object({ name: z.literal("show_message"), args: showMessageArgs }),
  z.object({ name: z.literal("ring"), args: ringArgs }),
]);
export type NewCommand = z.infer<typeof newCommandSchema>;

const envelope = { type: z.literal("command"), id: z.string().min(1), expires_at: z.string().datetime() };

/** What goes over `/ws/device`. A command is valid for 60 s and is never kept longer. */
export const serverCommandSchema = z.discriminatedUnion("name", [
  z.object({ ...envelope, name: z.literal("show_message"), args: showMessageArgs }),
  z.object({ ...envelope, name: z.literal("ring"), args: ringArgs }),
]);
export type ServerCommand = z.infer<typeof serverCommandSchema>;
```

- [ ] **Step 5: Edit `shared/src/index.ts`**

Replace this exact text:

```ts
export * from "./events.js";
```

with:

```ts
export * from "./commands.js";
export * from "./events.js";
```

- [ ] **Step 6: Edit `shared/src/events.ts`**

Replace this exact text:

```ts
export const deviceMessageSchema = z.union([deviceEventSchema, audioStartSchema, audioEndSchema]);
```

with:

```ts
/** The wristband confirms that it received a server command (see commands.ts). */
export const commandAckSchema = z.object({
  type: z.literal("command_ack"),
  device_id: z.string().min(1),
  id: z.string().min(1),
});
export type CommandAck = z.infer<typeof commandAckSchema>;

export const deviceMessageSchema = z.union([deviceEventSchema, audioStartSchema, audioEndSchema, commandAckSchema]);
```

- [ ] **Step 7: Create `api/src/commands/command-bus.ts`**

```ts
import { randomUUID } from "node:crypto";
import type { NewCommand, ServerCommand } from "@nolie/shared";

/** A command is dropped if the wristband has not confirmed it within this time. */
export const COMMAND_TTL_MS = 60_000;

type Sink = (command: ServerCommand) => void;

/**
 * Commands for wristbands (docs/24-api-contract-draft.md, section 3). A command is sent at once if the
 * wristband is connected, kept until the wristband confirms it or it expires, and sent again when the
 * wristband reconnects. Nothing is kept past its expiry: a "who was told" message that is a minute old is noise.
 */
export class CommandBus {
  private pendingByDevice = new Map<string, ServerCommand[]>();
  private sinks = new Map<string, Sink>();

  constructor(private readonly deps: { clock?: () => Date; ttlMs?: number; newId?: () => string } = {}) {}

  private now(): Date {
    return (this.deps.clock ?? (() => new Date()))();
  }

  /** A wristband connected: it gets what is still pending. Returns a function that detaches it. */
  attach(deviceId: string, send: Sink): () => void {
    this.sinks.set(deviceId, send);
    for (const command of this.pending(deviceId)) this.deliver(deviceId, command);
    return () => {
      if (this.sinks.get(deviceId) === send) this.sinks.delete(deviceId);
    };
  }

  enqueue(deviceId: string, command: NewCommand): ServerCommand {
    const ttl = this.deps.ttlMs ?? COMMAND_TTL_MS;
    const full = {
      type: "command",
      id: (this.deps.newId ?? (() => `cmd_${randomUUID().slice(0, 8)}`))(),
      ...command,
      expires_at: new Date(this.now().getTime() + ttl).toISOString(),
    } as ServerCommand;
    this.pendingByDevice.set(deviceId, [...this.pending(deviceId), full]);
    this.deliver(deviceId, full);
    return full;
  }

  /** The wristband confirmed it. Returns false if the id is unknown (already confirmed or expired). */
  ack(deviceId: string, id: string): boolean {
    const before = this.pending(deviceId);
    const after = before.filter((command) => command.id !== id);
    this.pendingByDevice.set(deviceId, after);
    return after.length !== before.length;
  }

  /** Commands not yet confirmed and not expired (expired ones are forgotten here). */
  pending(deviceId: string): ServerCommand[] {
    const now = this.now().getTime();
    const alive = (this.pendingByDevice.get(deviceId) ?? []).filter((command) => Date.parse(command.expires_at) > now);
    this.pendingByDevice.set(deviceId, alive);
    return alive;
  }

  private deliver(deviceId: string, command: ServerCommand): void {
    try {
      this.sinks.get(deviceId)?.(command);
    } catch {
      // The socket closed under us: the command stays pending and goes out when the wristband reconnects.
    }
  }
}
```

- [ ] **Step 8: Edit `api/tools/fake-wristband.ts`**

Replace this exact text:

```ts
  readonly errors: string[] = [];
```

with:

```ts
  readonly errors: string[] = [];
  /** Commands the server sent. Each one is confirmed with `command_ack`, like the firmware does. */
  readonly commands: { name: string; args: Record<string, unknown> }[] = [];
```

- [ ] **Step 9: Edit `api/tools/fake-wristband.ts`**

Replace this exact text:

```ts
      const message = JSON.parse(data.toString()) as { type: string; id?: string; message?: string };
```

with:

```ts
      const message = JSON.parse(data.toString()) as {
        type: string;
        id?: string;
        message?: string;
        name?: string;
        args?: Record<string, unknown>;
      };
```

- [ ] **Step 10: Edit `api/tools/fake-wristband.ts`**

Replace this exact text:

```ts
      } else if (message.type === "error") {
        this.errors.push(message.message ?? "error");
      }
```

with:

```ts
      } else if (message.type === "command" && message.id) {
        this.commands.push({ name: message.name ?? "", args: message.args ?? {} });
        ws.send(JSON.stringify({ type: "command_ack", device_id: this.deviceId, id: message.id }));
      } else if (message.type === "error") {
        this.errors.push(message.message ?? "error");
      }
```

- [ ] **Step 11: Edit `api/src/ws/device.ts`**

Replace this exact text:

```ts
import type { IncidentService } from "../alerts/incident/service.js";
```

with:

```ts
import type { IncidentService } from "../alerts/incident/service.js";
import type { CommandBus } from "../commands/command-bus.js";
```

- [ ] **Step 12: Edit `api/src/ws/device.ts`**

Replace this exact text:

```ts
  incidents: IncidentService,
): void {
```

with:

```ts
  incidents: IncidentService,
  commands: CommandBus,
): void {
```

- [ ] **Step 13: Edit `api/src/ws/device.ts`**

Replace this exact text:

```ts
    async function handle(data: RawData, isBinary: boolean): Promise<void> {
```

with:

```ts
    // The first message that says which wristband this is connects the socket to its commands.
    let detach: (() => void) | undefined;
    let boundDevice: string | undefined;
    const bind = (deviceId: string) => {
      if (boundDevice === deviceId) return;
      detach?.();
      boundDevice = deviceId;
      detach = commands.attach(deviceId, (command) => send(command));
    };

    async function handle(data: RawData, isBinary: boolean): Promise<void> {
```

- [ ] **Step 14: Edit `api/src/ws/device.ts`**

Replace this exact text:

```ts
      const message = parsed.data;

      if (message.type === "audio_start") {
```

with:

```ts
      const message = parsed.data;
      if ("device_id" in message) bind(message.device_id);

      if (message.type === "command_ack") {
        commands.ack(message.device_id, message.id);
        return;
      }

      if (message.type === "audio_start") {
```

- [ ] **Step 15: Edit `api/src/ws/device.ts`**

Replace this exact text:

```ts
    socket.on("close", () => {
      active = undefined; // an unfinished clip is discarded
    });
```

with:

```ts
    socket.on("close", () => {
      active = undefined; // an unfinished clip is discarded
      detach?.();
    });
```

- [ ] **Step 16: Edit `api/src/app.ts`**

Replace this exact text:

```ts
import { IncidentService } from "./alerts/incident/service.js";
```

with:

```ts
import { IncidentService } from "./alerts/incident/service.js";
import { CommandBus } from "./commands/command-bus.js";
```

- [ ] **Step 17: Edit `api/src/app.ts`**

Replace this exact text:

```ts
    conductor: EscalationConductor;
  }
```

with:

```ts
    conductor: EscalationConductor;
    commands: CommandBus;
  }
```

- [ ] **Step 18: Edit `api/src/app.ts`**

Replace this exact text:

```ts
  const bus = new EventBus();
```

with:

```ts
  const bus = new EventBus();
  const commands = new CommandBus({ clock: options.clock });
```

- [ ] **Step 19: Edit `api/src/app.ts`**

Replace this exact text:

```ts
  app.decorate("conductor", conductor);
```

with:

```ts
  app.decorate("conductor", conductor);
  app.decorate("commands", commands);
```

- [ ] **Step 20: Edit `api/src/app.ts`**

Replace this exact text:

```ts
registerDeviceWs(app, bus, clips, incidents);
```

with:

```ts
registerDeviceWs(app, bus, clips, incidents, commands);
```

- [ ] **Step 21: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/command-bus.test.ts test/commands-ws.test.ts
```

Expected: **12 tests pass**.

- [ ] **Step 22: Run**

```bash
pnpm -r typecheck
```

Expected: no errors.

- [ ] **Step 23: Commit**

```bash
git add shared/src api/src api/tools api/test/command-bus.test.ts api/test/commands-ws.test.ts
git commit -m "feat(api): commands to the wristband (show_message, ring) with a 60 s expiry"
```

---

### Task 2: Tell the person what is happening: messages on the wristband

**Files:**
- Create: `api/src/commands/visor.ts`
- Modify: `api/src/routes/dev.ts`, `api/src/app.ts`
- Test: `api/test/visor.test.ts`

**Interfaces:**
Consumes: Task 1 (`CommandBus`), `EventBus`, the `incident_updated` messages (`IncidentView`).
Produces:
- `new VisorNotifier({ bus, commands, repo, seconds? }).start()` (returns a stop function). It sends one `show_message` per new change of an incident: `Avisamos Maria` (message sent), `Ligando para Pedro` (call), `Maria respondeu`, `Pedro viu o alerta`, `Ligue para o SAMU 192`, `Alerta encerrado`. Nothing is said for changes the person caused themselves (cancelling).
- `toDisplayText(text)`: the wristband's font has no accents, so `João` is sent as `Joao`; quotes and backslashes are dropped.
- With `DEV_ENDPOINTS=1`: `POST /api/dev/devices/:deviceId/commands` with a `NewCommand` body, to try the screen by hand.

- [ ] **Step 1: Write the failing test `api/test/visor.test.ts`**

```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { DeviceEvent, ServerCommand } from "@nolie/shared";
import { buildApp } from "../src/app.js";
import { toDisplayText } from "../src/commands/visor.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";

const t0 = Date.parse("2026-11-21T15:00:00.000Z");
let nowMs: number;
let app: FastifyInstance;
let repo: InMemoryRepository;
let shown: string[];

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const texts = () => shown.slice();

async function build(options: { devEndpoints?: boolean } = {}): Promise<void> {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  nowMs = t0;
  shown = [];
  app = await buildApp({ repository: repo, clock: () => new Date(nowMs), devEndpoints: options.devEndpoints });
  app.commands.attach(DEMO_DEVICE_ID, (c: ServerCommand) => {
    if (c.name === "show_message") shown.push(c.args.text);
  });
}

const events: DeviceEvent[] = [
  { type: "fall_detected", device_id: DEMO_DEVICE_ID, id: "b1-1", impact_g: 8.9 },
  { type: "fall_checked", device_id: DEMO_DEVICE_ID, id: "b1-2", incident_ref: "b1-1", mad_g: 0.01, gyro_median_dps: 3, calm: true },
  { type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: "b1-3", incident_ref: "b1-1", impact_g: 8.9 },
];

beforeEach(async () => {
  await build();
});

describe("toDisplayText", () => {
  it("drops accents, quotes and backslashes", () => {
    expect(toDisplayText("João Álvaro")).toBe("Joao Alvaro");
    expect(toDisplayText('di"z\\x')).toBe("diz" + "x");
  });
});

describe("what the person reads on the wristband", () => {
  it("follows the escalation: who was told, who was called, who saw it, and that it ended", async () => {
    for (const event of events) await app.incidents.handleDeviceEvent(event);
    await settle();
    expect(texts()).toEqual([]); // nobody was told yet

    await app.conductor.tick();
    await settle();
    expect(texts()).toEqual(["Avisamos Maria"]);

    nowMs += 121_000;
    await app.conductor.tick();
    await settle();
    expect(texts()).toEqual(["Avisamos Maria", "Ligando para Pedro"]);

    const [incident] = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    await app.incidents.caregiverAction(incident!.id, { type: "ack", caregiver_id: DEMO_CAREGIVERS.pedro });
    await settle();
    expect(texts().at(-1)).toBe("Pedro viu o alerta");

    await app.incidents.caregiverAction(incident!.id, { type: "resolve", caregiver_id: DEMO_CAREGIVERS.pedro, resolution: "help_arrived" });
    await settle();
    expect(texts().at(-1)).toBe("Alerta encerrado");
  });

  it("shows the SAMU guidance", async () => {
    for (const event of events) await app.incidents.handleDeviceEvent(event);
    await app.conductor.tick();
    nowMs += 121_000;
    await app.conductor.tick();
    nowMs += 241_000;
    await app.conductor.tick();
    await settle();
    expect(texts().at(-1)).toBe("Ligue para o SAMU 192");
  });

  it("writes names without accents", async () => {
    await repo.upsertCaregiver({ caregiver_id: DEMO_CAREGIVERS.maria, name: "João", phone: "+5511999990001" });
    for (const event of events) await app.incidents.handleDeviceEvent(event);
    await app.conductor.tick();
    await settle();
    expect(texts()).toEqual(["Avisamos Joao"]);
  });

  it("does not repeat a message when the same change is published twice", async () => {
    for (const event of events) await app.incidents.handleDeviceEvent(event);
    await app.conductor.tick();
    const [incident] = await repo.listIncidentsByPerson(DEMO_PERSON_ID);
    app.incidents.publishIncident(incident!, new Date(nowMs));
    app.incidents.publishIncident(incident!, new Date(nowMs));
    await settle();
    expect(texts()).toEqual(["Avisamos Maria"]);
  });
});

describe("the development route for commands", () => {
  it("sends a command to a wristband, and does not exist without DEV_ENDPOINTS", async () => {
    const body = { name: "show_message", args: { text: "teste", seconds: 5 } };
    const closed = await app.inject({ method: "POST", url: `/api/dev/devices/${DEMO_DEVICE_ID}/commands`, payload: body });
    expect(closed.statusCode).toBe(404);

    await build({ devEndpoints: true });
    const response = await app.inject({ method: "POST", url: `/api/dev/devices/${DEMO_DEVICE_ID}/commands`, payload: body });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ type: "command", name: "show_message" });
    expect(texts()).toEqual(["teste"]);

    const bad = await app.inject({ method: "POST", url: `/api/dev/devices/${DEMO_DEVICE_ID}/commands`, payload: { name: "reboot", args: {} } });
    expect(bad.statusCode).toBe(400);
  });
});
```

- [ ] **Step 2: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/visor.test.ts
```

Expected (it must fail first): FAIL: cannot resolve `../src/commands/visor.js`.

- [ ] **Step 3: Create `api/src/commands/visor.ts`**

```ts
import type { IncidentView } from "@nolie/shared";
import type { Repository } from "../db/repository.js";
import type { EventBus } from "../services/bus.js";
import type { CommandBus } from "./command-bus.js";

/** The wristband's font has no accents: "João" becomes "Joao", and anything else odd is dropped. */
export function toDisplayText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/["\\]/g, "")
    .trim();
}

/** What the person should read on the wristband about the latest change, or nothing. Short, plain, no accents. */
export function visorMessage(incident: IncidentView, nameOf: (caregiverId: string) => string): string | undefined {
  const last = incident.timeline.at(-1);
  if (!last) return undefined;
  const name = last.caregiver_id ? nameOf(last.caregiver_id) : undefined;
  switch (last.kind) {
    case "step_sent": {
      const step = incident.escalation?.steps.find((s) => s.order === last.data?.order);
      if (!step || !name) return undefined;
      return step.channel === "whatsapp_message" ? `Avisamos ${name}` : `Ligando para ${name}`;
    }
    case "step_answered":
      return name ? `${name} respondeu` : "Alguem respondeu";
    case "acknowledged":
      return name ? `${name} viu o alerta` : "Alguem viu o alerta";
    case "samu_guidance":
      return "Ligue para o SAMU 192";
    case "resolved":
      return "Alerta encerrado";
    default:
      return undefined;
  }
}

export interface VisorDeps {
  bus: EventBus;
  commands: CommandBus;
  repo: Repository;
  /** How long the message stays on the screen. Default 10 s. */
  seconds?: number;
}

/**
 * Tells the person, on the wristband, what is happening: who was told, who saw it. It listens to the
 * same incident updates the dashboard gets, and sends one `show_message` per new change.
 */
export class VisorNotifier {
  private lastSeen = new Map<string, string>();

  constructor(private readonly deps: VisorDeps) {}

  /** Starts listening. Returns a function that stops. */
  start(): () => void {
    return this.deps.bus.subscribe((message) => {
      if (message.event.type === "incident_updated") void this.handle(message.event.incident).catch(() => undefined);
    });
  }

  async handle(incident: IncidentView): Promise<void> {
    const last = incident.timeline.at(-1);
    if (!last) return;
    const signature = `${last.at}|${last.kind}|${last.caregiver_id ?? ""}|${JSON.stringify(last.data ?? {})}`;
    if (this.lastSeen.get(incident.id) === signature) return;
    this.lastSeen.set(incident.id, signature);

    const ids = new Set<string>();
    if (last.caregiver_id) ids.add(last.caregiver_id);
    const names = new Map<string, string>();
    for (const id of ids) names.set(id, (await this.deps.repo.getCaregiver(id))?.name ?? id);

    const text = visorMessage(incident, (id) => toDisplayText(names.get(id) ?? id) || "alguem");
    if (!text) return;
    this.deps.commands.enqueue(incident.device_id, {
      name: "show_message",
      args: { text: toDisplayText(text).slice(0, 60), seconds: this.deps.seconds ?? 10 },
    });
  }
}
```

- [ ] **Step 4: Edit `api/src/routes/dev.ts`**

Replace this exact text:

```ts
import { z } from "zod";
```

with:

```ts
import { newCommandSchema } from "@nolie/shared";
import { z } from "zod";
```

- [ ] **Step 5: Edit `api/src/routes/dev.ts`**

Replace this exact text:

```ts
import type { IncidentService } from "../alerts/incident/service.js";
```

with:

```ts
import type { IncidentService } from "../alerts/incident/service.js";
import type { CommandBus } from "../commands/command-bus.js";
```

- [ ] **Step 6: Edit `api/src/routes/dev.ts`**

Replace this exact text:

```ts
  service: IncidentService,
): void {
```

with:

```ts
  service: IncidentService,
  commands: CommandBus,
): void {
```

- [ ] **Step 7: Edit `api/src/routes/dev.ts`**

Replace this exact text:

```ts
    return service.toView(outcome.incident);
  });
}
```

with:

```ts
    return service.toView(outcome.incident);
  });

  // Sends a command to a wristband, to try its screen without an incident.
  app.post<{ Params: { deviceId: string } }>("/api/dev/devices/:deviceId/commands", async (request, reply) => {
    const parsed = newCommandSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid command" });
    return commands.enqueue(request.params.deviceId, parsed.data);
  });
}
```

- [ ] **Step 8: Edit `api/src/app.ts`**

Replace this exact text:

```ts
import { CommandBus } from "./commands/command-bus.js";
```

with:

```ts
import { CommandBus } from "./commands/command-bus.js";
import { VisorNotifier } from "./commands/visor.js";
```

- [ ] **Step 9: Edit `api/src/app.ts`**

Replace this exact text:

```ts
  app.addHook("onClose", async () => {
    conductor.stop();
  });
```

with:

```ts
  const stopVisor = new VisorNotifier({ bus, commands, repo: repository }).start();
  app.addHook("onClose", async () => {
    conductor.stop();
    stopVisor();
  });
```

- [ ] **Step 10: Edit `api/src/app.ts`**

Replace this exact text:

```ts
registerDevRoutes(app, conductor, incidents);
```

with:

```ts
registerDevRoutes(app, conductor, incidents, commands);
```

- [ ] **Step 11: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/visor.test.ts
```

Expected: **6 tests pass**.

- [ ] **Step 12: Run**

```bash
pnpm -r typecheck
```

Expected: no errors.

- [ ] **Step 13: Commit**

```bash
git add api/src api/test/visor.test.ts
git commit -m "feat(api): tell the person on the wristband who was told and who answered"
```

---

### Task 3: The hook for the voice work: triage of the clip (advisory)

**Files:**
- Create: `api/src/triage/classifier.ts`, `api/src/triage/service.ts`
- Modify: `api/src/db/types.ts`, `api/src/db/mongo/models.ts`, `api/src/alerts/incident/view.ts`, `api/src/alerts/incident/service.ts`, `shared/src/incident.ts`, `api/src/ws/device.ts`, `api/src/app.ts`
- Test: `api/test/triage.test.ts`

**Interfaces:**
Consumes: `IncidentService.attachClip`, `updateIncidentWithRetry`, the clip store, Task 1's `registerDeviceWs(..., commands)`.
Produces:
- `interface TriageClassifier { classify({ incident_id, clip }): Promise<TriageResult | undefined> }` with `TriageResult = { verdict: "ok" | "needs_help" | "no_response" | "unclear", transcript?, explanation? }`. **This is what Mateus implements**; `buildApp({ classifier })` turns it on. Without one nothing changes.
- `Incident.triage` (and `IncidentView.triage`), a `triage` timeline entry (`Triagem: pediu ajuda (não é diagnóstico)`), and `TriageService.onClip` (never throws; abandons a classifier after 60 s).
- `IncidentService.attachClip` now returns the incident it attached the clip to.
- **Ruling: the answer is advisory.** The clip is complete 30 s after the impact, later than the person's 20 s to answer, and an automatic "he is fine" must not switch off an alert. So the answer is shown to the caregivers and changes no status. If you want `needs_help` to confirm an alert earlier, that is a separate decision.

- [ ] **Step 1: Write the failing test `api/test/triage.test.ts`**

```ts
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { incidentViewSchema } from "@nolie/shared";
import { buildApp } from "../src/app.js";
import type { TriageClassifier, TriageInput, TriageResult } from "../src/triage/classifier.js";
import { TriageService } from "../src/triage/service.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";
import type { Incident } from "../src/db/types.js";
import { FakeWristband } from "../tools/fake-wristband.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => boolean | Promise<boolean>, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("timed out waiting for the condition");
    await sleep(10);
  }
}

let repo: InMemoryRepository;
let app: FastifyInstance;
let wristband: FakeWristband;
let inputs: TriageInput[];

const incidentOf = async (): Promise<Incident> => (await repo.listIncidentsByPerson(DEMO_PERSON_ID))[0]!;

async function start(classifier: TriageClassifier): Promise<void> {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  inputs = [];
  app = await buildApp({ repository: repo, classifier });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  wristband = new FakeWristband({ url: `ws://127.0.0.1:${address.port}/ws/device` });
  await wristband.connect();
}

const answering = (result: TriageResult | undefined): TriageClassifier => ({
  async classify(input) {
    inputs.push(input);
    return result;
  },
});

afterEach(async () => {
  wristband?.close();
  await app?.close();
});

describe("the clip reaches the classifier", () => {
  it("writes the answer on the incident and in the timeline, and changes no status", async () => {
    await start(answering({ verdict: "needs_help", transcript: "socorro, eu caí", explanation: "Pediu ajuda" }));
    await wristband.fall("confirmed", { clipSeconds: 1 });
    await until(async () => (await incidentOf()).triage !== undefined);

    const incident = await incidentOf();
    expect(incident.status).toBe("escalating"); // advisory: nothing was cancelled or confirmed
    expect(incident.triage).toMatchObject({ verdict: "needs_help", transcript: "socorro, eu caí", explanation: "Pediu ajuda" });
    expect(incident.timeline.find((t) => t.kind === "triage")).toMatchObject({ text: "Triagem: pediu ajuda (não é diagnóstico)" });
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatchObject({ incident_id: incident.id, clip: { sample_rate: 16000, channels: 1, bits: 16 } });
    expect(inputs[0]!.clip.pcm.length).toBe(16000 * 2);

    const view = await app.inject({ method: "GET", url: `/api/incidents/${incident.id}` });
    const parsed = incidentViewSchema.parse(view.json());
    expect(parsed.triage).toMatchObject({ verdict: "needs_help", transcript: "socorro, eu caí" });
  });

  it("an answer of ok does not switch off an alert that is already escalating", async () => {
    await start(answering({ verdict: "ok", explanation: "Disse que estava bem" }));
    await wristband.fall("confirmed", { clipSeconds: 1 });
    await until(async () => (await incidentOf()).triage !== undefined);
    expect((await incidentOf()).status).toBe("escalating");
  });

  it("leaves the incident alone when the classifier has nothing to say", async () => {
    await start(answering(undefined));
    await wristband.fall("confirmed", { clipSeconds: 1 });
    await until(() => inputs.length === 1);
    await sleep(50);
    const incident = await incidentOf();
    expect(incident.triage).toBeUndefined();
    expect(incident.timeline.some((t) => t.kind === "triage")).toBe(false);
  });

  it("an app without a classifier works as before", async () => {
    repo = new InMemoryRepository();
    await seedDemoData(repo);
    app = await buildApp({ repository: repo });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    wristband = new FakeWristband({ url: `ws://127.0.0.1:${address.port}/ws/device` });
    await wristband.connect();
    await wristband.fall("confirmed", { clipSeconds: 1 });
    expect((await incidentOf()).clip).toBeDefined();
  });
});

describe("TriageService on its own", () => {
  const clip = { clip_id: "c1", sample_rate: 16000, channels: 1 as const, bits: 16 as const, pcm: Buffer.alloc(32) };

  async function incidentInRepo() {
    repo = new InMemoryRepository();
    await seedDemoData(repo);
    const base = await buildApp({ repository: repo });
    await base.incidents.handleDeviceEvent({ type: "fall_detected", device_id: DEMO_DEVICE_ID, id: "b1-1", impact_g: 8.9 });
    return (await incidentOf()).id;
  }

  it("does not throw when the classifier throws, and logs it", async () => {
    const id = await incidentInRepo();
    const warnings: string[] = [];
    const service = new TriageService({
      repo,
      classifier: { classify: async () => Promise.reject(new Error("model offline")) },
      publish: () => undefined,
      logger: { warn: (m) => warnings.push(m) },
    });
    await expect(service.onClip(id, clip)).resolves.toBeUndefined();
    expect(warnings[0]).toContain("model offline");
    expect((await incidentOf()).triage).toBeUndefined();
  });

  it("gives up on a classifier that never answers", async () => {
    const id = await incidentInRepo();
    const warnings: string[] = [];
    const service = new TriageService({
      repo,
      classifier: { classify: () => new Promise(() => undefined) },
      publish: () => undefined,
      timeoutMs: 20,
      logger: { warn: (m) => warnings.push(m) },
    });
    await service.onClip(id, clip);
    expect(warnings[0]).toContain("timed out");
  });

  it("publishes the changed incident", async () => {
    const id = await incidentInRepo();
    const published: Incident[] = [];
    const service = new TriageService({
      repo,
      classifier: answering({ verdict: "unclear" }),
      publish: (incident) => published.push(incident),
    });
    await service.onClip(id, clip);
    expect(published).toHaveLength(1);
    expect(published[0]!.triage?.verdict).toBe("unclear");
    expect(published[0]!.timeline.at(-1)!.text).toBe("Triagem: não foi possível entender (não é diagnóstico)");
  });
});
```

- [ ] **Step 2: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/triage.test.ts
```

Expected (it must fail first): FAIL: cannot resolve `../src/triage/classifier.js`.

- [ ] **Step 3: Create `api/src/triage/classifier.ts`**

```ts
import type { Clip } from "../services/clips.js";
import type { TriageVerdict } from "../db/types.js";

export interface TriageInput {
  incident_id: string;
  /** The 30 s recorded from the detection: 16 kHz, 16-bit, mono PCM unless `sample_rate` says otherwise. */
  clip: Pick<Clip, "clip_id" | "sample_rate" | "channels" | "bits" | "pcm">;
}

export interface TriageResult {
  verdict: TriageVerdict;
  /** What the person said, if the classifier transcribes. */
  transcript?: string;
  /** One line on why, for the caregiver. */
  explanation?: string;
}

/**
 * The hook for Mateus's voice work: listen to the clip and say what it means. Return `undefined` when
 * there is nothing to say. It is advisory (see TriageService): it never cancels or confirms an alert.
 */
export interface TriageClassifier {
  classify(input: TriageInput): Promise<TriageResult | undefined>;
}
```

- [ ] **Step 4: Create `api/src/triage/service.ts`**

```ts
import type { Repository } from "../db/repository.js";
import { updateIncidentWithRetry } from "../db/update.js";
import type { Incident, TriageVerdict } from "../db/types.js";
import type { TriageClassifier, TriageInput } from "./classifier.js";

/** The classifier may take a while (speech to text); after this it is abandoned. */
export const TRIAGE_TIMEOUT_MS = 60_000;

const LABEL: Record<TriageVerdict, string> = {
  ok: "Triagem: disse que está bem",
  needs_help: "Triagem: pediu ajuda",
  no_response: "Triagem: sem resposta",
  unclear: "Triagem: não foi possível entender",
};

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export interface TriageServiceDeps {
  repo: Repository;
  classifier: TriageClassifier;
  /** Tells the dashboards the incident changed. */
  publish: (incident: Incident, now: Date) => void;
  clock?: () => Date;
  timeoutMs?: number;
  logger?: { warn: (message: string) => void };
}

/**
 * Runs the classifier on the clip of an incident and writes its answer on the incident (`triage`) and in
 * the timeline. **Advisory only**: the clip is complete 30 s after the impact, later than the 20 s the
 * person has to answer, and an automatic "he is fine" must never switch off an alert. So the answer is
 * shown to the caregivers ("Triagem, não diagnóstico") and changes no status.
 */
export class TriageService {
  constructor(private readonly deps: TriageServiceDeps) {}

  /** Never throws: a classifier that fails or is slow just means there is no triage. */
  async onClip(incidentId: string, clip: TriageInput["clip"]): Promise<void> {
    const { repo, classifier, publish, logger } = this.deps;
    let result;
    try {
      result = await withTimeout(classifier.classify({ incident_id: incidentId, clip }), this.deps.timeoutMs ?? TRIAGE_TIMEOUT_MS);
    } catch (error) {
      logger?.warn(`triage of ${incidentId} failed: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (!result) return;
    const now = (this.deps.clock ?? (() => new Date()))();
    const stored = await updateIncidentWithRetry(repo, incidentId, (current) => {
      const next = structuredClone(current);
      next.triage = { verdict: result.verdict, at: now };
      if (result.transcript) next.triage.transcript = result.transcript;
      if (result.explanation) next.triage.explanation = result.explanation;
      next.updated_at = now;
      next.timeline.push({
        at: now,
        kind: "triage",
        actor: "system",
        text: `${LABEL[result.verdict]} (não é diagnóstico)`,
        data: { verdict: result.verdict },
      });
      return next;
    });
    if (stored) publish(stored, now);
  }
}
```

- [ ] **Step 5: Edit `api/src/db/types.ts`**

Replace this exact text:

```ts
  | "clip_attached"
```

with:

```ts
  | "clip_attached"
  | "triage"
```

- [ ] **Step 6: Edit `api/src/db/types.ts`**

Replace this exact text:

```ts
export interface IncidentLocation {
```

with:

```ts
export type TriageVerdict = "ok" | "needs_help" | "no_response" | "unclear";

/** What the voice side made of the clip. Advisory: it never changes the status. */
export interface IncidentTriage {
  verdict: TriageVerdict;
  transcript?: string;
  explanation?: string;
  at: Date;
}

export interface IncidentLocation {
```

- [ ] **Step 7: Edit `api/src/db/types.ts`**

Replace this exact text:

```ts
  clip?: IncidentClip;
  location?: IncidentLocation;
```

with:

```ts
  clip?: IncidentClip;
  triage?: IncidentTriage;
  location?: IncidentLocation;
```

- [ ] **Step 8: Edit `api/src/db/mongo/models.ts`**

Replace this exact text:

```ts
    clip: Schema.Types.Mixed,
```

with:

```ts
    clip: Schema.Types.Mixed,
    triage: Schema.Types.Mixed,
```

- [ ] **Step 9: Edit `shared/src/incident.ts`**

Replace this exact text:

```ts
  clip: z.object({ clip_id: z.string(), seconds: z.number(), url: z.string(), received_at: iso }).optional(),
```

with:

```ts
  clip: z.object({ clip_id: z.string(), seconds: z.number(), url: z.string(), received_at: iso }).optional(),
  /** What the voice side made of the clip: advisory, "Triagem, não diagnóstico". */
  triage: z
    .object({
      verdict: z.enum(["ok", "needs_help", "no_response", "unclear"]),
      transcript: z.string().optional(),
      explanation: z.string().optional(),
      at: iso,
    })
    .optional(),
```

- [ ] **Step 10: Edit `api/src/alerts/incident/view.ts`**

Replace this exact text:

```ts
    location: incident.location
```

with:

```ts
    triage: incident.triage ? { ...incident.triage, at: iso(incident.triage.at) } : undefined,
    location: incident.location
```

- [ ] **Step 11: Edit `api/src/alerts/incident/service.ts`**

Replace this exact text:

```ts
  async attachClip(clip: ClipRef): Promise<void> {
    const target = await this.findTarget({ device_id: clip.device_id, incident_ref: clip.incident_ref });
    if (!target) return;
```

with:

```ts
  /** Attaches the clip to its incident and returns that incident (or nothing if there is none). */
  async attachClip(clip: ClipRef): Promise<Incident | undefined> {
    const target = await this.findTarget({ device_id: clip.device_id, incident_ref: clip.incident_ref });
    if (!target) return undefined;
```

- [ ] **Step 12: Edit `api/src/alerts/incident/service.ts`**

Replace this exact text:

```ts
    if (stored) this.publishIncident(stored, now);
  }

  async caregiverAction(
```

with:

```ts
    if (stored) this.publishIncident(stored, now);
    return stored;
  }

  async caregiverAction(
```

- [ ] **Step 13: Edit `api/src/ws/device.ts`**

Replace this exact text:

```ts
import type { CommandBus } from "../commands/command-bus.js";
```

with:

```ts
import type { CommandBus } from "../commands/command-bus.js";
import type { TriageService } from "../triage/service.js";
```

- [ ] **Step 14: Edit `api/src/ws/device.ts`**

Replace this exact text:

```ts
  commands: CommandBus,
): void {
```

with:

```ts
  commands: CommandBus,
  triage?: TriageService,
): void {
```

- [ ] **Step 15: Edit `api/src/ws/device.ts`**

Replace this exact text:

```ts
        await incidents.attachClip({
          clip_id: clip.clip_id,
          device_id: clip.device_id,
          incident_ref: clip.incident_ref,
          seconds: clipSeconds(clip),
        });
        send({ type: "ack", id: clip.clip_id });
```

with:

```ts
        const attached = await incidents.attachClip({
          clip_id: clip.clip_id,
          device_id: clip.device_id,
          incident_ref: clip.incident_ref,
          seconds: clipSeconds(clip),
        });
        send({ type: "ack", id: clip.clip_id });
        // Listening to the clip can take long: the wristband already has its ack.
        if (attached) void triage?.onClip(attached.id, clip).catch(() => undefined);
```

- [ ] **Step 16: Edit `api/src/app.ts`**

Replace this exact text:

```ts
import { VisorNotifier } from "./commands/visor.js";
```

with:

```ts
import { VisorNotifier } from "./commands/visor.js";
import type { TriageClassifier } from "./triage/classifier.js";
import { TriageService } from "./triage/service.js";
```

- [ ] **Step 17: Edit `api/src/app.ts`**

Replace this exact text:

```ts
  /** Registers the development-only routes. */
  devEndpoints?: boolean;
```

with:

```ts
  /** Registers the development-only routes. */
  devEndpoints?: boolean;
  /** Listens to the clip of each incident (the hook for the voice work). Without one there is no triage. */
  classifier?: TriageClassifier;
```

- [ ] **Step 18: Edit `api/src/app.ts`**

Replace this exact text:

```ts
  app.decorate("repository", repository);
```

with:

```ts
  const triage = options.classifier
    ? new TriageService({
        repo: repository,
        classifier: options.classifier,
        publish: (incident, now) => incidents.publishIncident(incident, now),
        clock: options.clock,
        logger: { warn: (message) => app.log.warn(message) },
      })
    : undefined;
  app.decorate("repository", repository);
```

- [ ] **Step 19: Edit `api/src/app.ts`**

Replace this exact text:

```ts
registerDeviceWs(app, bus, clips, incidents, commands);
```

with:

```ts
registerDeviceWs(app, bus, clips, incidents, commands, triage);
```

- [ ] **Step 20: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/triage.test.ts
```

Expected: **7 tests pass**.

- [ ] **Step 21: Run**

```bash
pnpm -r typecheck
MONGO_MEMORY=1 pnpm --filter @nolie/api test
```

Expected: no type errors and the whole API suite passes (**298 tests**), including the MongoDB ones.

- [ ] **Step 22: Commit**

```bash
git add shared/src api/src api/test/triage.test.ts
git commit -m "feat(api): triage hook for the clip (advisory), shown on the incident"
```

---

### Task 4: Firmware messages: the answer, the command confirmation, and reading commands

**Files:**
- Modify: `firmware/wristband/protocol.h`, `firmware/wristband/test/protocol_test.cpp`, `firmware/wristband/test/golden/events.jsonl`, `api/test/firmware-golden.test.ts`

**Interfaces:**
Consumes: the stage 1 builders and `detail::` helpers in `protocol.h`; the server's `triage_answer` event (already in the schema and the state machine) and `command_ack` (Task 1).
Produces (all pure C++, tested on the Mac):
- `jsonTriageAnswer(header, incident_ref, ok)`: `triage_answer` with `answer` `ok` ("estou bem") or `help` ("preciso de ajuda"). Empty string for an invalid id, like every builder.
- `jsonCommandAck(device_id, command_id)`.
- `struct ServerCommand { id, name, text, seconds }` and `parseCommand(message, &command)` for `show_message` and `ring`; anything else returns false.
- Three more lines in `test/golden/events.jsonl`, which the API test feeds to the server's schemas, so the wristband and the server cannot drift apart.

- [ ] **Step 1: Edit `firmware/wristband/test/golden/events.jsonl`**

Replace this exact text:

```json
"impact_g":9.99,"trigger":"strong","free_fall_ms":0,"thresholds_version":"v2"}
```

with:

```json
"impact_g":9.99,"trigger":"strong","free_fall_ms":0,"thresholds_version":"v2"}
{"type":"triage_answer","id":"k7f3-7","device_id":"wristband-001","boot_id":"k7f3","seq":7,"device_ms":150000,"incident_ref":"k7f3-1","answer":"ok"}
{"type":"triage_answer","id":"k7f3-8","device_id":"wristband-001","boot_id":"k7f3","seq":8,"device_ms":151000,"incident_ref":"k7f3-1","answer":"help"}
{"type":"command_ack","device_id":"wristband-001","id":"cmd_a1b2c3d4"}
```

- [ ] **Step 2: Edit `firmware/wristband/test/protocol_test.cpp`**

Replace this exact text:

```cpp
  const EventHeader h6 = {"wristband-001", "k7f3", 6, 120000};
```

with:

```cpp
  const EventHeader h6 = {"wristband-001", "k7f3", 6, 120000};
  const EventHeader h7 = {"wristband-001", "k7f3", 7, 150000};
  const EventHeader h8 = {"wristband-001", "k7f3", 8, 151000};
```

- [ ] **Step 3: Edit `firmware/wristband/test/protocol_test.cpp`**

Replace this exact text:

```cpp
      jsonFallDetected(h1, 9.99f, true, 0),
  };
```

with:

```cpp
      jsonFallDetected(h1, 9.99f, true, 0),
      jsonTriageAnswer(h7, ref, true),
      jsonTriageAnswer(h8, ref, false),
      jsonCommandAck("wristband-001", "cmd_a1b2c3d4"),
  };
```

- [ ] **Step 4: Edit `firmware/wristband/test/protocol_test.cpp`**

Replace this exact text:

```cpp
  return report("protocol");
```

with:

```cpp
  // Stage 2: commands from the server.
  ServerCommand cmd;
  CHECK(parseCommand("{\"type\":\"command\",\"id\":\"cmd_a1b2c3d4\",\"name\":\"show_message\",\"args\":{\"text\":\"Avisamos Maria\","
                     "\"seconds\":10},\"expires_at\":\"2026-11-21T15:01:00.000Z\"}",
                     &cmd));
  CHECK(cmd.id == "cmd_a1b2c3d4");
  CHECK(cmd.name == "show_message");
  CHECK(cmd.text == "Avisamos Maria");
  CHECK_EQ(cmd.seconds, 10);
  CHECK(parseCommand("{\"type\":\"command\",\"id\":\"cmd_2\",\"name\":\"ring\",\"args\":{\"seconds\":5},\"expires_at\":\"x\"}", &cmd));
  CHECK(cmd.name == "ring");
  CHECK_EQ(cmd.seconds, 5);
  // Not a command, or a broken one: the wristband must ignore it.
  CHECK(!parseCommand("{\"type\":\"ack\",\"id\":\"k7f3-1\"}", &cmd));
  CHECK(!parseCommand("{\"type\":\"command_ack\",\"device_id\":\"wristband-001\",\"id\":\"cmd_a1b2c3d4\"}", &cmd));
  CHECK(!parseCommand("{\"type\":\"command\",\"id\":\"cmd_3\",\"name\":\"ring\",\"args\":{}}", &cmd));  // no seconds
  CHECK(!parseCommand("{\"type\":\"command\",\"id\":\"cmd_4\",\"name\":\"reboot\",\"args\":{\"seconds\":5}}", &cmd));
  CHECK(!parseCommand("{\"type\":\"command\",\"id\":\"cmd_5\",\"name\":\"show_message\",\"args\":{\"seconds\":5}}", &cmd));  // no text
  CHECK(!parseCommand("{\"type\":\"command\",\"id\":\"bad id\",\"name\":\"ring\",\"args\":{\"seconds\":5}}", &cmd));
  CHECK(!parseCommand("{\"type\":\"command\",\"id\":\"cmd_6\",\"name\":\"show_message\",\"args\":{\"text\":\"" + std::string(61, 'x') +
                      "\",\"seconds\":5}}", &cmd));
  CHECK(!parseCommand("{\"type\":\"command\",\"id\":\"cmd_7\",\"name\":\"ring\",\"args\":{\"seconds\":99999}}", &cmd));  // 5 digits
  CHECK(!parseCommand("not json", &cmd));
  // The acknowledgement and the answer refuse bad ids.
  CHECK(jsonCommandAck("wristband-001", "bad id").empty());
  CHECK(jsonCommandAck("wrist band", "cmd_1").empty());
  CHECK(jsonCommandAck("wristband-001", "").empty());
  CHECK(jsonTriageAnswer(h7, "", true).empty());
  CHECK(jsonTriageAnswer(h7, "bad ref", false).empty());

  return report("protocol");
```

- [ ] **Step 5: Run**

```bash
sh firmware/wristband/test/run.sh
```

Expected (it must fail first): FAIL: `jsonTriageAnswer` and the other new names do not exist (compile error).

- [ ] **Step 6: Edit `firmware/wristband/protocol.h`**

Replace this exact text:

```cpp
#include <stdio.h>
```

with:

```cpp
#include <stdio.h>
#include <stdlib.h>
```

- [ ] **Step 7: Edit `firmware/wristband/protocol.h`**

Replace this exact text:

```cpp

}  // namespace nolie
```

with:

```cpp

/// Stage 2: the person's answer to "Voce esta bem?". `ok` means "estou bem"; otherwise "preciso de ajuda".
inline std::string jsonTriageAnswer(const EventHeader& h, const std::string& incident_ref, bool ok) {
  const std::string head = detail::head("triage_answer", h);
  if (head.empty() || !detail::validId(incident_ref)) return "";
  return head + detail::ref(incident_ref) + (ok ? ",\"answer\":\"ok\"}" : ",\"answer\":\"help\"}");
}

/// Confirms that a server command arrived. Not an event: it has no id of its own and is not resent.
inline std::string jsonCommandAck(const char* device_id, const std::string& command_id) {
  if (!detail::validId(device_id) || !detail::validId(command_id)) return "";
  return std::string("{\"type\":\"command_ack\",\"device_id\":\"") + device_id + "\",\"id\":\"" + command_id + "\"}";
}

/// A command from the server, for example
/// `{"type":"command","id":"cmd_a1b2c3d4","name":"show_message","args":{"text":"Avisamos Maria","seconds":10},"expires_at":"..."}`.
struct ServerCommand {
  std::string id;
  std::string name;  // "show_message" or "ring"
  std::string text;  // show_message only; plain ASCII, no quotes (the server guarantees it)
  int seconds = 0;
};

namespace detail {
/// Reads `"key":"value"` (no escapes: the server never sends quotes or backslashes in these fields).
inline bool stringField(const std::string& message, const char* key, std::string* out) {
  const std::string pattern = std::string("\"") + key + "\":\"";
  size_t start = message.find(pattern);
  if (start == std::string::npos) return false;
  start += pattern.size();
  const size_t end = message.find('"', start);
  if (end == std::string::npos || end == start) return false;
  *out = message.substr(start, end - start);
  return true;
}

/// Reads `"key":123` (up to 4 digits).
inline bool intField(const std::string& message, const char* key, int* out) {
  const std::string pattern = std::string("\"") + key + "\":";
  size_t start = message.find(pattern);
  if (start == std::string::npos) return false;
  start += pattern.size();
  size_t end = start;
  while (end < message.size() && message[end] >= '0' && message[end] <= '9') end++;
  if (end == start || end - start > 4) return false;
  *out = atoi(message.substr(start, end - start).c_str());
  return true;
}
}  // namespace detail

/// Reads a server command. Like `parseAckId` this is a simple substring parser, not general JSON.
/// Returns false for anything that is not a well-formed `show_message` or `ring` command.
inline bool parseCommand(const std::string& message, ServerCommand* out) {
  if (message.find("\"type\":\"command\"") == std::string::npos) return false;
  ServerCommand c;
  if (!detail::stringField(message, "id", &c.id) || !detail::validId(c.id)) return false;
  if (!detail::stringField(message, "name", &c.name)) return false;
  if (!detail::intField(message, "seconds", &c.seconds)) return false;
  if (c.name == "show_message") {
    if (!detail::stringField(message, "text", &c.text) || c.text.size() > 60) return false;
  } else if (c.name != "ring") {
    return false;
  }
  *out = c;
  return true;
}

}  // namespace nolie
```

- [ ] **Step 8: Run**

```bash
sh firmware/wristband/test/run.sh
```

Expected: all host tests passed (`protocol` now has more checks).

- [ ] **Step 9: Edit `api/test/firmware-golden.test.ts`**

Replace this exact text:

```ts
expect(lines.length).toBe(9);
```

with:

```ts
expect(lines.length).toBe(12);
```

- [ ] **Step 10: Edit `api/test/firmware-golden.test.ts`**

Replace this exact text:

```ts
["fall_detected", "fall_checked", "fall_confirmed", "fall_cancelled", "sos", "heartbeat", "audio_start", "audio_end"]
```

with:

```ts
["fall_detected", "fall_checked", "fall_confirmed", "fall_cancelled", "sos", "heartbeat", "audio_start", "audio_end", "triage_answer", "command_ack"]
```

- [ ] **Step 11: Edit `api/test/firmware-golden.test.ts`**

Replace this exact text:

```ts
["fall_checked", "fall_confirmed", "fall_cancelled", "audio_start"]
```

with:

```ts
["fall_checked", "fall_confirmed", "fall_cancelled", "audio_start", "triage_answer"]
```

- [ ] **Step 12: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/firmware-golden.test.ts
```

Expected: **15 tests pass**: the server's schemas accept the three new lines.

- [ ] **Step 13: Commit**

```bash
git add firmware/wristband api/test/firmware-golden.test.ts
git commit -m "feat(firmware): triage_answer, command_ack and the command parser, with golden lines"
```

---

### Task 5: The wristband asks "Voce esta bem?" and shows the server's messages

**Files:**
- Modify: `firmware/wristband/net.h`, `firmware/wristband/net.cpp`, `firmware/wristband/wristband.ino`, `firmware/wristband/README.md`, `docs/24-api-contract-draft.md`

**Interfaces:**
Consumes: Task 4 (`jsonTriageAnswer`, `jsonCommandAck`, `parseCommand`, `ServerCommand`); the stage 1 sketch (`Mode`, `emit`, `beep`, `drawAlarm`, `drawSent`, `drawMonitor`).
Produces:
- `netPopCommand(ServerCommand*)`: the main loop takes the commands the network task received (the task confirms each one with `command_ack` as soon as it arrives, and a full queue drops it).
- The alarm screen asks `Voce esta bem?` (no accents: the font has none) with the 20 s countdown. **A** = `A: estou bem` sends `triage_answer ok` and goes back to monitoring. **B** = `B: preciso de ajuda` sends `triage_answer help` and goes to the sent screen at once (reason `PEDIU AJUDA`). 20 s with no answer still sends `fall_confirmed`, as before. The question is asked locally, so it works with no network.
- A short server message shows at the bottom of the monitor and sent screens for its `seconds`; `ring` beeps. The screen stays landscape.
- This task is checked by compiling both variants of the sketch. **What it looks like and how the buttons feel are only checked on the wristband (Task 6).**

- [ ] **Step 1: Edit `firmware/wristband/net.h`**

Replace this exact text:

```cpp
#include <string>
```

with:

```cpp
#include <string>

#include "protocol.h"
```

- [ ] **Step 2: Edit `firmware/wristband/net.h`**

Replace this exact text:

```cpp
/// Counter that changes whenever the stream is cut:
```

with:

```cpp
/// The next command from the server (a message to show, a ring), if one arrived. Called from the main loop.
/// The network task has already confirmed it with `command_ack`.
bool netPopCommand(ServerCommand* out);

/// Counter that changes whenever the stream is cut:
```

- [ ] **Step 3: Edit `firmware/wristband/net.cpp`**

Replace this exact text:

```cpp
WebSocketsClient ws;
```

with:

```cpp
// A server command, copied into fixed buffers so it can cross the FreeRTOS queue.
struct CommandItem {
  char id[48];
  char name[16];
  char text[64];
  int seconds;
};

WebSocketsClient ws;
```

- [ ] **Step 4: Edit `firmware/wristband/net.cpp`**

Replace this exact text:

```cpp
QueueHandle_t streamQueue;
```

with:

```cpp
QueueHandle_t streamQueue;
QueueHandle_t commandQueue;
```

- [ ] **Step 5: Edit `firmware/wristband/net.cpp`**

Replace this exact text:

```cpp
      } else {
        Serial.printf("ws: server said %s\n", message.c_str());
      }
```

with:

```cpp
      } else {
        ServerCommand command;
        if (parseCommand(message, &command)) {
          const std::string ack = jsonCommandAck(DEVICE_ID, command.id);
          if (!ack.empty()) ws.sendTXT(ack.c_str(), ack.size());  // "received", before the main loop shows it
          CommandItem item = {};
          snprintf(item.id, sizeof(item.id), "%s", command.id.c_str());
          snprintf(item.name, sizeof(item.name), "%s", command.name.c_str());
          snprintf(item.text, sizeof(item.text), "%s", command.text.c_str());
          item.seconds = command.seconds;
          xQueueSend(commandQueue, &item, 0);  // a full queue drops it: it is only a message for the screen
        } else {
          Serial.printf("ws: server said %s\n", message.c_str());
        }
      }
```

- [ ] **Step 6: Edit `firmware/wristband/net.cpp`**

Replace this exact text:

```cpp
  streamQueue = xQueueCreate(kStreamDepth, sizeof(StreamItem));
```

with:

```cpp
  streamQueue = xQueueCreate(kStreamDepth, sizeof(StreamItem));
  commandQueue = xQueueCreate(4, sizeof(CommandItem));
```

- [ ] **Step 7: Edit `firmware/wristband/net.cpp`**

Replace this exact text:

```cpp
bool netConnected() { return connected; }
```

with:

```cpp
bool netConnected() { return connected; }

bool netPopCommand(ServerCommand* out) {
  CommandItem item;
  if (!commandQueue || xQueueReceive(commandQueue, &item, 0) != pdTRUE) return false;
  out->id = item.id;
  out->name = item.name;
  out->text = item.text;
  out->seconds = item.seconds;
  return true;
}
```

- [ ] **Step 8: Edit `firmware/wristband/wristband.ino`**

Replace this exact text:

```cpp
// Buttons: A (front) cancels the alarm; hold A for 1.5 s = SOS. B (right side) simulates a fall.
```

with:

```cpp
// Stage 2 (triage): while the alarm counts down the screen asks "Voce esta bem?": A = "estou bem" (cancels),
// B = "preciso de ajuda" (alerts the family at once). The server can show a short message (who was told) and
// make the wristband beep.
// Buttons in MONITOR: hold A for 1.5 s = SOS; B (right side) simulates a fall.
```

- [ ] **Step 9: Edit `firmware/wristband/wristband.ino`**

Replace this exact text:

```cpp
static char sentReason[12] = "";
```

with:

```cpp
static char sentReason[12] = "";

// A short message from the server (who was told, who answered), shown at the bottom of the screen for a while.
static char visorText[64] = "";
static uint32_t visorUntil = 0;
static uint32_t lastVisorDraw = 0;
```

- [ ] **Step 10: Edit `firmware/wristband/wristband.ino`**

Replace this exact text:

```cpp
  d.setTextSize(2);
  d.setCursor(4, 8);
  d.println("QUEDA DETECTADA");
  d.setTextSize(4);
  d.setCursor(90, 50);
  d.printf("%d", left);
  d.setTextSize(2);
  d.setCursor(4, 105);
  d.println("A: estou bem");
```

with:

```cpp
  d.setTextSize(2);
  d.setCursor(4, 6);
  d.println("Voce esta bem?");
  d.setTextSize(4);
  d.setCursor(90, 34);
  d.printf("%d", left);
  d.setTextSize(2);
  d.setCursor(4, 86);
  d.println("A: estou bem");
  d.setCursor(4, 108);
  d.println("B: preciso de ajuda");
```

- [ ] **Step 11: Edit `firmware/wristband/wristband.ino`**

Replace this exact text:

```cpp
      if (M5.BtnA.wasPressed()) {
        EventHeader h = nextHeader();
        emit(h, jsonFallCancelled(h, incidentRef));
        beep(1200, 150);
        detector.reset();
        setMode(Mode::MONITOR);
      } else if (now - modeSince >= CANCEL_MS) {
```

with:

```cpp
      if (M5.BtnA.wasPressed()) {  // "estou bem"
        EventHeader h = nextHeader();
        emit(h, jsonTriageAnswer(h, incidentRef, true));
        beep(1200, 150);
        detector.reset();
        setMode(Mode::MONITOR);
      } else if (M5.BtnB.wasPressed()) {  // "preciso de ajuda": no need to wait for the countdown
        EventHeader h = nextHeader();
        emit(h, jsonTriageAnswer(h, incidentRef, false));
        snprintf(sentReason, sizeof(sentReason), "PEDIU AJUDA");
        beep(1500, 800);
        setMode(Mode::SENT);
      } else if (now - modeSince >= CANCEL_MS) {
```

- [ ] **Step 12: Edit `firmware/wristband/wristband.ino`**

Replace this exact text:

```cpp
// ---- setup and loop ------------------------------------------------------------------------
```

with:

```cpp
// ---- messages from the server ----------------------------------------------------------------

static void handleCommand(const ServerCommand& c) {
  if (c.name == "show_message") {
    snprintf(visorText, sizeof(visorText), "%s", c.text.c_str());
    visorUntil = millis() + (uint32_t)c.seconds * 1000;
    lastVisorDraw = 0;
  } else if (c.name == "ring") {
    beep(2000, c.seconds * 1000);
  }
}

// The bottom of the screen shows the server's message while it is fresh. The alarm screen clears the whole
// display on its own, so this is drawn on the monitor and sent screens only. The font has no accents.
static void drawServerMessage() {
  if (millis() - lastVisorDraw < 500) return;
  lastVisorDraw = millis();
  auto& d = M5.Display;
  const bool active = visorText[0] != '\0' && (int32_t)(visorUntil - millis()) > 0;
  d.fillRect(0, 84, d.width(), 50, TFT_BLACK);
  if (!active) return;
  d.setTextSize(2);
  d.setTextColor(TFT_CYAN, TFT_BLACK);
  d.setCursor(0, 86);
  d.print(visorText);
}

// ---- setup and loop ------------------------------------------------------------------------
```

- [ ] **Step 13: Edit `firmware/wristband/wristband.ino`**

Replace this exact text:

```cpp
#if ENABLE_SERIAL_SIM
  readSerialCommands();
#endif

  switch (mode) {
```

with:

```cpp
#if ENABLE_SERIAL_SIM
  readSerialCommands();
#endif

  ServerCommand command;
  while (serverOk && netPopCommand(&command)) handleCommand(command);

  switch (mode) {
```

- [ ] **Step 14: Edit `firmware/wristband/wristband.ino`**

Replace this exact text:

```cpp
        else drawMonitor(mag);
```

with:

```cpp
        else {
          drawMonitor(mag);
          drawServerMessage();
        }
```

- [ ] **Step 15: Edit `firmware/wristband/wristband.ino`**

Replace this exact text:

```cpp
      drawSent();
      if (M5.BtnA.wasPressed()) {
```

with:

```cpp
      drawSent();
      drawServerMessage();
      if (M5.BtnA.wasPressed()) {
```

- [ ] **Step 16: Run**

```bash
arduino-cli compile --fqbn esp32:esp32:m5stack_stickc_plus2 firmware/wristband
```

Expected: ends with `Sketch uses ... bytes` and no error.

- [ ] **Step 17: Run**

```bash
arduino-cli compile --fqbn esp32:esp32:m5stack_stickc_plus2 --build-property "compiler.cpp.extra_flags=-DENABLE_SERIAL_SIM=1" firmware/wristband
```

Expected: the serial-simulation variant compiles too.

- [ ] **Step 18: Run**

```bash
sh firmware/wristband/test/run.sh
```

Expected: all host tests still pass.

- [ ] **Step 19: Edit `firmware/wristband/README.md`**

Replace this exact text:

```markdown
## Two switches (`config.h`)
```

with:

```markdown
## Stage 2: the question and the server's messages

When the alarm starts the screen asks "Voce esta bem?" with the 20 s countdown. **A** = "estou bem" (cancels the alert, sent as `triage_answer ok`). **B** = "preciso de ajuda" (alerts the family at once, `triage_answer help`). Doing nothing for 20 s still confirms the fall, as before. The question is asked by the wristband itself, so it works with no network.

The server can send a short message that appears at the bottom of the monitor and sent screens for a few seconds (who was told, who answered) and a `ring` that makes the wristband beep. Each command is confirmed with `command_ack`. Text is plain ASCII: the display font has no accents. The screen stays landscape (240 x 135); the Paper "Visor" is portrait, which is not done.

## Two switches (`config.h`)
```

- [ ] **Step 20: Edit `docs/24-api-contract-draft.md`**

Replace this exact text:

```markdown
## 3. Server → wristband (commands) *[Proposal; ⬜ not implemented]*
```

with:

```markdown
## 3. Server → wristband (commands) *[✅ `show_message` and `ring` (P6); the rest is not planned]*

Implemented in P6: the server sends `{ "type":"command", "id", "name", "args", "expires_at" }`, valid for 60 s, and the wristband answers `{ "type":"command_ack", "device_id", "id" }`. `ask_triage` was dropped: the wristband asks "Você está bem?" by itself when the alarm starts, so the question does not depend on the network. The table below is the original proposal.
```

- [ ] **Step 21: Commit**

```bash
git add firmware/wristband docs/24-api-contract-draft.md
git commit -m "feat(firmware): ask "Voce esta bem?" with two buttons, show the server's messages"
```

---

### Task 6: On the wristband (needs the hardware; not run)

**Files:**
- Nothing to create.

**Interfaces:**
Consumes: Tasks 1 to 5 merged; the wristband on USB; the API running on the Mac. Produces: what the screen and the buttons really do.

- [ ] **Step 1: Flash it and start the API**

```bash
arduino-cli upload -p /dev/cu.usbserial-XXXX --fqbn esp32:esp32:m5stack_stickc_plus2 firmware/wristband
```

```bash
DEV_ENDPOINTS=1 ESCALATION_TIME_SCALE=0.05 PORT=4010 pnpm --filter @nolie/api dev
```

(`secrets.h` must point at the Mac and the port, as before. Port 4000 may be busy.)

- [ ] **Step 2: Try each case**

| Do this | You should see |
|---|---|
| Drop the wristband onto something soft, then leave it | The alarm screen asks `Voce esta bem?`, counts down from 20, shows `A: estou bem` and `B: preciso de ajuda`. After 20 s it goes to the sent screen and the incident becomes `escalating` |
| Drop it again and press **A** | It goes back to monitoring. The incident is `cancelled`, with `Disse que está bem` in the timeline |
| Drop it again and press **B** | At once: `ALERTA ENVIADO`, `Motivo: PEDIU AJUDA`. The incident is `escalating` without waiting for the countdown |
| After the fall, let the escalation run (`ESCALATION_TIME_SCALE=0.05`) | The bottom of the sent screen shows `Avisamos Maria`, then `Ligando para Pedro`, each for about 10 s |
| `curl -X POST http://127.0.0.1:4010/api/dev/devices/wristband-001/commands -H 'content-type: application/json' -d '{"name":"show_message","args":{"text":"Teste de mensagem","seconds":8}}'` while it is monitoring | The text appears at the bottom for 8 s. The API log shows no pending command afterwards (the wristband confirmed it) |
| The same with `{"name":"ring","args":{"seconds":3}}` | A 3 s beep (silent if a clip is recording: see the open decision about the speaker) |

- [ ] **Step 3: What to check by eye, and what is known to be missing**

- Is the text readable at arm's length, and does the countdown fit next to it? The layout was never seen on the screen.
- Does pressing **B** by accident while the wristband moves happen? It is on the right side, where a fall may press it. If it does, make it a long press.
- The Paper "Visor" is portrait (135 x 240). This plan keeps the landscape screen; switching is a separate change.
- The alarm beeps are still silent while a clip records (spike S0 decides). With the screen now asking the question clearly, a screen-only alarm during the recording is more acceptable than before; that decision stays with you.
- Accents (`ã`, `é`) are not drawn by the default font. The texts are written without them on purpose.

---
