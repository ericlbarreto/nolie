// The virtual wristband's connection: speaks `/ws/device` like the firmware does
// (docs/24-api-contract-draft.md; firmware/wristband/config.h ACK_RETRY_MS = 3000).
// Every event waits in an outbox until the server acks it, and is resent in order
// on each (re)connect and every 3 s. Create it inside an effect with cleanup.

import type { DeviceEvent, ServerCommand } from "@nolie/shared";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type DeviceEventBody = DistributiveOmit<DeviceEvent, "id" | "device_id" | "boot_id" | "seq" | "device_ms">;

export interface ClipWriter {
  clipId: string;
  write(pcm: Int16Array): void;
  /** Resolves when the server has acked the whole clip. */
  end(): Promise<void>;
}

export interface DeviceClient {
  send(e: DeviceEventBody): string;
  startClip(m: { incident_ref?: string }): ClipWriter;
  lastAckedId(): string | undefined;
  close(): void;
}

const ACK_RETRY_MS = 3000;
const HEARTBEAT_MS = 30_000;
const BACKOFF_START_MS = 1000;
const BACKOFF_MAX_MS = 15_000;
const FRAME_BYTES = 3200;
const SAMPLE_RATE = 16000;
const OPEN = 1;

interface Clip {
  id: string;
  incidentRef?: string;
  chunks: Int16Array[];
  bytes: number;
  ended: boolean;
  resolve: () => void;
}

export function createDeviceClient(o: {
  url: string;
  deviceId: string;
  onCommand(c: ServerCommand): void;
  onStatus(s: "connecting" | "online" | "offline"): void;
  WebSocketImpl?: typeof WebSocket;
}): DeviceClient {
  const Impl = o.WebSocketImpl ?? WebSocket;
  const bootId = crypto.randomUUID().slice(0, 8);
  const startedAt = performance.now();
  let seq = 0;
  let acked: string | undefined;
  let ws: WebSocket | undefined;
  let closed = false;
  let backoff = BACKOFF_START_MS;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let resendTimer: ReturnType<typeof setInterval> | undefined;

  const outbox = new Map<string, Record<string, unknown>>(); // insertion order = seq order
  const clips = new Map<string, Clip>();
  const seenCommands = new Set<string>();

  const isOpen = () => ws !== undefined && ws.readyState === OPEN;
  const sendJson = (m: unknown) => ws!.send(JSON.stringify(m));

  function sendClipStart(c: Clip) {
    sendJson({
      type: "audio_start",
      device_id: o.deviceId,
      clip_id: c.id,
      incident_ref: c.incidentRef,
      sample_rate: SAMPLE_RATE,
      bits: 16,
      channels: 1,
      pre_ms: 0,
      post_ms: 30000,
    });
  }

  function sendClip(c: Clip) {
    sendClipStart(c);
    for (const chunk of c.chunks) sendFrames(chunk);
    if (c.ended) sendJson({ type: "audio_end", clip_id: c.id, bytes: c.bytes });
  }

  function sendFrames(pcm: Int16Array) {
    const step = FRAME_BYTES / 2;
    for (let i = 0; i < pcm.length; i += step) ws!.send(pcm.slice(i, i + step).buffer);
  }

  function flush() {
    if (!isOpen()) return;
    for (const e of outbox.values()) sendJson(e);
    for (const c of clips.values()) if (c.ended) sendClip(c);
  }

  function queue(body: DeviceEventBody): string {
    seq += 1;
    const id = `${bootId}-${seq}`;
    const event = { ...body, id, device_id: o.deviceId, boot_id: bootId, seq, device_ms: Math.round(performance.now() - startedAt) };
    // A heartbeat is only worth sending now: it is never kept for a resend.
    if (body.type !== "heartbeat") outbox.set(id, event);
    if (isOpen()) sendJson(event);
    return id;
  }

  const heartbeat = () => queue({ type: "heartbeat" } as DeviceEventBody);

  function stopTimers() {
    clearInterval(heartbeatTimer);
    clearInterval(resendTimer);
    heartbeatTimer = resendTimer = undefined;
  }

  function connect() {
    if (closed) return;
    o.onStatus("connecting");
    const socket = new Impl(o.url);
    ws = socket;
    socket.onopen = () => {
      if (socket !== ws) return;
      backoff = BACKOFF_START_MS;
      o.onStatus("online");
      flush();
      heartbeat();
      stopTimers();
      heartbeatTimer = setInterval(heartbeat, HEARTBEAT_MS);
      resendTimer = setInterval(flush, ACK_RETRY_MS);
    };
    socket.onmessage = (e) => {
      if (socket !== ws || typeof e.data !== "string") return;
      let m: { type?: string; id?: string; message?: string } & Record<string, unknown>;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.type === "ack" && m.id) {
        const clip = clips.get(m.id);
        if (clip) {
          clips.delete(m.id);
          clip.resolve();
        } else if (outbox.delete(m.id)) {
          acked = m.id;
        }
      } else if (m.type === "error" && m.message === "invalid event") {
        // The server rejects the event and keeps no record, so resending would loop forever.
        // It handles messages in order, so the rejected one is the oldest still unacked.
        const oldest = outbox.keys().next();
        if (!oldest.done) outbox.delete(oldest.value);
      } else if (m.type === "command" && m.id) {
        if (isOpen()) sendJson({ type: "command_ack", device_id: o.deviceId, id: m.id });
        if (!seenCommands.has(m.id)) {
          seenCommands.add(m.id);
          o.onCommand(m as unknown as ServerCommand);
        }
      }
    };
    socket.onclose = () => {
      if (socket !== ws) return;
      stopTimers();
      o.onStatus("offline");
      if (closed) return;
      reconnectTimer = setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
    };
    socket.onerror = () => {
      // `close` follows; nothing to do here.
    };
  }

  connect();

  return {
    send: queue,
    startClip({ incident_ref }) {
      seq += 1;
      const clip: Clip = { id: `clip-${bootId}-${seq}`, incidentRef: incident_ref, chunks: [], bytes: 0, ended: false, resolve: () => {} };
      const done = new Promise<void>((r) => (clip.resolve = r));
      clips.set(clip.id, clip);
      if (isOpen()) sendClipStart(clip);
      return {
        clipId: clip.id,
        write(pcm) {
          if (clip.ended || pcm.length === 0) return;
          const copy = pcm.slice(); // the caller may reuse its buffer
          clip.chunks.push(copy);
          clip.bytes += copy.byteLength;
          if (isOpen()) sendFrames(copy);
        },
        end() {
          if (!clip.ended) {
            clip.ended = true;
            if (isOpen()) sendJson({ type: "audio_end", clip_id: clip.id, bytes: clip.bytes });
          }
          return done;
        },
      };
    },
    lastAckedId: () => acked,
    close() {
      closed = true;
      clearTimeout(reconnectTimer);
      stopTimers();
      ws?.close();
      for (const c of clips.values()) c.resolve();
    },
  };
}
