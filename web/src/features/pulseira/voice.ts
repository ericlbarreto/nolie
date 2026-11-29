import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, PERSON_ID, apiGet, apiPost, apiPostRaw } from "../../lib/api";
import { NOT_UNDERSTOOD, POLL_MS, SOURCE, audioQuery, pollStep, type Utterance } from "./request";
import { ackReducer, initialAck, type AckAction, type AckState } from "./ack";
import { createSegmenter } from "./vad";
import { createDownsampler, loadPcmWorklet } from "./clip";
import { PHRASE_RATE, RING_SECONDS, createRing, createRmsTicker, encodeWav, preRollStart } from "./phrase";
import { createRetryQueue, retryable } from "./retry";

const V1 = "/api/voice/v1";
const TICK_MS = 100;
const NOTICE_MS = 6000;
const MIMES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
/** Watchdog period, and how long without PCM samples counts as a dead capture. */
const WATCHDOG_MS = 2000;
const STALL_MS = 4000;
/** A lost track asks the route for a new microphone at most this often. */
const MIC_RETRY_MS = 10_000;

/** Counters for the `?dev=1` diagnostics line; not used by the listening logic. */
export const voiceDebug = {
  mime: "", recorder: "none", sent: 0, discarded: 0, uploadError: "", peak: 0, max: 0, thr: 0,
  /** 16 kHz samples captured since the page opened: if it stops growing, the capture stalled. */
  samples: 0,
  /** Times the watchdog rebuilt the capture or asked for a new microphone. */
  recoveries: 0,
  /** Failed phrases waiting in memory for another upload try. */
  retrying: 0,
  /** Failed phrases dropped because the retry queue was full. */
  dropped: 0,
};

/** One phrase as the `?dev=1` panel shows it: what the server heard, newest first. */
export type HeardLine = { id: number; at: number; text: string; status: "sending" | "heard" | "empty" | "failed" };
const HEARD_MAX = 30;
let heardSeq = 0;
/** Every phrase the wristband sent and what came back; read by the dev panel only. */
export const heardLog: HeardLine[] = [];
function heardAdd(text: string): number {
  const id = ++heardSeq;
  heardLog.unshift({ id, at: Date.now(), text, status: "sending" });
  heardLog.length = Math.min(heardLog.length, HEARD_MAX);
  return id;
}
function heardSet(id: number | undefined, patch: Partial<HeardLine>): void {
  const line = heardLog.find((l) => l.id === id);
  if (line) Object.assign(line, patch);
}

export type VoiceState = "off" | "listening" | "analysing" | "window" | "correcting" | "denied";
export type VoiceAck = {
  title: string;
  subtitle: string;
  urgent: boolean;
  needsConfirmation: boolean;
  secondsLeft: number;
};
export type Voice = {
  state: VoiceState;
  level: number;
  queued: number;
  ack?: VoiceAck;
  /** A short pt-BR line when a phrase could not be understood; clears by itself. */
  notice?: string;
  pressA(): void;
  pressB(): void;
  sendText(t: string): void;
  pause(): void;
  resume(): void;
};

type SpeechRec = { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void; onresult: ((e: any) => void) | null; onerror: ((e: any) => void) | null; onend: (() => void) | null };

/**
 * Always-on listening for the virtual wristband. Starts when it is given a microphone and never stops on idle;
 * `pause()` only stops cutting phrases (capture keeps running) and `resume()` starts a fresh one.
 * `onMicLost` is called when the microphone track ended, so the route can open a new one.
 * Port of the lab watch's listening part, without spoken output.
 */
