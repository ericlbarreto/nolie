import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { buildApp } from "../src/app.js";
import { ClipStore } from "../src/services/clips.js";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nolie-clips-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const start = {
  type: "audio_start" as const,
  device_id: "wristband-001",
  clip_id: "clp_disk",
  incident_ref: "evt_fall_9",
  sample_rate: 16000,
  bits: 16 as const,
  channels: 1 as const,
  pre_ms: 0,
  post_ms: 30000,
};

describe("clips saved on disk", () => {
  it("survives a new store on the same folder", () => {
    const first = new ClipStore(dir);
    first.save(start, Buffer.alloc(3200, 7));

    const second = new ClipStore(dir); // like a server restart
    const clip = second.get("clp_disk");
    expect(clip).toBeDefined();
    expect(clip?.pcm.length).toBe(3200);
    expect(clip?.incident_ref).toBe("evt_fall_9");
    expect(readdirSync(dir).sort()).toEqual(["clp_disk.json", "clp_disk.pcm"]);
  });

  it("does not read outside the folder", () => {
    const store = new ClipStore(dir);
    expect(store.get("../secret")).toBeUndefined();
    expect(store.get("a/b")).toBeUndefined();
  });

  it("serves a clip over HTTP after the server restarted", async () => {
    const first = await buildApp({ clipsDir: dir });
    await first.listen({ port: 0, host: "127.0.0.1" });
    const address = first.server.address();
    if (!address || typeof address === "string") throw new Error("no port");

    const device = new WebSocket(`ws://127.0.0.1:${address.port}/ws/device`);
    await new Promise<void>((resolve, reject) => {
      device.once("open", () => resolve());
      device.once("error", reject);
    });
    const acked = new Promise((resolve) => device.once("message", (d) => resolve(JSON.parse(d.toString()))));
    device.send(JSON.stringify(start));
    device.send(Buffer.alloc(32000, 1)); // 1 second at 16 kHz, 16-bit, mono
    device.send(JSON.stringify({ type: "audio_end", clip_id: "clp_disk", bytes: 32000 }));
    expect(await acked).toEqual({ type: "ack", id: "clp_disk" });
    device.close();
    await first.close();

    const second = await buildApp({ clipsDir: dir }); // restarted server
    const meta = await second.inject({ method: "GET", url: "/api/clips/clp_disk" });
    expect(meta.statusCode).toBe(200);
    expect(meta.json().seconds).toBeCloseTo(1);
    const wav = await second.inject({ method: "GET", url: "/api/clips/clp_disk/audio.wav" });
    expect(wav.statusCode).toBe(200);
    expect(wav.rawPayload.length).toBe(44 + 32000);
    await second.close();
  });
});
