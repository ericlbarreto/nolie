import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDeviceClient, type DeviceEventBody } from "./device";

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: (string | ArrayBuffer | Uint8Array)[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(d: string | ArrayBuffer | Uint8Array) {
    this.sent.push(d);
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(m: unknown) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  json(): Record<string, unknown>[] {
    return this.sent.filter((d): d is string => typeof d === "string").map((d) => JSON.parse(d));
  }
  binary(): (ArrayBuffer | Uint8Array)[] {
    return this.sent.filter((d) => typeof d !== "string") as (ArrayBuffer | Uint8Array)[];
  }
}

const last = () => FakeSocket.all[FakeSocket.all.length - 1]!;
const nonHeartbeat = (s: FakeSocket) => s.json().filter((m) => m.type !== "heartbeat");

function setup() {
  const commands: unknown[] = [];
  const statuses: string[] = [];
  const client = createDeviceClient({
    url: "ws://x/ws/device",
    deviceId: "wristband-001",
    onCommand: (c) => commands.push(c),
    onStatus: (s) => statuses.push(s),
    WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
  });
  last().open();
  return { client, commands, statuses };
}

/** Drops the current socket and lets the reconnect timer open the next one. */
function reconnect() {
  last().close();
  vi.advanceTimersByTime(1000);
  last().open();
}

const fall: DeviceEventBody = { type: "fall_detected", impact_g: 8.9 };

beforeEach(() => {
  FakeSocket.all = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe("device client", () => {
  it("resends until ack, once", () => {
    const { client } = setup();
    const id = client.send(fall);
    expect(nonHeartbeat(last())[0]).toMatchObject({ type: "fall_detected", id, device_id: "wristband-001" });
    reconnect();
    expect(nonHeartbeat(last()).map((m) => m.id)).toEqual([id]);
    last().receive({ type: "ack", id });
    expect(client.lastAckedId()).toBe(id);
    reconnect();
    expect(nonHeartbeat(last())).toEqual([]);
  });

  it("resent after 3 s without ack on an open socket", () => {
    const { client } = setup();
    const id = client.send(fall);
    vi.advanceTimersByTime(2900);
    expect(nonHeartbeat(last())).toHaveLength(1);
    vi.advanceTimersByTime(200);
    expect(nonHeartbeat(last()).map((m) => m.id)).toEqual([id, id]);
    last().receive({ type: "ack", id });
    vi.advanceTimersByTime(10_000);
    expect(nonHeartbeat(last())).toHaveLength(2);
  });

  it("error drops the event", () => {
    const { client } = setup();
    client.send(fall);
    const beat = last().json().find((m) => m.type === "heartbeat")!;
    last().receive({ type: "ack", id: beat.id }); // the server answers in order: heartbeat first
    last().receive({ type: "error", message: "invalid event" });
    reconnect();
    vi.advanceTimersByTime(10_000);
    expect(nonHeartbeat(last())).toEqual([]);
  });

  it("acks commands once", () => {
    const { commands } = setup();
    const frame = { type: "command", id: "c1", name: "ring", args: { seconds: 3 }, expires_at: "2030-01-01T00:00:00.000Z" };
    last().receive(frame);
    last().receive(frame);
    expect(commands).toHaveLength(1);
    expect(last().json().filter((m) => m.type === "command_ack")).toEqual([
      { type: "command_ack", device_id: "wristband-001", id: "c1" },
      { type: "command_ack", device_id: "wristband-001", id: "c1" },
    ]);
  });

  it("heartbeat is sent on open and every 30 s and never carries battery", () => {
    setup();
    const beats = () => last().json().filter((m) => m.type === "heartbeat");
    expect(beats()).toHaveLength(1);
    vi.advanceTimersByTime(30_000);
    expect(beats()).toHaveLength(2);
    vi.advanceTimersByTime(30_000);
    expect(beats()).toHaveLength(3);
    for (const b of beats()) expect("battery" in b).toBe(false);
  });

  it("ids increase per boot", () => {
    const { client } = setup();
    const a = client.send(fall);
    const b = client.send({ type: "sos" });
    const [boot, n1] = a.split("-");
    expect(b).toBe(`${boot}-${Number(n1) + 1}`);
    expect(boot).toHaveLength(8);
    const sent = nonHeartbeat(last());
    expect(sent[1]).toMatchObject({ boot_id: boot, seq: Number(n1) + 1 });
  });

  it("clip frames are ≤ 3200 bytes and audio_end.bytes equals their sum", async () => {
    const { client } = setup();
    const clip = client.startClip({ incident_ref: "inc-1" });
    clip.write(new Int16Array(5000));
    clip.write(new Int16Array(1234));
    const done = clip.end();
    const start = last().json().find((m) => m.type === "audio_start")!;
    expect(start).toMatchObject({
      device_id: "wristband-001",
      clip_id: clip.clipId,
      incident_ref: "inc-1",
      sample_rate: 16000,
      bits: 16,
      channels: 1,
      pre_ms: 0,
      post_ms: 30000,
    });
    const frames = last().binary();
    expect(frames.every((f) => f.byteLength <= 3200)).toBe(true);
    const total = frames.reduce((s, f) => s + f.byteLength, 0);
    expect(total).toBe((5000 + 1234) * 2);
    const end = last().json().find((m) => m.type === "audio_end")!;
    expect(end).toEqual({ type: "audio_end", clip_id: clip.clipId, bytes: total });
    last().receive({ type: "ack", id: clip.clipId });
    await expect(done).resolves.toBe(true);
  });

  it("clip re-sent after a reconnect until acked", async () => {
    const { client } = setup();
    const clip = client.startClip({});
    clip.write(new Int16Array(2000));
    const done = clip.end();
    reconnect();
    const types = last().json().map((m) => m.type);
    expect(types).toContain("audio_start");
    expect(types).toContain("audio_end");
    expect(last().json().find((m) => m.type === "audio_start")!.clip_id).toBe(clip.clipId);
    expect(last().binary().reduce((s, f) => s + f.byteLength, 0)).toBe(4000);
    last().receive({ type: "ack", id: clip.clipId });
    await done;
    reconnect();
    expect(last().json().map((m) => m.type)).not.toContain("audio_start");
  });

  it("reconnects with backoff and reports status", () => {
    const { statuses, client } = setup();
    last().close();
    expect(statuses).toEqual(["connecting", "online", "offline"]);
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.all).toHaveLength(2);
    last().close();
    vi.advanceTimersByTime(1999);
    expect(FakeSocket.all).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(3);
    client.close();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(3);
  });

  it("a finished clip is not resent on the timer, only after a reconnect", () => {
    const { client } = setup();
    const clip = client.startClip({});
    clip.write(new Int16Array(100));
    void clip.end();
    vi.advanceTimersByTime(10_000);
    expect(last().json().filter((m) => m.type === "audio_start")).toHaveLength(1);
  });

  it("a rejected clip is not resent", async () => {
    const { client } = setup();
    const clip = client.startClip({});
    const done = clip.end();
    last().receive({ type: "error", message: "clip incomplete: got 0 of 0 bytes" });
    await expect(done).resolves.toBe(false);
    reconnect();
    expect(last().json().map((m) => m.type)).not.toContain("audio_start");
  });

  it("a rejected heartbeat does not drop a queued fall", () => {
    const { client } = setup();
    // The open heartbeat is answered first (error), then the fall is still queued.
    const id = client.send(fall);
    // awaiting order on this socket: heartbeat, fall
    last().receive({ type: "error", message: "invalid event" });
    reconnect();
    expect(nonHeartbeat(last()).map((m) => m.id)).toEqual([id]);
  });

  it("drops the right event when two are queued", () => {
    const { client } = setup();
    const a = client.send(fall);
    const b = client.send({ type: "sos" });
    last().receive({ type: "ack", id: a }); // also pops the heartbeat ahead of it
    last().receive({ type: "error", message: "invalid event" }); // b is the head now
    reconnect();
    expect(nonHeartbeat(last())).toEqual([]);
    expect(b).not.toBe(a);
  });

  it("a clip still recording when the socket drops restarts with audio_start", () => {
    const { client } = setup();
    const clip = client.startClip({});
    clip.write(new Int16Array(100));
    reconnect();
    clip.write(new Int16Array(50));
    void clip.end();
    const types = last().json().map((m) => m.type);
    expect(types.indexOf("audio_start")).toBeLessThan(types.indexOf("audio_end"));
    expect(last().binary().reduce((s, f) => s + f.byteLength, 0)).toBe(300);
    expect(last().json().find((m) => m.type === "audio_end")!.bytes).toBe(300);
  });

  it("a second clip waits for the first to finish", () => {
    const { client } = setup();
    const a = client.startClip({});
    const b = client.startClip({});
    b.write(new Int16Array(10));
    void a.end();
    expect(last().json().filter((m) => m.type === "audio_start")).toHaveLength(1);
    last().receive({ type: "ack", id: a.clipId });
    const starts = last().json().filter((m) => m.type === "audio_start");
    expect(starts.map((m) => m.clip_id)).toEqual([a.clipId, b.clipId]);
  });

  it("reconnectNow skips the backoff when offline and does nothing while open", () => {
    const { client } = setup();
    const count = FakeSocket.all.length;
    client.reconnectNow();
    expect(FakeSocket.all.length).toBe(count);
    client.send({ type: "sos" } as DeviceEventBody);
    last().close();
    client.reconnectNow();
    expect(FakeSocket.all.length).toBe(count + 1);
    last().open();
    expect(nonHeartbeat(last()).map((m) => m.type)).toEqual(["sos"]);
  });
});

describe("device client with an access code", () => {
  function setupAuth(access?: string) {
    const onUnauthorized = vi.fn();
    const statuses: string[] = [];
    const client = createDeviceClient({
      url: "ws://x/ws/device",
      deviceId: "dev_a",
      access,
      onUnauthorized,
      onCommand: () => {},
      onStatus: (s) => statuses.push(s),
      WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
    });
    return { client, onUnauthorized, statuses };
  }

  it("sends the auth message before anything else", () => {
    const { client } = setupAuth("code-a");
    client.send(fall);
    last().open();
    expect(last().json()[0]).toEqual({ type: "auth", access: "code-a" });
    expect(last().json().slice(1).some((m) => m.type === "fall_detected")).toBe(true);
  });

  it("sends no auth message without a code", () => {
    setupAuth(undefined);
    last().open();
    expect(last().json().some((m) => m.type === "auth")).toBe(false);
  });

  it("on 4401 tells the page once and stops reconnecting", () => {
    const { onUnauthorized } = setupAuth("code-a");
    last().open();
    const s = last();
    s.readyState = 3;
    (s.onclose as unknown as (e: { code: number }) => void)({ code: 4401 });
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });
});
