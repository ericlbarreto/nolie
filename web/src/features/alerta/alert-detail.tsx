import { useEffect, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "react-router";
import { AnimatePresence, motion } from "motion/react";
import { demoActions, useDemo } from "../../lib/demo-store";
import { easeOutSoft } from "../../components/motion";
import { AlertHeader } from "./header";
import { Escalation } from "./escalation";
import { MotionChart } from "./motion-chart";
import { Triage } from "./triage";
import { CLIP_SECONDS, escalationRows, getIncident, hhmm, resolvedSummary } from "./data";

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

export function AlertDetail() {
  // The demo has a single incident, so the :id param is not read yet.
  const demo = useDemo();
  const desktop = useIsDesktop();
  const [params, setParams] = useSearchParams();
  const estado = params.get("estado");
  const resolved = estado === "resolvido" ? true : estado === "andamento" ? false : demo.incident === "resolved";

  const incident = getIncident(resolved ? "resolved" : "active", demo.resolution ?? "ok_confirmed");
  const rows = escalationRows(incident);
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

  const header = (
    <AlertHeader
      desktop={desktop}
      resolved={resolved}
      title={`Possível queda às ${hhmm(incident.opened_at)}`}
      room={incident.location?.room ?? "Casa"}
      ago={ago}
      resolvedAt={incident.closed_at ? hhmm(incident.closed_at) : ""}
      resolvedSummary={resolvedSummary(incident)}
      onFalseAlarm={act(demoActions.falseAlarm)}
      onResolve={act(demoActions.resolve)}
    />
  );
  const escalation = <Escalation rows={rows} desktop={desktop} />;
  const chart = <MotionChart desktop={desktop} impactG={incident.sensor_trace.impact_g ?? 0} />;
  const triageCard = (
    <Triage
      desktop={desktop}
      seconds={incident.clip?.seconds ?? CLIP_SECONDS}
      transcript={triage.transcript ?? ""}
      reading={triage.reading ?? ""}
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
