import { useEffect, useState, useSyncExternalStore } from "react";
import { Link, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import type { IncidentView } from "@nolie/shared";
import { demoActions, useDemo } from "../../lib/demo-store";
import { ApiError, API_URL, apiPost, CAREGIVER_ID } from "../../lib/api";
import { isFinal, actionError, placeFrom, type Place } from "../painel/map";
import { useIncident, useOverview, usePainelLive } from "../painel/live";
import { easeOutSoft } from "../../components/motion";
import { AlertHeader } from "./header";
import { Escalation } from "./escalation";
import { MotionChart } from "./motion-chart";
import { ClipCard, Triage } from "./triage";
import { caregiverNames, CLIP_SECONDS, clipWaitLeft, audioPlacement, clipSource, escalationRows, getIncident, hhmm, resolvedSummary } from "./data";

const MD = "(min-width: 768px)";
function useIsDesktop(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(MD);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(MD).matches,
    () => true,
  );
}

/** "há 3 minutos" / "há 3 min", ticking every 30 s. */
function useAgo(startedAt: string) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const min = Math.max(1, Math.round((now - new Date(startedAt).getTime()) / 60_000));
  if (min < 60) return { long: `há ${min} ${min === 1 ? "minuto" : "minutos"}`, short: `há ${min} min` };
  const h = Math.round(min / 60);
  return { long: `há ${h} ${h === 1 ? "hora" : "horas"}`, short: `há ${h} h` };
}

function SamuCard({ desktop }: { desktop: boolean }) {
  return (
    <motion.section
      key="samu"
      initial={false}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.4, ease: easeOutSoft }}
      className={`flex flex-col gap-3 overflow-hidden rounded-lg border-2 border-urgent-soft ${desktop ? "px-7 py-6" : "p-5"}`}
    >
      <p className="text-base/normal text-ink">Se você acha que é grave, não espere a Nolie.</p>
      <a
        href="tel:192"
        className={`flex h-touch shrink-0 items-center justify-center rounded-md bg-urgent text-base leading-[22px] text-white transition-opacity duration-200 hover:opacity-90 ${
          desktop ? "font-bold" : "font-medium"
        }`}
      >
        Ligar para o SAMU 192
      </a>
    </motion.section>
  );
}

interface DetailProps {
  incident: IncidentView;
  names: Record<string, string>;
  resolved: boolean;
  ago: { long: string; short: string };
  /** Header: place and what the triage found (`undefined` keeps the demo wording). */
  place: Place | null;
  lead?: string | null;
  title: string;
  triage: { transcript: string; reading: string; verdict?: { label: string; urgent: boolean } } | null;
  /** See `Triage`: `undefined` is the demo placeholder. */
  clip?: { src: string } | null;
  /** The fall clip may still be on its way (the wristband sends it after 30 s of recording). */
  clipPending?: boolean;
  /** Server data: real numbers only. */
  live?: { freeFallMs?: number; calm?: boolean };
  error?: string | null;
  busy?: boolean;
  onFalseAlarm: () => void;
  onResolve: () => void;
  onAck?: () => void;
}

