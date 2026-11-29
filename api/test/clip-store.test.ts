import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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

describe("ClipStore.deleteDevice", () => {
  it("removes one device's clips from disk and memory, and leaves the other devices' alone", () => {
    const store = new ClipStore(dir);
    store.save(start, Buffer.alloc(3200, 7));
    store.save({ ...start, clip_id: "clp_two" }, Buffer.alloc(3200, 8));
    store.save({ ...start, device_id: "wristband-002" }, Buffer.alloc(3200, 9));
    store.deleteDevice("wristband-001");
    expect(store.get("clp_disk", "wristband-001")).toBeUndefined();
    expect(store.get("clp_two", "wristband-001")).toBeUndefined();
    expect(readdirSync(dir)).toEqual(["wristband-002"]);
    expect(store.get("clp_disk", "wristband-002")?.pcm[0]).toBe(9);
    // A new store on the same folder (a restart) finds nothing of it either.
    expect(new ClipStore(dir).find("clp_disk").map((c) => c.device_id)).toEqual(["wristband-002"]);
    // Unknown device, or done twice: no error.
    store.deleteDevice("wristband-001");
    store.deleteDevice("nobody");
  });

  it("works without a folder (memory only)", () => {
    const store = new ClipStore();
    store.save(start, Buffer.alloc(3200, 7));
    store.deleteDevice("wristband-001");
    expect(store.get("clp_disk", "wristband-001")).toBeUndefined();
  });
});

describe("clips saved on disk", () => {
  it("survives a new store on the same folder", () => {
    const first = new ClipStore(dir);
    first.save(start, Buffer.alloc(3200, 7));

    const second = new ClipStore(dir); // like a server restart
    const clip = second.get("clp_disk");
    expect(clip).toBeDefined();
    expect(clip?.pcm.length).toBe(3200);
    expect(clip?.incident_ref).toBe("evt_fall_9");
    expect(readdirSync(dir)).toEqual(["wristband-001"]);
    expect(readdirSync(join(dir, "wristband-001")).sort()).toEqual(["clp_disk.json", "clp_disk.pcm"]);
  });

  it("keeps each device's clip apart when two wristbands pick the same id", () => {
    const store = new ClipStore(dir);
    store.save(start, Buffer.alloc(3200, 1));
    store.save({ ...start, device_id: "wristband-002" }, Buffer.alloc(1600, 2));

    const restarted = new ClipStore(dir);
    expect(restarted.get("clp_disk", "wristband-001")?.pcm.length).toBe(3200);
    expect(restarted.get("clp_disk", "wristband-002")?.pcm.length).toBe(1600);
    expect(restarted.get("clp_disk", "wristband-003")).toBeUndefined();
    expect(restarted.find("clp_disk").map((c) => c.device_id).sort()).toEqual(["wristband-001", "wristband-002"]);
  });

  it("a device id that is not a safe file name gets a hashed folder", () => {
    const store = new ClipStore(dir);
    store.save({ ...start, device_id: "../../etc" }, Buffer.alloc(320, 1));
    expect(readdirSync(dir)).toEqual([expect.stringMatching(/^h_[0-9a-f]{32}$/)]);
    expect(new ClipStore(dir).get("clp_disk", "../../etc")?.pcm.length).toBe(320);
  });

  it("still reads a clip an older version saved at the top of the folder", () => {
    const { pcm: _pcm, ...meta } = { ...start, received_at: "2026-11-01T00:00:00.000Z", pcm: null };
    writeFileSync(join(dir, "clp_old.pcm"), Buffer.alloc(640, 3));
    writeFileSync(join(dir, "clp_old.json"), JSON.stringify({ ...meta, type: undefined, clip_id: "clp_old" }));
    const store = new ClipStore(dir);
    expect(store.get("clp_old")?.pcm.length).toBe(640);
    expect(store.get("clp_old", "wristband-001")?.pcm.length).toBe(640);
    expect(store.get("clp_old", "wristband-002")).toBeUndefined();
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