export function useVoice(mic: { stream: MediaStream; ctx: AudioContext } | undefined, onMicLost?: () => void): Voice {
  const [level, setLevel] = useState(0);
  const [queued, setQueued] = useState(0);
  const [ackState, setAckState] = useState<AckState>(initialAck);
  const [denied, setDenied] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [, setNow] = useState(0);
  const ack = useRef<AckState>(initialAck);
  const paused = useRef(false);
  const pending = useRef(0);
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mockStt = useRef(false);
  const mounted = useRef(true);
  /** Run by `pause()`: forgets the open phrase (and stops the fallback recorder). */
  const onPause = useRef<(() => void) | undefined>(undefined);
  /** Run by `resume()`: starts measuring a fresh phrase. */
  const onResume = useRef<(() => void) | undefined>(undefined);
  const micLost = useRef(onMicLost);
  micLost.current = onMicLost;
  const retries = useRef(createRetryQueue<Pending>());
  const retryTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const dispatch = useCallback((a: AckAction) => {
    const next = ackReducer(ack.current, a);
    ack.current = next;
    if (mounted.current) setAckState(next);
    if (next.emit) {
      const { kind, eventIds } = next.emit;
      for (const id of eventIds) apiPost(`${V1}/events/${id}/${kind}`, {}).catch(() => {});
    }
  }, []);

  const say = useCallback((t: string) => {
    if (!mounted.current) return;
    setNotice(t);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(undefined), NOTICE_MS);
  }, []);

  const track = useCallback((delta: number) => { pending.current += delta; if (mounted.current) setQueued(pending.current); }, []);

  const poll = useCallback(async (id: string, heard?: number) => {
    for (let tries = 0; mounted.current; tries++) {
      let u: Utterance | undefined;
      try { u = await apiGet<Utterance>(`${V1}/utterances/${id}`); } catch { /* try again */ }
      if (!mounted.current) return;
      const step = pollStep(u, tries);
      if (step.kind === "result") { heardSet(heard, step.transcript?.trim() ? { text: step.transcript.trim(), status: "heard" } : { status: "empty" }); track(-1); dispatch({ type: "result", utteranceId: id, result: step.result, now: Date.now(), transcript: step.transcript }); return; }
      if (step.kind === "notice") { heardSet(heard, { status: "empty" }); track(-1); say(step.text); return; }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }, [dispatch, say, track]);

  const takeCorrection = () => {
    const id = ack.current.correctNext;
    if (id) dispatch({ type: "corrected" });
    return id;
  };

  /** One upload try. A failure worth retrying keeps the phrase in memory; capture never waits on this. */
  const upload = useCallback(async (p: Pending, retryId?: number) => {
    const q = audioQuery({ recordedAt: p.startedAt, correctsUtteranceId: p.corrects });
    heardSet(p.heard, { status: "sending" });
    track(1);
    try {
      const r = await apiPostRaw<{ utterance_id?: string }>(`${V1}/ingest/audio?${q}`, p.blob, p.blob.type || "audio/webm");
      if (retryId !== undefined) retries.current.done(retryId);
      if (r.utterance_id) void poll(r.utterance_id, p.heard); else { heardSet(p.heard, { status: "empty" }); track(-1); say(NOT_UNDERSTOOD); }
    } catch (e) {
      heardSet(p.heard, { status: "failed" });
      voiceDebug.uploadError = String((e as Error)?.message ?? e).slice(0, 80);
      track(-1);
      const status = e instanceof ApiError ? e.status : 0;
      const q2 = retries.current;
      if (!retryable(status)) {
        if (retryId !== undefined) q2.done(retryId);
        if (p.corrects) dispatch({ type: "restoreCorrection", utteranceId: p.corrects });
      } else if (retryId !== undefined) {
        q2.fail(retryId, Date.now());
      } else {
        const { dropped } = q2.add(p, p.blob.size, Date.now());
        voiceDebug.dropped += dropped.length;
        for (const d of dropped) if (d.corrects) dispatch({ type: "restoreCorrection", utteranceId: d.corrects });
      }
      voiceDebug.retrying = q2.size();
      if (retryId === undefined) say("Não consegui enviar agora.");
      scheduleRetry();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poll, say, track, dispatch]);

  /** Sends every phrase whose backoff is over, and sets the timer for the next one. */
  const flushRetries = useCallback(() => {
    clearTimeout(retryTimer.current);
    if (!mounted.current) return;
    for (const item of retries.current.due(Date.now())) void upload(item.payload, item.id);
    voiceDebug.retrying = retries.current.size();
    scheduleRetry();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upload]);
  const flushRef = useRef(flushRetries);
  flushRef.current = flushRetries;
  function scheduleRetry() {
    clearTimeout(retryTimer.current);
    const at = retries.current.nextAt();
    if (at !== undefined && mounted.current) retryTimer.current = setTimeout(() => flushRef.current(), Math.max(0, at - Date.now()));
  }

  /** Hands a finished phrase to the upload path without waiting for it. */
  const sendAudio = useCallback((blob: Blob, startedAt: number) => {
    const corrects = takeCorrection();
    const heard = heardAdd(`áudio de ${((Date.now() - startedAt) / 1000).toFixed(1)} s`);
    void upload({ blob, startedAt, corrects, heard });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upload]);

  // Back online: every kept phrase is due now.
  useEffect(() => {
    const online = () => { retries.current.now(Date.now()); flushRef.current(); };
    window.addEventListener("online", online);
    return () => { window.removeEventListener("online", online); clearTimeout(retryTimer.current); };
  }, []);

  const sendTextRaw = useCallback(async (text: string, source = SOURCE) => {
    const t = text.trim();
    if (!t) return;
    const corrects = takeCorrection();
    const heard = heardAdd(t);
    track(1);
    try {
      const r = await apiPost<{ utterance_id?: string }>(`${V1}/ingest/text?mode=async`, { elder_id: PERSON_ID, source, text: t, ...(corrects ? { corrects_utterance_id: corrects } : {}) });
      if (r.utterance_id) void poll(r.utterance_id, heard); else { heardSet(heard, { status: "empty" }); track(-1); say(NOT_UNDERSTOOD); }
    } catch { heardSet(heard, { status: "failed" }); track(-1); if (corrects) dispatch({ type: "restoreCorrection", utteranceId: corrects }); say("Não consegui enviar agora."); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poll, say, track]);

  // Listening loop. One continuous PCM capture per microphone (an AudioWorklet into a ring buffer): the segmenter only
  // marks where phrases start and end, and each finished phrase is sliced out as a WAV and uploaded in parallel.
  // Nothing about an upload stops the capture. Chrome's own recognition takes over when STT is mock; without
  // AudioWorklet the old MediaRecorder-per-phrase loop runs instead.
  useEffect(() => {
    if (!mic) return;
    let alive = true;
    const { stream, ctx } = mic;
    let useChrome = false;
    let sr: SpeechRec | undefined;
    let stopCapture: (() => void) | undefined;

    const SR = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    apiGet<{ stt?: string }>("/api/voice/health").then((h) => {
      mockStt.current = h.stt === "mock";
      if (alive && mockStt.current && SR) { useChrome = true; onPause.current?.(); startChrome(); }
    }).catch(() => {});

    function startChrome() {
      let restarts = 0;
      const spawn = () => {
        if (!alive || !useChrome) return;
        const r: SpeechRec = new SR();
        r.lang = "pt-BR"; r.continuous = true; r.interimResults = false;
        sr = r;
        r.onresult = (ev) => {
          if (paused.current) return;
          for (let i = ev.resultIndex; i < ev.results.length; i++) if (ev.results[i].isFinal) void sendTextRaw(ev.results[i][0].transcript, "pulseira-web-chrome");
        };
        r.onerror = (ev) => { if (ev.error === "not-allowed" || ev.error === "service-not-allowed") { setDenied(true); useChrome = false; } };
        r.onend = () => { if (alive && useChrome && restarts++ < 200) setTimeout(spawn, 150); };
        try { r.start(); } catch { /* already started */ }
      };
      spawn();
    }

    const loop = { stream, ctx, paused, isChrome: () => useChrome, setLevel, sendAudio, onPause, onResume, micLost };
    loadPcmWorklet(ctx).then(
      () => { if (alive) stopCapture = startPcmLoop(loop); },
      (e) => { voiceDebug.recorder = `pcm erro ${(e as Error)?.name ?? e}`; if (alive) stopCapture = startRecorderLoop(loop); },
    );

    return () => {
      alive = false;
      stopCapture?.();
      try { sr?.stop(); } catch { /* ignore */ }
      onPause.current = undefined;
      onResume.current = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mic]);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; clearTimeout(noticeTimer.current); }; }, []);

  // The 250 ms clock (countdown and window expiry) only runs while an ack window is open.
  const windowOpen = !!ackState.open;
  useEffect(() => {
    if (!windowOpen) return;
    const clock = setInterval(() => { dispatch({ type: "tick", now: Date.now() }); setNow(Date.now()); }, 250);
    return () => clearInterval(clock);
  }, [windowOpen, dispatch]);

  const pressA = useCallback(() => dispatch({ type: "pressA" }), [dispatch]);
  const pressB = useCallback(() => dispatch({ type: "pressB" }), [dispatch]);
  const sendText = useCallback((t: string) => { void sendTextRaw(t); }, [sendTextRaw]);
  const pause = useCallback(() => { paused.current = true; onPause.current?.(); setLevel(0); }, []);
  const resume = useCallback(() => { onResume.current?.(); paused.current = false; }, []);

  const open = ackState.open;
  const state: VoiceState = denied ? "denied" : !mic ? "off" : open ? "window" : ackState.correctNext ? "correcting" : queued > 0 ? "analysing" : "listening";
  const out: VoiceAck | undefined = open && {
    title: open.result.ack.title,
    subtitle: open.result.ack.subtitle,
    urgent: !!open.result.urgent,
    needsConfirmation: !!open.result.needs_confirmation,
    secondsLeft: Math.max(0, Math.ceil((open.endsAt - Date.now()) / 1000)),
  };
  return { state, level, queued, ack: out, notice, pressA, pressB, sendText, pause, resume };
}

