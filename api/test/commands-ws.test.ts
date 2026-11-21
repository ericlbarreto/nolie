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
