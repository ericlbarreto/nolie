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
  /** Resolves true when the server acked the whole clip, false when it rejected it or the client closed first. */
  end(): Promise<boolean>;
}

export interface DeviceClient {
  send(e: DeviceEventBody): string;
  startClip(m: { incident_ref?: string }): ClipWriter;
  lastAckedId(): string | undefined;
  /** Try now instead of waiting for the backoff (the page came back to the front). No-op while connected. */
  reconnectNow(): void;
  close(): void;
}

const ACK_RETRY_MS = 3000;
const HEARTBEAT_MS = 30_000;
const BACKOFF_START_MS = 1000;
const BACKOFF_MAX_MS = 15_000;
const FRAME_BYTES = 3200;
const SAMPLE_RATE = 16000;
const OPEN = 1;
/** Close code of a socket whose access code the API refused. */
const UNAUTHORIZED = 4401;

interface Clip {
  id: string;
  incidentRef?: string;
  chunks: Int16Array[];
  bytes: number;
  ended: boolean;
  resolve: (acked: boolean) => void;
}

export function createDeviceClient(o: {
  url: string;
  deviceId: string;
  /** The evaluator's access code: sent as the first message of every socket. Unset in mode "0". */
  access?: string;
  /** The server closed with 4401 (the code is dead): called once, and the client stops reconnecting. */
  onUnauthorized?: () => void;
  onCommand(c: ServerCommand): void;
  onStatus(s: "connecting" | "online" | "offline"): void;
  WebSocketImpl?: typeof WebSocket;
}): DeviceClient {
  const Impl = o.WebSocketImpl ?? WebSocket;
  const bootId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(16).slice(2, 10).padEnd(8, "0");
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
  /** Ids sent on this socket that the server answers (ack or error), oldest first. Heartbeats included. */
  let awaiting: string[] = [];

  const isOpen = () => ws !== undefined && ws.readyState === OPEN;
  const sendJson = (m: unknown) => ws!.send(JSON.stringify(m));
  const sendTracked = (id: string, m: unknown) => {
    awaiting.push(id);
    sendJson(m);
  };
  /** The server keeps one active clip per socket: only the oldest unfinished clip is on the wire. */
  const activeClip = () => clips.values().next().value as Clip | undefined;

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
    if (c.ended) sendTracked(c.id, { type: "audio_end", clip_id: c.id, bytes: c.bytes });
  }

  function finishClip(c: Clip, acked: boolean) {
    clips.delete(c.id);
    awaiting = awaiting.filter((id) => id !== c.id);
    c.resolve(acked);
    const next = activeClip();
    if (next && isOpen()) sendClip(next);
  }

  function sendFrames(pcm: Int16Array) {
    const step = FRAME_BYTES / 2;
    for (let i = 0; i < pcm.length; i += step) ws!.send(pcm.slice(i, i + step).buffer);
  }

  function flushEvents() {
    if (!isOpen()) return;
    for (const e of outbox.values()) sendTracked(e.id as string, e);
  }

  /** A clip is resent only after a reconnect, never on the timer: a big upload can outlast 3 s. */
  function flushClips() {
    const c = activeClip();
    if (c && isOpen()) sendClip(c);
  }

  function queue(body: DeviceEventBody): string {
    seq += 1;
    const id = `${bootId}-${seq}`;
    const event = { ...body, id, device_id: o.deviceId, boot_id: bootId, seq, device_ms: Math.round(performance.now() - startedAt) };
    // A heartbeat is only worth sending now: it is never kept for a resend.
    if (body.type !== "heartbeat") outbox.set(id, event);
    if (isOpen()) sendTracked(id, event);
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
      // The server reads nothing else before the access code (evaluator mode).
      if (o.access) sendJson({ type: "auth", access: o.access });
      o.onStatus("online");
      awaiting = [];
      flushEvents();
      flushClips();
      heartbeat();
      stopTimers();
      heartbeatTimer = setInterval(heartbeat, HEARTBEAT_MS);
      resendTimer = setInterval(flushEvents, ACK_RETRY_MS);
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
        const at = awaiting.indexOf(m.id);
        if (at >= 0) awaiting.splice(0, at + 1); // answers come in order
        const clip = clips.get(m.id);
        if (clip) finishClip(clip, true);
        else if (outbox.delete(m.id)) acked = m.id;
      } else if (m.type === "error") {
        const message = String(m.message ?? "");
        if (message === "invalid event") {
          // No id in the reply, but the server answers in order: it is the oldest one still waiting.
          const head = awaiting.shift();
          // Drop it only if it is a real event; a rejected heartbeat or clip must not cost us a fall.
          if (head !== undefined) outbox.delete(head);
        } else if (/^(clip|audio)/.test(message)) {
          // The server refused the clip and keeps none of it: resending would loop forever.
          const c = activeClip();
          if (c) finishClip(c, false);
        }
      } else if (m.type === "command" && m.id) {
        if (isOpen()) sendJson({ type: "command_ack", device_id: o.deviceId, id: m.id });
        if (!seenCommands.has(m.id)) {
          seenCommands.add(m.id);
          o.onCommand(m as unknown as ServerCommand);
        }
      }
    };
    socket.onclose = (e?: { code?: number }) => {
      if (socket !== ws) return;
      stopTimers();
      o.onStatus("offline");
      if (closed) return;
      if (e?.code === UNAUTHORIZED && o.access) {
        closed = true;
        o.onUnauthorized?.();
        return;
      }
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
      const done = new Promise<boolean>((r) => (clip.resolve = r));
      clips.set(clip.id, clip);
      const live = () => isOpen() && activeClip() === clip;
      if (live()) sendClipStart(clip);
      return {
        clipId: clip.id,
        write(pcm) {
          if (clip.ended || pcm.length === 0) return;
          const copy = pcm.slice(); // the caller may reuse its buffer
          clip.chunks.push(copy);
          clip.bytes += copy.byteLength;
          if (live()) sendFrames(copy);
        },
        end() {
          if (!clip.ended) {
            clip.ended = true;
            if (live()) sendTracked(clip.id, { type: "audio_end", clip_id: clip.id, bytes: clip.bytes });
          }
          return done;
        },
      };
    },
    lastAckedId: () => acked,
    reconnectNow() {
      if (closed || (ws !== undefined && ws.readyState <= OPEN)) return; // connecting or open
      clearTimeout(reconnectTimer);
      backoff = BACKOFF_START_MS;
      connect();
    },
    close() {
      closed = true;
      clearTimeout(reconnectTimer);
      stopTimers();
      ws?.close();
      for (const c of clips.values()) c.resolve(false);
    },
  };
}