/** A phrase on its way to the server (kept in memory for retries, never persisted). */
type Pending = { blob: Blob; startedAt: number; corrects?: string; heard: number };

type Loop = {
  stream: MediaStream;
  ctx: AudioContext;
  paused: { current: boolean };
  isChrome(): boolean;
  setLevel(v: number): void;
  sendAudio(blob: Blob, startedAt: number): void;
  onPause: { current: (() => void) | undefined };
  onResume: { current: (() => void) | undefined };
  micLost: { current: (() => void) | undefined };
};

/**
 * The continuous capture: one AudioWorklet tap on the page's stream, created once per microphone and only rebuilt
 * by the watchdog. Every block goes into the ring; ~100 ms RMS ticks drive the segmenter, which only marks
 * positions. Returns the cleanup.
 */
function startPcmLoop(o: Loop): () => void {
  const { ctx } = o;
  const ring = createRing(PHRASE_RATE * RING_SECONDS);
  const seg = createSegmenter();
  let ticks = 0;
  let start: number | undefined; // ring index where the open phrase begins (pre-roll included)
  let lastSample = performance.now();
  let lastMicAsk = 0;
  let nodes: { src: MediaStreamAudioSourceNode; node: AudioWorkletNode; sink: GainNode } | undefined;

  const onBlock = (ds: ReturnType<typeof createDownsampler>, ticker: ReturnType<typeof createRmsTicker>) => (e: MessageEvent<Float32Array>) => {
    const pcm = ds.push(e.data);
    ring.push(pcm);
    voiceDebug.samples += pcm.length;
    lastSample = performance.now();
    for (const rms of ticker.push(e.data)) {
      o.setLevel(Math.min(1, rms * 7));
      voiceDebug.peak = Math.max(voiceDebug.peak * 0.9, rms); voiceDebug.max = Math.max(voiceDebug.max, rms);
      if (o.paused.current) continue;
      const a = seg.step(rms, ++ticks * TICK_MS);
      voiceDebug.thr = seg.threshold();
      if (o.isChrome()) continue;
      if (a === "start") start = preRollStart(ring.mark(), ring.oldest(), PHRASE_RATE);
      else if (a === "send") {
        voiceDebug.sent++;
        const from = start ?? preRollStart(ring.mark(), ring.oldest(), PHRASE_RATE);
        start = undefined;
        const phrase = ring.slice(from, ring.mark());
        const wav = encodeWav(phrase, PHRASE_RATE);
        o.sendAudio(new Blob([wav.buffer as ArrayBuffer], { type: "audio/wav" }), Date.now() - (phrase.length * 1000) / PHRASE_RATE);
      } else if (a === "discard") { voiceDebug.discarded++; start = undefined; }
    }
  };

  const build = () => {
    teardown();
    try {
      const src = ctx.createMediaStreamSource(o.stream);
      const node = new AudioWorkletNode(ctx, "pcm-tap");
      const sink = ctx.createGain();
      sink.gain.value = 0; // the node must be pulled by the graph to run, but nothing is played
      node.port.onmessage = onBlock(createDownsampler(ctx.sampleRate), createRmsTicker(ctx.sampleRate, TICK_MS));
      src.connect(node).connect(sink).connect(ctx.destination);
      nodes = { src, node, sink };
      lastSample = performance.now();
      voiceDebug.recorder = "pcm on"; voiceDebug.mime = "audio/wav";
    } catch (e) { voiceDebug.recorder = `pcm erro ${(e as Error)?.name ?? e}`; }
  };
  function teardown() {
    if (!nodes) return;
    nodes.node.port.onmessage = null;
    try { nodes.src.disconnect(); nodes.node.disconnect(); nodes.sink.disconnect(); } catch { /* already gone */ }
    nodes = undefined;
  }

  // Watchdog for all-day listening: a suspended context is resumed, a stalled tap is rebuilt, an ended track asks
  // the route for a new microphone (which remounts this loop with the new stream).
  const watchdog = setInterval(() => {
    if (ctx.state !== "running") { void ctx.resume().catch(() => {}); return; }
    const t = o.stream.getAudioTracks()[0];
    const now = performance.now();
    if (!t || t.readyState === "ended") {
      if (now - lastMicAsk >= MIC_RETRY_MS) { lastMicAsk = now; voiceDebug.recoveries++; voiceDebug.recorder = "pcm sem mic"; o.micLost.current?.(); }
      return;
    }
    if (now - lastSample > STALL_MS) { voiceDebug.recoveries++; build(); }
  }, WATCHDOG_MS);

  o.onPause.current = () => { seg.reset(); start = undefined; };
  o.onResume.current = () => { seg.reset(); start = undefined; };
  build();
  return () => { clearInterval(watchdog); teardown(); };
}

