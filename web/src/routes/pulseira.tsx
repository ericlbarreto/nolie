import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { IncidentView, Overview, ServerCommand } from "@nolie/shared";
import { easeOutSoft } from "../components/motion";
import { demoActions } from "../lib/demo-store";
import { ACCESS_CODE, API_URL, ApiError, DEVICE_ID, PERSON_ID, apiGet, connectDashboard, wsUrl } from "../lib/api";
import { expireSession, getBoot } from "../lib/session";
import { pulseiraMode } from "../features/onboarding/gate";
import { isEmbeddedBrowser, pulseiraEntry, withoutCode } from "../features/onboarding/entry";
import { PulseiraEmbedded, PulseiraNoSession, PulseiraPairing } from "../features/onboarding/pulseira-pairing";
import { isFinal } from "../features/painel/map";
import {
  CHECK_WAIT_MS,
  NOTED_MS,
  RECORDING_MS,
  SIMULATED_FALL,
  adoptOpen,
  ajudaView,
  countdownSeconds,
  initialPulseira,
  isInAppBrowser,
  micDeniedText,
  pickIncident,
  pulseiraReducer,
  resyncIncident,
  statusLabel,
  type ConnStatus,
  type PulseiraAction,
  type PulseiraEffect,
  type PulseiraState,
} from "../features/pulseira/machine";
import { ClockHeader, Footer, Notice, PillButton, QuietLink, StatusRow, TitleHeader } from "../features/pulseira/chrome";
import {
  AjudaBody,
  AnotadoBody,
  LiveNote,
  GravandoBody,
  LiveAjudaBody,
  LocationCard,
  ProntaBody,
  QuedaBody,
  StartBody,
  VerifyingBody,
} from "../features/pulseira/screens";
import { useAlertFeedback } from "../features/pulseira/feedback";
import { PHONE_THRESHOLDS_VERSION, useFallSensor, type FallOutput } from "../features/pulseira/motion";
import { createDeviceClient, type DeviceClient, type DeviceEventBody } from "../features/pulseira/device";
import { createAudioContext, micErrorState, openMic } from "../features/pulseira/mic";
import { useVoice, voiceDebug } from "../features/pulseira/voice";
import { locationDebug, useLocationSharing } from "../features/pulseira/location";
import { recordClip } from "../features/pulseira/clip";
import { DevPanel } from "../features/pulseira/dev-panel";

function PhoneIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden className="shrink-0 text-ink">
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="8" y="3" width="8" height="18" rx="2" />
        <path d="M4 8v8" />
        <path d="M20 8v8" />
        <path d="M11 18h2" />
      </g>
    </svg>
  );
}

/**
 * With `VITE_API_URL` the phone is the wristband; without it, the local demo of the screens. In evaluator mode a
 * pairing link (`?c=<código>`) is settled first (exchanged and reloaded, or refused inside another app's browser);
 * without the evaluator's code it connects nothing (no demo ids go out).
 */
export default function Pulseira() {
  const [entry] = useState(() => {
    const e = pulseiraEntry({
      hasApi: API_URL !== undefined,
      required: getBoot().required,
      code: new URLSearchParams(window.location.search).get("c") ?? undefined,
      savedCode: ACCESS_CODE,
      embedded: isEmbeddedBrowser(navigator.userAgent),
    });
    // This browser already holds that code: only take it out of the address.
    if (e.kind === "strip") {
      const { pathname, search, hash } = window.location;
      window.history.replaceState(window.history.state, "", `${pathname}${withoutCode(search)}${hash}`);
    }
    return e;
  });
  if (entry.kind === "exchange") return <PulseiraPairing code={entry.code} />;
  if (entry.kind === "embedded") return <PulseiraEmbedded />;
  const mode = pulseiraMode(API_URL, getBoot(), ACCESS_CODE);
  if (mode === "no-session") return <PulseiraNoSession />;
  return mode === "live" ? <LivePulseira /> : <DemoPulseira />;
}

