import { useCallback, useEffect, useRef, useState } from "react";
import { PERSON_ID, apiGet, apiPost, apiPostRaw } from "../../lib/api";
import { NOT_UNDERSTOOD, POLL_MS, SOURCE, audioQuery, pollStep, type Utterance } from "./request";
import { ackReducer, initialAck, type AckAction, type AckState } from "./ack";
import { createSegmenter } from "./vad";

const V1 = "/api/voice/v1";
const TICK_MS = 100;
const NOTICE_MS = 6000;
const MIMES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];

/** Counters for the `?dev=1` diagnostics line; not used by the listening logic. */
export const voiceDebug = { mime: "", recorder: "none", sent: 0, discarded: 0, uploadError: "", peak: 0, max: 0, thr: 0 };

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
 * `pause()` only stops cutting phrases (the tracks stay open) and `resume()` starts a fresh one.
 * Port of the lab watch's listening part, without spoken output.
 */
export function useVoice(mic: { stream: MediaStream; ctx: AudioContext } | undefined): Voice {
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
  const segRef = useRef<ReturnType<typeof createSegmenter>>(undefined);
  const stopRec = useRef<(() => void) | undefined>(undefined);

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

  const sendAudio = useCallback(async (blob: Blob, startedAt: number) => {
    const corrects = takeCorrection();
    const q = audioQuery({ recordedAt: startedAt, correctsUtteranceId: corrects });
    const heard = heardAdd(`áudio de ${((Date.now() - startedAt) / 1000).toFixed(1)} s`);
    track(1);
    try {
      const r = await apiPostRaw<{ utterance_id?: string }>(`${V1}/ingest/audio?${q}`, blob, blob.type || "audio/webm");
      if (r.utterance_id) void poll(r.utterance_id, heard); else { heardSet(heard, { status: "empty" }); track(-1); say(NOT_UNDERSTOOD); }
    } catch (e) { heardSet(heard, { status: "failed" }); voiceDebug.uploadError = String((e as Error)?.message ?? e).slice(0, 80); track(-1); if (corrects) dispatch({ type: "restoreCorrection", utteranceId: corrects }); say("Não consegui enviar agora."); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poll, say, track]);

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

  // Listening loop: one MediaRecorder per phrase, cut by the segmenter; or Chrome's recognition when STT is mock.
  useEffect(() => {
    if (!mic) return;
    let alive = true;
    const { stream, ctx } = mic;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    const src = ctx.createMediaStreamSource(stream);
    src.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    const seg = createSegmenter();
    segRef.current = seg;
    let useChrome = false;
    let rec: { r: MediaRecorder; chunks: Blob[]; mime: string; startedAt: number } | undefined;
    let sr: SpeechRec | undefined;

    const SR = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    apiGet<{ stt?: string }>("/api/voice/health").then((h) => {
      mockStt.current = h.stt === "mock";
      if (alive && mockStt.current && SR) { useChrome = true; stopRecorder(false); startChrome(); }
    }).catch(() => {});

    function startRecorder() {
      if (typeof MediaRecorder === "undefined") voiceDebug.recorder = "sem MediaRecorder";
      if (rec || useChrome || paused.current || typeof MediaRecorder === "undefined") return;
      const mime = MIMES.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
      try {
        const r = new MediaRecorder(stream, mime ? { mimeType: mime } : {});
        const chunks: Blob[] = [];
        r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
        r.start(250);
        rec = { r, chunks, mime: r.mimeType || mime, startedAt: Date.now() };
        voiceDebug.mime = rec.mime; voiceDebug.recorder = "on";
      } catch (e) { voiceDebug.recorder = `erro ${(e as Error)?.name ?? e}`; /* no recorder: the text fallback still works */ }
    }
    function stopRecorder(send: boolean) {
      const cur = rec;
      rec = undefined;
      if (!cur) return;
      cur.r.onstop = () => { if (send) void sendAudio(new Blob(cur.chunks, { type: cur.mime || "audio/webm" }), cur.startedAt); };
      try { cur.r.stop(); } catch { /* already stopped */ }
    }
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
    stopRec.current = () => stopRecorder(false);

    startRecorder();
    const t0 = performance.now();
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const rms = Math.sqrt(sum / buf.length);
      setLevel(Math.min(1, rms * 7));
      voiceDebug.peak = Math.max(voiceDebug.peak * 0.9, rms); voiceDebug.max = Math.max(voiceDebug.max, rms);
      if (paused.current) return;
      if (!rec && !useChrome) startRecorder();
      const a = seg.step(rms, performance.now() - t0);
      voiceDebug.thr = seg.threshold();
      if (useChrome) return;
      if (a === "send") { voiceDebug.sent++; stopRecorder(true); startRecorder(); }
      else if (a === "discard") { voiceDebug.discarded++; stopRecorder(false); startRecorder(); }
    }, TICK_MS);

    return () => {
      alive = false;
      clearInterval(timer);
      stopRecorder(false);
      try { sr?.stop(); } catch { /* ignore */ }
      try { src.disconnect(); } catch { /* ignore */ }
      stopRec.current = undefined;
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
  const pause = useCallback(() => { paused.current = true; stopRec.current?.(); segRef.current?.reset(); setLevel(0); }, []);
  const resume = useCallback(() => { segRef.current?.reset(); paused.current = false; }, []);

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
