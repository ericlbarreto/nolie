import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_DEVICE_ID, seedDemoData } from "../src/db/seed.js";

let app: FastifyInstance;
let device: WebSocket;
let frames: { type: string; id?: string }[];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for condition");
    await sleep(10);
  }
}

const acks = () => frames.filter((f) => f.type === "ack").map((f) => f.id);
const sos = (id: string) => JSON.stringify({ type: "sos", id, device_id: DEMO_DEVICE_ID });

beforeEach(async () => {
  const repo = new InMemoryRepository();
  await seedDemoData(repo);
  app = await buildApp({ repository: repo });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  frames = [];
  device = new WebSocket(`ws://127.0.0.1:${address.port}/ws/device`);
  device.on("message", (data) => frames.push(JSON.parse(data.toString())));
  await new Promise((resolve, reject) => {
    device.once("open", resolve);
    device.once("error", reject);
  });
});

afterEach(async () => {
  device.close();
  await app.close();
  vi.restoreAllMocks();
});

describe("wristband ack contract", () => {
  it("acks an event only after handleDeviceEvent has finished", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const spy = vi.spyOn(app.incidents, "handleDeviceEvent").mockImplementation(() => gate);

    device.send(sos("evt_slow"));
    await waitFor(() => spy.mock.calls.length === 1);
    await sleep(100);
    expect(acks()).toEqual([]);

    release();
    await waitFor(() => acks().length === 1);
    expect(acks()).toEqual(["evt_slow"]);
  });

  it("sends no ack when handling throws, and still processes the next message", async () => {
    const real = app.incidents.handleDeviceEvent.bind(app.incidents);
    const spy = vi
      .spyOn(app.incidents, "handleDeviceEvent")
      .mockImplementationOnce(async () => {
        throw new Error("boom");
      })
      .mockImplementation(real);

    device.send(sos("evt_bad"));
    device.send(sos("evt_good"));
    await waitFor(() => acks().length === 1);
    await sleep(50);

    expect(spy).toHaveBeenCalledTimes(2);
    expect(acks()).toEqual(["evt_good"]);
  });

  it("acks a duplicate event both times", async () => {
    device.send(sos("evt_dup"));
    device.send(sos("evt_dup"));
    await waitFor(() => acks().length === 2);
    expect(acks()).toEqual(["evt_dup", "evt_dup"]);
  });

  it("acks a clip only after attachClip has completed", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const spy = vi.spyOn(app.incidents, "attachClip").mockImplementation(() => gate.then(() => undefined));

    const pcm = Buffer.alloc(3200);
    device.send(
      JSON.stringify({
        type: "audio_start",
        device_id: DEMO_DEVICE_ID,
        clip_id: "clp_gate",
        incident_ref: "evt_fall_1",
        sample_rate: 16000,
        bits: 16,
        channels: 1,
        pre_ms: 0,
        post_ms: 100,
      }),
    );
    device.send(pcm);
    device.send(JSON.stringify({ type: "audio_end", clip_id: "clp_gate", bytes: pcm.length }));

    await waitFor(() => spy.mock.calls.length === 1);
    await sleep(100);
    expect(acks()).toEqual([]);

    release();
    await waitFor(() => acks().length === 1);
    expect(acks()).toEqual(["clp_gate"]);
  });
});