function Shell({ headerKey, header, status, banners, stateKey, children }: { headerKey: string; header: React.ReactNode; status: React.ReactNode; banners?: React.ReactNode; stateKey: string; children: React.ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <div className="min-h-dvh bg-bg">
      <main className="mx-auto flex min-h-dvh w-full max-w-[390px] flex-col overflow-x-clip bg-bg font-sans text-ink">
        <div key={headerKey}>{header}</div>
        {status}
        {banners}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={stateKey}
            className="flex flex-1 flex-col"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{ duration: 0.3, ease: easeOutSoft }}
          >
            {children}
          </motion.div>
        </AnimatePresence>
      </main>
    </div>
  );
}

/* ============================================================== local demo (no API) */

/** The answer window of the local demo: 5 s for the Hack Brasil final demo (was 30). */
const DEMO_COUNTDOWN_SECONDS = 5;

const demoStatus: Record<PulseiraState["kind"], { label: string; tone: "primary" | "urgent" }> = {
  pronta: { label: "Conectada ao painel", tone: "primary" },
  gravando: { label: "Microfone ligado", tone: "primary" },
  anotado: { label: "Conectada ao painel", tone: "primary" },
  verifying: { label: "Ouvindo sua resposta", tone: "urgent" },
  possivel_queda: { label: "Ouvindo sua resposta", tone: "urgent" },
  ajuda_acionada: { label: "Conectada ao painel", tone: "primary" },
};

function DemoPulseira() {
  const [state, dispatch] = useReducer(pulseiraReducer, initialPulseira);
  const { alert } = useAlertFeedback();

  const speech = useCallback(() => dispatch({ type: "speech_detected" }), []);
  const fall = useCallback(
    () => dispatch({ type: "fall_detected", now: Date.now(), seconds: DEMO_COUNTDOWN_SECONDS, fall: SIMULATED_FALL, verify: false }),
    [],
  );
  const help = useCallback(() => dispatch({ type: "help", now: Date.now() }), []);

  // Automatic transitions: the pause ends the recording, the note fades back to listening.
  useEffect(() => {
    if (state.kind === "gravando") {
      const id = window.setTimeout(() => dispatch({ type: "speech_ended" }), RECORDING_MS);
      return () => window.clearTimeout(id);
    }
    if (state.kind === "anotado") {
      const id = window.setTimeout(() => dispatch({ type: "cancel" }), NOTED_MS);
      return () => window.clearTimeout(id);
    }
    if (state.kind === "possivel_queda") {
      const id = window.setTimeout(() => dispatch({ type: "timeout", now: Date.now() }), Math.max(0, state.deadline - Date.now()));
      return () => window.clearTimeout(id);
    }
  }, [state]);

  // Side effects of entering a state.
  const fallKey = state.kind === "possivel_queda" ? state.startedAt : null;
  useEffect(() => {
    if (fallKey !== null) alert();
  }, [fallKey]);
  const helpKey = state.kind === "ajuda_acionada" ? state.at : null;
  useEffect(() => {
    if (helpKey !== null) demoActions.startIncident();
  }, [helpKey]);

  const status = demoStatus[state.kind];
  const headerKey = state.kind === "possivel_queda" ? "queda" : state.kind === "ajuda_acionada" ? "ajuda" : "clock";

  return (
    <Shell
      headerKey={headerKey}
      header={
        <>
          {headerKey === "clock" && <ClockHeader />}
          {headerKey === "queda" && <TitleHeader title="Possível queda" tone="urgent" />}
          {headerKey === "ajuda" && <TitleHeader title="Avisamos a Maria" tone="paper" />}
        </>
      }
      status={<StatusRow label={status.label} tone={status.tone} />}
      stateKey={state.kind}
    >
      {state.kind === "pronta" && (
        <>
          <ProntaBody onDevSpeech={speech} />
          <Footer>
            <PillButton onClick={fall}>
              <PhoneIcon />
              Simular queda
            </PillButton>
            <QuietLink onClick={speech}>Simular fala</QuietLink>
          </Footer>
        </>
      )}

      {state.kind === "gravando" && (
        <>
          <GravandoBody />
          <Footer>
            <PillButton onClick={() => dispatch({ type: "cancel" })}>Cancelar</PillButton>
          </Footer>
        </>
      )}

      {state.kind === "anotado" && (
        <>
          <AnotadoBody />
          <Footer>
            <div className="flex gap-3">
              <PillButton className="flex-1" onClick={speech}>
                Corrigir
              </PillButton>
              <PillButton tone="solid" className="flex-1" onClick={() => dispatch({ type: "cancel" })}>
                Certo
              </PillButton>
            </div>
          </Footer>
        </>
      )}

      {state.kind === "possivel_queda" && (
        <>
          <QuedaBody startedAt={state.startedAt} deadline={state.deadline} onOk={() => dispatch({ type: "im_ok" })} />
          <Footer>
            <PillButton tone="urgent" onClick={help}>
              Preciso de ajuda agora
            </PillButton>
          </Footer>
        </>
      )}

      {state.kind === "ajuda_acionada" && (
        <>
          <AjudaBody at={state.at} />
          <Footer>
            <PillButton
              onClick={() => {
                demoActions.falseAlarm();
                dispatch({ type: "reset" });
              }}
            >
              Estou bem, foi engano
            </PillButton>
          </Footer>
        </>
      )}
    </Shell>
  );
}

