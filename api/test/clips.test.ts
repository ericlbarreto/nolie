import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";

let app: FastifyInstance;
let base: string;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function open(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

function nextMessage(ws: WebSocket): Promise<any> {
  return new Promise((resolve) => {
    ws.once("message", (data) => resolve(JSON.parse(data.toString())));
  });
}

const start = (clip_id: string, post_ms = 30000) => ({
  type: "audio_start",
  device_id: "wristband-001",
  clip_id,
  incident_ref: "evt_fall_1",
  sample_rate: 16000,
  bits: 16,
  channels: 1,
  pre_ms: 0,
  post_ms,
});

beforeEach(async () => {
  app = await buildApp();
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  base = `ws://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await app.close();
});

describe("audio clip after a fall", () => {
  it("receives a clip, announces it and serves it as WAV", async () => {
    const dashboard = await open(`${base}/ws/dashboard`);
    const device = await open(`${base}/ws/device`);
    await sleep(50);

    const announced = nextMessage(dashboard);
    const reply = nextMessage(device);

    device.send(JSON.stringify(start("clp_1")));
    for (let i = 0; i < 3; i++) device.send(Buffer.alloc(1000, i + 1));
    device.send(JSON.stringify({ type: "audio_end", clip_id: "clp_1", bytes: 3000 }));

    expect(await reply).toEqual({ type: "ack", id: "clp_1" });

    const live = await announced;
    expect(live.source).toBe("device");
    expect(live.event.type).toBe("clip_ready");
    expect(live.event.clip_id).toBe("clp_1");
    expect(live.event.incident_ref).toBe("evt_fall_1");
    expect(live.event.seconds).toBeCloseTo(3000 / (16000 * 2));

    const meta = await app.inject({ method: "GET", url: "/api/clips/clp_1" });
    expect(meta.statusCode).toBe(200);
    expect(meta.json().bytes).toBe(3000);

    const wav = await app.inject({ method: "GET", url: "/api/clips/clp_1/audio.wav" });
    expect(wav.statusCode).toBe(200);
    expect(wav.headers["content-type"]).toContain("audio/wav");
    const body = wav.rawPayload;
    expect(body.length).toBe(44 + 3000);
    expect(body.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(body.subarray(8, 12).toString("ascii")).toBe("WAVE");
    expect(body.readUInt32LE(24)).toBe(16000); // sample rate
    expect(body.readUInt32LE(40)).toBe(3000); // data length

    dashboard.close();
    device.close();
  });

  it("rejects a clip when the byte count does not match", async () => {
    const device = await open(`${base}/ws/device`);
    device.send(JSON.stringify(start("clp_bad")));
    device.send(Buffer.alloc(1000));

    const reply = nextMessage(device);
    device.send(JSON.stringify({ type: "audio_end", clip_id: "clp_bad", bytes: 2000 }));
    expect((await reply).type).toBe("error");

    const meta = await app.inject({ method: "GET", url: "/api/clips/clp_bad" });
    expect(meta.statusCode).toBe(404);
    device.close();
  });

  it("rejects audio frames that have no audio_start", async () => {
    const device = await open(`${base}/ws/device`);
    const reply = nextMessage(device);
    device.send(Buffer.alloc(100));
    expect(await reply).toEqual({ type: "error", message: "audio frame without audio_start" });
    device.close();
  });

  it("rejects a clip that is too large", async () => {
    const device = await open(`${base}/ws/device`);
    device.send(JSON.stringify(start("clp_big")));

    const reply = nextMessage(device);
    for (let i = 0; i < 5; i++) device.send(Buffer.alloc(1_000_000));
    expect(await reply).toEqual({ type: "error", message: "clip too large" });
    device.close();
  });

  it("rejects a clip id that is not a safe file name", async () => {
    const device = await open(`${base}/ws/device`);
    const reply = nextMessage(device);
    device.send(JSON.stringify(start("../../etc/passwd")));
    expect(await reply).toEqual({ type: "error", message: "invalid event" });
    device.close();
  });

  it("answers 404 for an unknown clip", async () => {
    const response = await app.inject({ method: "GET", url: "/api/clips/nope/audio.wav" });
    expect(response.statusCode).toBe(404);
  });
});

describe("calibrated detector fields", () => {
  it("accepts the impact and the stillness check as the firmware measures them", async () => {
    const dashboard = await open(`${base}/ws/dashboard`);
    const device = await open(`${base}/ws/device`);
    await sleep(50);

    const first = nextMessage(dashboard);
    device.send(
      JSON.stringify({
        type: "fall_detected",
        device_id: "wristband-001",
        device_ms: 123456,
        impact_g: 8.9,
        trigger: "free_fall_impact",
        free_fall_ms: 168,
        thresholds_version: "v2",
      }),
    );
    const detected = await first;
    expect(detected.event.type).toBe("fall_detected");
    expect(detected.event.free_fall_ms).toBe(168);
    expect(detected.event.trigger).toBe("free_fall_impact");

    const second = nextMessage(dashboard);
    device.send(
      JSON.stringify({
        type: "fall_checked",
        device_id: "wristband-001",
        device_ms: 126500,
        mad_g: 0.009,
        gyro_median_dps: 3,
        calm: true,
      }),
    );
    const checked = await second;
    expect(checked.event.type).toBe("fall_checked");
    expect(checked.event.calm).toBe(true);

    dashboard.close();
    device.close();
  });
});