/** Fallback without AudioWorklet: one MediaRecorder per phrase, cut by the segmenter from an analyser. */
function startRecorderLoop(o: Loop): () => void {
  const { stream, ctx } = o;
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  const src = ctx.createMediaStreamSource(stream);
  src.connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  const seg = createSegmenter();
  let rec: { r: MediaRecorder; chunks: Blob[]; mime: string; startedAt: number } | undefined;

  function startRecorder() {
    if (typeof MediaRecorder === "undefined") voiceDebug.recorder = "sem MediaRecorder";
    if (rec || o.isChrome() || o.paused.current || typeof MediaRecorder === "undefined") return;
    const mime = MIMES.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
    try {
      const r = new MediaRecorder(stream, mime ? { mimeType: mime } : {});
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      r.start(250);
      rec = { r, chunks, mime: r.mimeType || mime, startedAt: Date.now() };
      voiceDebug.mime = rec.mime; voiceDebug.recorder = "mediarecorder on";
    } catch (e) { voiceDebug.recorder = `erro ${(e as Error)?.name ?? e}`; /* no recorder: the text fallback still works */ }
  }
  function stopRecorder(send: boolean) {
    const cur = rec;
    rec = undefined;
    if (!cur) return;
    cur.r.onstop = () => { if (send) o.sendAudio(new Blob(cur.chunks, { type: cur.mime || "audio/webm" }), cur.startedAt); };
    try { cur.r.stop(); } catch { /* already stopped */ }
  }
  o.onPause.current = () => { stopRecorder(false); seg.reset(); };
  o.onResume.current = () => seg.reset();

  startRecorder();
  const t0 = performance.now();
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    const rms = Math.sqrt(sum / buf.length);
    o.setLevel(Math.min(1, rms * 7));
    voiceDebug.peak = Math.max(voiceDebug.peak * 0.9, rms); voiceDebug.max = Math.max(voiceDebug.max, rms);
    if (o.paused.current) return;
    if (o.isChrome()) { stopRecorder(false); return; }
    if (!rec) startRecorder();
    const a = seg.step(rms, performance.now() - t0);
    voiceDebug.thr = seg.threshold();
    if (a === "send") { voiceDebug.sent++; stopRecorder(true); startRecorder(); }
    else if (a === "discard") { voiceDebug.discarded++; stopRecorder(false); startRecorder(); }
  }, TICK_MS);

  return () => {
    clearInterval(timer);
    stopRecorder(false);
    try { src.disconnect(); } catch { /* ignore */ }
  };
}