function DetailView(p: DetailProps) {
  const desktop = useIsDesktop();
  const { incident, resolved } = p;
  const rows = escalationRows(incident, p.names, !!p.live);

  const header = (
    <AlertHeader
      desktop={desktop}
      resolved={resolved}
      title={p.title}
      place={p.place}
      lead={p.lead}
      ago={p.ago}
      resolvedAt={incident.closed_at ? hhmm(incident.closed_at) : ""}
      resolvedSummary={resolvedSummary(incident, p.names, !!p.live)}
      error={p.error}
      busy={p.busy}
      onFalseAlarm={p.onFalseAlarm}
      onResolve={p.onResolve}
      onAck={p.onAck}
    />
  );
  const escalation = <Escalation rows={rows} desktop={desktop} />;
  const chart = <MotionChart desktop={desktop} impactG={incident.sensor_trace.impact_g} live={p.live} />;
  const clipOnly = audioPlacement(!!p.triage, p.clip) === "clip-only";
  const triageCard = clipOnly ? (
    <ClipCard desktop={desktop} seconds={incident.clip?.seconds ?? CLIP_SECONDS} clip={p.clip ?? null} pending={p.clipPending} />
  ) : (
    p.triage && <Triage
      desktop={desktop}
      seconds={incident.clip?.seconds ?? CLIP_SECONDS}
      transcript={p.triage.transcript}
      reading={p.triage.reading}
      verdict={p.triage.verdict}
      clip={p.clip}
      pending={p.clipPending}
    />
  );
  const samu = <AnimatePresence initial={false}>{!resolved && <SamuCard desktop={desktop} />}</AnimatePresence>;

  if (desktop) {
    return (
      <>
        {header}
        <div className="flex items-start gap-12 px-16 pt-10 pb-12">
          <div className="flex min-w-0 grow-[2] basis-0 flex-col gap-8">
            {chart}
            {triageCard}
          </div>
          <div className="flex min-w-0 grow basis-0 flex-col gap-6">
            {escalation}
            {samu}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {header}
      <div className="flex flex-col gap-5 px-4 pt-5 pb-6">
        {escalation}
        {chart}
        {triageCard}
        {samu}
      </div>
    </>
  );
}

function DemoAlertDetail() {
  // The demo has a single incident, so the :id param is not read.
  const demo = useDemo();
  const [params, setParams] = useSearchParams();
  const estado = params.get("estado");
  const resolved = estado === "resolvido" ? true : estado === "andamento" ? false : demo.incident === "resolved";

  const incident = getIncident(resolved ? "resolved" : "active", demo.resolution ?? "ok_confirmed");
  const prompt = incident.timeline.find((t) => t.kind === "triage_prompt");
  const triage = (prompt?.data ?? {}) as { transcript?: string; reading?: string };
  const ago = useAgo(demo.startedAt);

  const act = (fn: () => void) => () => {
    if (estado) {
      const next = new URLSearchParams(params);
      next.delete("estado");
      setParams(next, { replace: true });
    }
    fn();
  };

  return (
    <DetailView
      incident={incident}
      names={caregiverNames}
      resolved={resolved}
      ago={ago}
      place={placeFrom(incident.location, new Date())}
      title={`Possível queda às ${hhmm(incident.opened_at)}`}
      triage={{ transcript: triage.transcript ?? "", reading: triage.reading ?? "" }}
      onFalseAlarm={act(demoActions.falseAlarm)}
      onResolve={act(demoActions.resolve)}
    />
  );
}

const VERDICT: Record<NonNullable<IncidentView["triage"]>["verdict"], { label: string; urgent: boolean; lead: string | null }> = {
  no_response: { label: "Sem resposta", urgent: true, lead: "Seu José não respondeu" },
  needs_help: { label: "Pediu ajuda", urgent: true, lead: "Seu José pediu ajuda" },
  ok: { label: "Disse que está bem", urgent: false, lead: "Seu José disse que está bem" },
  unclear: { label: "Não ficou claro", urgent: false, lead: null },
};

function BackToPainel({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-start gap-4 px-5 py-10 md:px-16">
      <p className="text-lg/normal text-ink">{message}</p>
      <Link to="/painel" className="text-base font-bold text-ink underline underline-offset-4">
        Voltar ao painel
      </Link>
    </div>
  );
}

/** True while the fall clip can still arrive; flips to false by itself when that window ends. */
function useClipPending(inc: IncidentView | undefined): boolean {
  const [now, setNow] = useState(() => new Date());
  const left = inc ? clipWaitLeft(inc, now) : 0;
  useEffect(() => {
    if (left <= 0) return;
    const t = window.setTimeout(() => setNow(new Date()), left + 50);
    return () => window.clearTimeout(t);
  }, [left]);
  return left > 0;
}

/** The incident from the server; both caregiver actions send the acting caregiver and show the server's answer. */
function LiveAlertDetail({ id }: { id: string }) {
  usePainelLive();
  const qc = useQueryClient();
  const incidentQuery = useIncident(id);
  const overview = useOverview();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inc = incidentQuery.data;
  const ago = useAgo(inc?.opened_at ?? new Date().toISOString());
  const clipPending = useClipPending(inc);

  if (incidentQuery.error instanceof ApiError && incidentQuery.error.status === 404) {
    return <BackToPainel message="Alerta não encontrado." />;
  }
  if (incidentQuery.isError && !inc) return <BackToPainel message="Não deu para carregar o alerta." />;
  if (!inc) return <p className="px-5 py-10 text-base text-ink-muted md:px-16">Carregando o alerta…</p>;

  const names = Object.fromEntries((overview.data?.members ?? []).map((m) => [m.caregiver_id, m.name]));
  const send = async (path: string, body: object) => {
    setBusy(true);
    setError(null);
    try {
      const updated = await apiPost<IncidentView>(`/api/incidents/${id}/${path}`, { caregiver_id: CAREGIVER_ID, ...body });
      qc.setQueryData(["painel", "incident", id], updated);
    } catch (e) {
      setError(actionError(e instanceof ApiError ? e.status : 0));
    } finally {
      setBusy(false);
      // On success and on a conflict alike, the screen shows what the server holds.
      void qc.invalidateQueries({ queryKey: ["painel"] });
    }
  };

  const verdict = inc.triage ? VERDICT[inc.triage.verdict] : undefined;
  return (
    <DetailView
      incident={inc}
      names={names}
      resolved={isFinal(inc.status)}
      ago={ago}
      place={placeFrom(inc.location, new Date())}
      lead={verdict?.lead ?? null}
      title={`${inc.type === "sos" ? "Pedido de ajuda" : "Possível queda"} às ${hhmm(inc.opened_at)}`}
      triage={inc.triage ? { transcript: inc.triage.transcript ?? "", reading: inc.triage.explanation ?? "", verdict } : null}
      clip={clipSource(inc, API_URL!)}
      clipPending={clipPending}
      live={{ freeFallMs: inc.sensor_trace.free_fall_ms, calm: inc.sensor_trace.checked?.calm }}
      error={error}
      busy={busy}
      onFalseAlarm={() => void send("false-alarm", {})}
      onResolve={() => void send("resolve", { resolution: "ok_confirmed" })}
      onAck={inc.status === "acknowledged" ? undefined : () => void send("ack", {})}
    />
  );
}

export function AlertDetail({ id }: { id?: string }) {
  return API_URL && id ? <LiveAlertDetail id={id} /> : <DemoAlertDetail />;
}