/* ============================================================== the phone as the wristband */

type Mic = { stream: MediaStream; ctx: AudioContext };
type Policy = { triage_wait_s?: number; steps?: { caregiver_id: string; caregiver_name?: string }[] };

const HIDDEN_NOTICE_MS = 8000;
/** While help is on the way, the incident is re-read this often in case a push was missed. */
const AJUDA_POLL_MS = 20_000;
const isFallKind = (k: PulseiraState["kind"]) => k === "verifying" || k === "possivel_queda" || k === "ajuda_acionada";

async function keepScreenOn(): Promise<void> {
  try {
    const wl = (navigator as Navigator & { wakeLock?: { request(t: "screen"): Promise<unknown> } }).wakeLock;
    await wl?.request("screen");
  } catch {
    /* not supported or refused: the "Mantenha esta tela aberta" line covers it */
  }
}

function LivePulseira() {
  const [state, setState] = useState<PulseiraState>(initialPulseira);
  const machine = useRef<PulseiraState>(initialPulseira);
  const [started, setStarted] = useState(false);
  const [mic, setMic] = useState<Mic>();
  const [micError, setMicError] = useState<"denied" | "unavailable">();
  const [conn, setConn] = useState<ConnStatus>("connecting");
  const [seenOffline, setSeenOffline] = useState(false);
  const [seconds, setSeconds] = useState(() => countdownSeconds(undefined));
  const [names, setNames] = useState<Record<string, string>>({});
  const [incident, setIncident] = useState<IncidentView>();
  const [message, setMessage] = useState<{ text: string; seconds: number; key: number }>();
  const [hiddenNotice, setHiddenNotice] = useState(false);
  const [locationDismissed, setLocationDismissed] = useState(false);
  const [, setTick] = useState(0);

  // The microphone track ended (iOS can end it after a call or a long lock): open a new one on the same context.
  const reopenMic = useCallback(() => {
    const ctx = live.current.mic?.ctx;
    if (!ctx) return;
    openMic(ctx).then((m) => setMic(m)).catch((e) => setMicError(micErrorState(e)));
  }, []);
  const voice = useVoice(mic, reopenMic);
  const location = useLocationSharing();
  const feedback = useAlertFeedback(mic?.ctx);

  // Safety net: if iOS still suspends the audio context (call, lock, Siri), the next tap anywhere wakes it up.
  useEffect(() => {
    const ctx = mic?.ctx;
    if (!ctx) return;
    const wake = () => { if (ctx.state !== "running") void ctx.resume().catch(() => {}); };
    document.addEventListener("pointerdown", wake);
    return () => document.removeEventListener("pointerdown", wake);
  }, [mic]);

  // Refs read by callbacks that outlive a render (socket handlers, the effect performer).
  const device = useRef<DeviceClient>(undefined);
  /**
   * The `fall_detected` id of the current fall, settled by the chain once that event is queued. Each answer
   * captures the promise of its own fall, so a newer fall cannot change where an older answer goes.
   * `undefined` (an adopted incident) lets the server pick the device's open incident.
   */
  const fallId = useRef<Promise<string | undefined>>(Promise.resolve(undefined));
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  /** A clip is recording or uploading (the server keeps one per socket). */
  const clipBusy = useRef(false);
  /** The clip's 30 s recording is still running (listening stays paused until it stops). */
  const recording = useRef(false);
  const live = useRef({ voice, location, mic, micError, feedback, seconds });
  /** Settles once the escalation policy was read (or failed): the answer window is known then. */
  const policyRead = useRef<Promise<unknown>>(Promise.resolve());
  live.current = { voice, location, mic, micError, feedback, seconds };

  const send = (e: DeviceEventBody) => device.current?.send(e);

  /** Runs what the reducer asked for, in order. Device events go through one chain so the fall is always first. */
  const perform = useCallback((effects: PulseiraEffect[]) => {
    const later = (fn: () => unknown) => {
      chain.current = chain.current.then(fn).catch(() => {});
    };
    for (const fx of effects) {
      switch (fx.kind) {
        case "pause_listening":
          live.current.voice.pause();
          break;
        case "send_fall": {
          let settle!: (id: string | undefined) => void;
          fallId.current = new Promise((r) => (settle = r));
          setIncident(undefined);
          later(async () => {
            let id: string | undefined;
            try {
              await live.current.location.sendNow(); // ≤ 2.5 s, so the alert has a fresh place
              id = send({ type: "fall_detected", ...fx.fall });
            } finally {
              settle(id); // always, or the answers of this fall would wait forever
            }
            const m = live.current.mic;
            if (id && m && device.current && !clipBusy.current) {
              clipBusy.current = true;
              recording.current = true;
              const onRecorded = () => {
                recording.current = false;
                live.current.voice.resume(); // listening is back when the 30 s end, not when the upload is acked
              };
              void recordClip({ mic: m, device: device.current, incidentRef: id, onRecorded }).finally(() => {
                clipBusy.current = false;
              });
            } else if (!recording.current) {
              live.current.voice.resume();
            }
          });
          break;
        }
        case "send_checked": {
          const ref = fallId.current;
          later(async () => send({ type: "fall_checked", incident_ref: await ref, calm: fx.calm, mad_g: fx.mad_g, gyro_median_dps: fx.gyro_median_dps }));
          break;
        }
        case "triage_answer": {
          const ref = fallId.current;
          later(async () => send({ type: "triage_answer", incident_ref: await ref, answer: fx.answer }));
          break;
        }
        case "fall_confirmed": {
          const ref = fallId.current;
          later(async () => send({ type: "fall_confirmed", incident_ref: await ref, impact_g: fx.impact_g }));
          break;
        }
      }
    }
  }, []);

  const dispatch = useCallback(
    (a: PulseiraAction) => {
      const next = pulseiraReducer(machine.current, a);
      if (next === machine.current) return;
      machine.current = next;
      setState(next);
      if (next.emit) perform(next.emit);
    },
    [perform],
  );

  // The incident followed for this fall, mirrored for the resync (which runs outside renders).
  const incidentRef = useRef<IncidentView>(undefined);
  incidentRef.current = incident;

  /** Re-reads the incident from the server: a push lost while the socket was down must not keep the page in a fall. */
  const resync = useCallback(async () => {
    if (!isFallKind(machine.current.kind)) return;
    const id = incidentRef.current?.id;
    let fetched: IncidentView | "gone" | undefined;
    try {
      fetched = id
        ? await apiGet<IncidentView>(`/api/incidents/${id}`)
        : ((await apiGet<Overview>(`/api/persons/${PERSON_ID}/overview`)).active_incident ?? undefined);
    } catch (e) {
      if (id && e instanceof ApiError && e.status === 404) fetched = "gone";
      else return; // offline: try again on the next trigger
    }
    if (fetched === undefined || !isFallKind(machine.current.kind) || incidentRef.current?.id !== id) return;
    const r = resyncIncident(incidentRef.current, fetched, DEVICE_ID);
    incidentRef.current = r.incident;
    setIncident(r.incident);
    if (r.action) dispatch(r.action);
  }, [dispatch]);

  const onSensor = useCallback(
    (o: FallOutput) => {
      if (o.kind === "detected") {
        dispatch({
          type: "fall_detected",
          now: Date.now(),
          seconds: live.current.seconds,
          fall: { impact_g: o.impact_g, trigger: o.trigger, free_fall_ms: o.free_fall_ms, thresholds_version: PHONE_THRESHOLDS_VERSION },
          verify: true,
        });
      } else {
        dispatch({ type: "fall_checked", now: Date.now(), calm: o.calm, mad_g: o.mad_g, gyro_median_dps: o.gyro_median_dps });
      }
    },
    [dispatch],
  );
  const sensor = useFallSensor(onSensor);

  const onCommand = useCallback((c: ServerCommand) => {
    if (c.name === "show_message") setMessage({ text: c.args.text, seconds: c.args.seconds, key: Date.now() });
    else if (c.name === "ring") live.current.feedback.ring(c.args.seconds);
  }, []);

  // The wristband's connection (heartbeats without battery), the policy and the incident pushes.
  useEffect(() => {
    const client = createDeviceClient({
      url: wsUrl("/ws/device"),
      deviceId: DEVICE_ID,
      access: ACCESS_CODE,
      onUnauthorized: expireSession,
      onCommand,
      onStatus: (s) => {
        setConn(s);
        if (s === "offline") setSeenOffline(true);
      },
    });
    device.current = client;
    let alive = true;
    policyRead.current = apiGet<Policy>(`/api/persons/${PERSON_ID}/escalation-policy`)
      .then((p) => {
        if (!alive) return;
        setSeconds(countdownSeconds(p));
        setNames(Object.fromEntries((p.steps ?? []).map((s) => [s.caregiver_id, s.caregiver_name ?? s.caregiver_id])));
      })
      .catch(() => {}); // 404 or offline: DEFAULT_TRIAGE_WAIT_S (5 s)
    const stop = connectDashboard((ev) => {
      if (ev.type !== "incident_updated" || !isFallKind(machine.current.kind)) return;
      const inc = (ev as { incident?: IncidentView }).incident;
      if (inc) setIncident((prev) => pickIncident(prev, inc, DEVICE_ID));
    }, () => void resync());
    return () => {
      alive = false;
      stop();
      client.close();
      device.current = undefined;
    };
  }, [onCommand, resync]);

  /**
   * After a reload or a closed tab, an incident of this wristband may still wait for an answer (the server has
   * no triage timer): the next fall would only be a repeat of it. Once started and online, take it back with
   * a fresh window, once per page load.
   */
  const adopted = useRef(false);
  useEffect(() => {
    if (!started || conn !== "online" || adopted.current) return;
    adopted.current = true;
    void (async () => {
      await policyRead.current; // the window comes from the policy
      let open: IncidentView | null | undefined;
      try {
        open = (await apiGet<Overview>(`/api/persons/${PERSON_ID}/overview`)).active_incident;
      } catch {
        adopted.current = false; // offline: try again on the next connect
        return;
      }
      const action = adoptOpen(open, DEVICE_ID, Date.now(), live.current.seconds);
      if (!action || !open || isFallKind(machine.current.kind)) return;
      // The view does not carry the incident's device event id: with no incident_ref, the server sends the
      // answer to the device's latest open incident, which is this one.
      fallId.current = Promise.resolve(undefined);
      incidentRef.current = open;
      setIncident(open);
      dispatch(action);
    })();
  }, [started, conn, dispatch]);

  // A caregiver closed the incident: the wristband goes back to listening.
  useEffect(() => {
    if (incident && isFinal(incident.status)) dispatch({ type: "fall_dismissed" });
  }, [incident, dispatch]);

  // Timers of the fall states. The silent fall ends in fall_confirmed (Decision 1).
  useEffect(() => {
    if (state.kind === "verifying") {
      const id = window.setTimeout(() => dispatch({ type: "check_missing", now: Date.now() }), CHECK_WAIT_MS);
      return () => window.clearTimeout(id);
    }
    if (state.kind === "possivel_queda") {
      const id = window.setTimeout(() => dispatch({ type: "timeout", now: Date.now() }), Math.max(0, state.deadline - Date.now()));
      return () => window.clearTimeout(id);
    }
    if (state.kind === "ajuda_acionada") {
      const id = window.setTimeout(() => setTick((t) => t + 1), Math.max(0, state.at + 10_000 - Date.now()) + 50);
      const poll = window.setInterval(() => void resync(), AJUDA_POLL_MS);
      return () => {
        window.clearTimeout(id);
        window.clearInterval(poll);
      };
    }
  }, [state, dispatch, resync]);

  const fallKey = state.kind === "possivel_queda" ? state.startedAt : null;
  useEffect(() => {
    if (fallKey !== null) live.current.feedback.alert();
  }, [fallKey]);

  // show_message: the text for its seconds.
  useEffect(() => {
    if (!message) return;
    const id = window.setTimeout(() => setMessage(undefined), message.seconds * 1000);
    return () => window.clearTimeout(id);
  }, [message]);

  // Back to the front: screen on again, reconnect now, audio resumed, a missed deadline caught up.
  useEffect(() => {
    let timer: number | undefined;
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      if (started) void keepScreenOn();
      device.current?.reconnectNow();
      void live.current.mic?.ctx.resume().catch(() => {});
      dispatch({ type: "timeout", now: Date.now() });
      void resync();
      if (started) {
        setHiddenNotice(true);
        window.clearTimeout(timer);
        timer = window.setTimeout(() => setHiddenNotice(false), HIDDEN_NOTICE_MS);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearTimeout(timer);
    };
  }, [started, dispatch, resync]);

  /** One tap: motion first (iOS needs requestPermission as the first call), then the mic, then the wake lock. */
  const begin = () => {
    const motionReady = sensor.enable();
    // Created in the tap itself (after motion's requestPermission call, before any await) so iOS lets it run.
    const ctx = createAudioContext();
    const micReady = openMic(ctx)
      .then((m) => setMic(m))
      .catch((e) => setMicError(micErrorState(e)));
    void keepScreenOn();
    setStarted(true);
    void Promise.all([motionReady, micReady]);
  };

  const simulate = () =>
    dispatch({ type: "fall_detected", now: Date.now(), seconds: live.current.seconds, fall: SIMULATED_FALL, verify: false });
  const help = () => dispatch({ type: "help", now: Date.now() });

  const showDev = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("dev") === "1";
  const lastAckedId = useCallback(() => device.current?.lastAckedId(), []);
  const diag = useCallback(() => {
    const m = live.current.mic;
    const v = voiceDebug;
    return [
      `mic:${m ? "ok" : (live.current.micError ?? "—")}`,
      `audio:${m?.ctx.state ?? "—"}`,
      `track:${m?.stream.getAudioTracks()[0]?.readyState ?? "—"}${m?.stream.getAudioTracks()[0]?.muted ? "/mudo" : ""}`,
      `nível:${v.peak.toFixed(3)} máx:${v.max.toFixed(3)} limiar:${v.thr.toFixed(3)}`,
      `voz:${live.current.voice.state}`,
      `grav:${v.recorder} ${v.mime}`,
      `pcm:${Math.round(v.samples / 16000)}s rec:${v.recoveries}`,
      `frases:${v.sent} desc:${v.discarded}${v.retrying ? ` reenviar:${v.retrying}` : ""}${v.dropped ? ` perdidas:${v.dropped}` : ""}`,
      v.uploadError && `erro:${v.uploadError}`,
      locationDebug.lastError && `geo:${locationDebug.lastError}`,
    ].filter(Boolean).join(" · ");
  }, []);

  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const urgent = state.kind === "verifying" || state.kind === "possivel_queda";
  const headerKey = urgent ? "queda" : state.kind === "ajuda_acionada" ? "ajuda" : "clock";
  const micDenied = micError === "denied" || voice.state === "denied";
  // Only what changes the body: understanding a phrase or an ack window is LiveNote's overlay, not a new screen.
  const listenKey = state.kind === "pronta" ? `pronta-${micDenied ? "denied" : micError ? "deaf" : mic ? "on" : "waiting"}` : state.kind;

  const banners = (
    <>
      {seenOffline && conn !== "online" && <Notice tone="urgent">Sem conexão. Tentando enviar…</Notice>}
      {message && <Notice key={message.key}>{message.text}</Notice>}
      {hiddenNotice && <Notice>Mantenha esta tela aberta.</Notice>}
    </>
  );

  return (
    <Shell
      headerKey={headerKey}
      header={
        <>
          {headerKey === "clock" && <ClockHeader />}
          {headerKey === "queda" && <TitleHeader title="Possível queda" tone="urgent" />}
          {headerKey === "ajuda" && <TitleHeader title="Pedimos ajuda" tone="paper" />}
        </>
      }
      status={<StatusRow label={statusLabel(conn)} tone={urgent ? "urgent" : "primary"} />}
      banners={banners}
      stateKey={started ? listenKey : "start"}
    >
      {showDev && (
        <DevPanel conn={conn} location={location.state} lastAckedId={lastAckedId} onSendText={voice.sendText} onSimulateFall={simulate} diag={diag} />
      )}

      {!started && (
        <>
          <StartBody inAppBrowser={isInAppBrowser(ua)} />
          <Footer>
            <PillButton tone="solid" onClick={begin}>
              Começar
            </PillButton>
          </Footer>
        </>
      )}

      {started && state.kind === "pronta" && (
        <>
          {/* Always the listening circle: understanding a phrase never replaces it (the mic keeps cutting phrases). */}
          <ProntaBody
            deaf={!!micError}
            waiting={!mic && !micError}
            hint={!mic && !micError ? "Toque em Permitir para a pulseira ouvir você." : micError && sensor.state === "on" ? "A detecção de queda continua ligada." : undefined}
          />
          <LiveNote analysing={voice.queued > 0} ack={voice.ack} />
          {voice.notice && <Notice>{voice.notice}</Notice>}
          {micDenied && <Notice tone="urgent">{micDeniedText(ua)}</Notice>}
          {micError === "unavailable" && <Notice tone="urgent">O microfone não está disponível neste celular.</Notice>}
          {sensor.state === "denied" && (
            <Notice tone="urgent">A detecção de queda está desligada. Recarregue a página e toque em Permitir. Você ainda pode usar Simular queda.</Notice>
          )}
          {sensor.state === "unsupported" && <Notice tone="urgent">A detecção de queda não funciona neste aparelho. Você ainda pode usar Simular queda.</Notice>}
          <div className="h-4" />
          <LocationCard
            state={location.state}
            dismissed={locationDismissed}
            onShare={location.start}
            onDismiss={() => setLocationDismissed(true)}
            onStop={location.stop}
          />
          <Footer>
            <PillButton onClick={simulate}>
              <PhoneIcon />
              Simular queda
            </PillButton>
          </Footer>
        </>
      )}

      {started && state.kind === "verifying" && (
        <>
          <VerifyingBody />
          <Footer>
            <PillButton tone="urgent" onClick={help}>
              Preciso de ajuda agora
            </PillButton>
          </Footer>
        </>
      )}

      {started && state.kind === "possivel_queda" && (
        <>
          <QuedaBody startedAt={state.startedAt} deadline={state.deadline} who="a família" onOk={() => dispatch({ type: "im_ok" })} />
          <Footer>
            <PillButton tone="urgent" onClick={help}>
              Preciso de ajuda agora
            </PillButton>
          </Footer>
        </>
      )}

      {started && state.kind === "ajuda_acionada" && (
        <>
          <LiveAjudaBody view={ajudaView(incident, state.at, Date.now())} incident={incident} names={names} />
          <Footer>
            {/* Decision 6: a device cannot cancel once escalating; a false alarm is the family's call. */}
            <p className="m-0 text-center text-base leading-normal font-semibold text-ink">Se foi engano, avise a família pelo telefone.</p>
          </Footer>
        </>
      )}
    </Shell>
  );
}
