// A pretend wristband for building and testing without the hardware.
//
//   pnpm --filter @nolie/api fake confirmed            a fall nobody cancels (starts the escalation)
//   pnpm --filter @nolie/api fake cancelled            a fall the person cancels ("estou bem")
//   pnpm --filter @nolie/api fake dismissed            an impact followed by vigorous movement
//   pnpm --filter @nolie/api fake sos                  the SOS button
//   pnpm --filter @nolie/api fake heartbeat            one heartbeat
//   options: --url ws://127.0.0.1:4000/ws/device  --device wristband-001  --clip-seconds 30
//
// It speaks the same protocol as the real firmware (docs/24-api-contract-draft.md).

import { pathToFileURL } from "node:url";
import WebSocket from "ws";

export type FallOutcome = "confirmed" | "cancelled" | "dismissed";

export interface FakeWristbandOptions {
  url?: string;
  deviceId?: string;
  bootId?: string;
}

type Pending = { resolve: () => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

export class FakeWristband {
  readonly deviceId: string;
  readonly bootId: string;
  /** Errors the server sent back (`{ type: "error" }`). */
  readonly errors: string[] = [];
  /** Commands the server sent. Each one is confirmed with `command_ack`, like the firmware does. */
  readonly commands: { name: string; args: Record<string, unknown> }[] = [];
  private readonly url: string;
  private ws?: WebSocket;
  private seq = 0;
  private readonly startedAt = Date.now();
  private readonly pending = new Map<string, Pending>();

  constructor(options: FakeWristbandOptions = {}) {
    this.url = options.url ?? "ws://127.0.0.1:4000/ws/device";
    this.deviceId = options.deviceId ?? "wristband-001";
    this.bootId = options.bootId ?? `fake${Date.now().toString(36)}`;
  }

  async connect(): Promise<void> {
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.on("message", (data) => {
      const message = JSON.parse(data.toString()) as {
        type: string;
        id?: string;
        message?: string;
        name?: string;
        args?: Record<string, unknown>;
      };
      if (message.type === "ack" && message.id) {
        const waiting = this.pending.get(message.id);
        if (waiting) {
          clearTimeout(waiting.timer);
          this.pending.delete(message.id);
          waiting.resolve();
        }
      } else if (message.type === "command" && message.id) {
        this.commands.push({ name: message.name ?? "", args: message.args ?? {} });
        ws.send(JSON.stringify({ type: "command_ack", device_id: this.deviceId, id: message.id }));
      } else if (message.type === "error") {
        this.errors.push(message.message ?? "error");
      }
    });
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
  }

  close(): void {
    this.ws?.close();
  }

  /** The next event id: `<boot_id>-<seq>`, like the firmware. */
  nextId(): string {
    this.seq += 1;
    return `${this.bootId}-${this.seq}`;
  }

  private waitForAck(id: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`no ack for ${id}`));
      }, 5000);
      this.pending.set(id, { resolve, reject, timer });
    });
  }

  /** Sends an event and waits for the server's ack. Returns the event id (use `id` to resend the same event). */
  async send(fields: Record<string, unknown> & { type: string }, id: string = this.nextId()): Promise<string> {
    const seq = Number(id.split("-").pop());
    const event = {
      ...fields,
      id,
      device_id: this.deviceId,
      boot_id: this.bootId,
      seq: Number.isFinite(seq) ? seq : 0,
      device_ms: Date.now() - this.startedAt,
    };
    const ack = this.waitForAck(id);
    this.ws!.send(JSON.stringify(event));
    await ack;
    return id;
  }

  async heartbeat(battery = 78): Promise<void> {
    await this.send({ type: "heartbeat", battery, wifi_rssi: -58 });
  }

  /** Streams a synthetic tone as a clip. Resolves when the server has acknowledged it. */
  async sendClip(options: { seconds: number; incidentRef?: string; clipId?: string }): Promise<string> {
    const sampleRate = 16000;
    const clipId = options.clipId ?? `clp_${this.bootId}_${this.seq}`;
    const totalSamples = Math.round(options.seconds * sampleRate);
    const pcm = Buffer.alloc(totalSamples * 2);
    for (let i = 0; i < totalSamples; i++) {
      pcm.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 8000), i * 2);
    }
    const ack = this.waitForAck(clipId);
    this.ws!.send(
      JSON.stringify({
        type: "audio_start",
        device_id: this.deviceId,
        clip_id: clipId,
        incident_ref: options.incidentRef,
        sample_rate: sampleRate,
        bits: 16,
        channels: 1,
        pre_ms: 0,
        post_ms: Math.round(options.seconds * 1000),
      }),
    );
    for (let offset = 0; offset < pcm.length; offset += 4096) {
      this.ws!.send(pcm.subarray(offset, Math.min(offset + 4096, pcm.length)));
    }
    this.ws!.send(JSON.stringify({ type: "audio_end", clip_id: clipId, bytes: pcm.length }));
    await ack;
    return clipId;
  }

  /** A whole fall, like the stage-1 firmware: detected, (clip), checked, then confirmed or cancelled. */
  async fall(outcome: FallOutcome, options: { clipSeconds?: number } = {}): Promise<{ incidentRef: string }> {
    const incidentRef = await this.send({
      type: "fall_detected",
      impact_g: 8.9,
      trigger: "free_fall_impact",
      free_fall_ms: 168,
      thresholds_version: "v2",
    });
    if (options.clipSeconds && options.clipSeconds > 0) {
      await this.sendClip({ seconds: options.clipSeconds, incidentRef });
    }
    const calm = outcome !== "dismissed";
    await this.send({
      type: "fall_checked",
      incident_ref: incidentRef,
      mad_g: calm ? 0.009 : 0.42,
      gyro_median_dps: calm ? 3 : 310,
      calm,
    });
    if (outcome === "confirmed") {
      await this.send({ type: "fall_confirmed", incident_ref: incidentRef, impact_g: 8.9 });
    } else if (outcome === "cancelled") {
      await this.send({ type: "fall_cancelled", incident_ref: incidentRef });
    }
    return { incidentRef };
  }

  async sos(): Promise<string> {
    return this.send({ type: "sos" });
  }
}

function argument(name: string, fallback?: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

async function main(): Promise<void> {
  const scenario = process.argv[2];
  const wristband = new FakeWristband({ url: argument("url"), deviceId: argument("device") });
  const clipSeconds = Number(argument("clip-seconds", "30"));
  await wristband.connect();
  switch (scenario) {
    case "confirmed":
    case "cancelled":
    case "dismissed": {
      const { incidentRef } = await wristband.fall(scenario, { clipSeconds });
      console.log(`${scenario}: fall sent (incident_ref ${incidentRef}), clip ${clipSeconds}s`);
      break;
    }
    case "sos":
      console.log(`sos sent (${await wristband.sos()})`);
      break;
    case "heartbeat":
      await wristband.heartbeat();
      console.log("heartbeat sent");
      break;
    default:
      console.error("usage: fake-wristband <confirmed|cancelled|dismissed|sos|heartbeat> [--url ...] [--device ...] [--clip-seconds N]");
      process.exitCode = 1;
  }
  wristband.close();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
