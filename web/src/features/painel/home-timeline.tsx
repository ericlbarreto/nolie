import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { hourRange, minutesOfDay, placeItems, type FoldChip, type PlacedItem, type TimelineItem } from "./home-layout";
import { categoryStyle } from "../agente/category";

const ROW = 48;
const BADGE_H = 34;
const AXIS_GAP = 22;
const HOURS_H = 28;

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

function NoteIcon({ inverted = false }: { inverted?: boolean }) {
  return (
    <span className={`flex size-5 shrink-0 items-center justify-center rounded-full ${inverted ? "bg-white" : "bg-primary-strong"}`}>
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
        <path d="M2 3.5h6M2 6.5h4" stroke={inverted ? "var(--color-primary-strong)" : "#fff"} strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    </span>
  );
}

function AlertIcon({ open }: { open: boolean }) {
  return (
    <span className={`flex size-5 shrink-0 items-center justify-center rounded-full ${open ? "bg-white" : "bg-ink-muted"}`}>
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
        <path d="M5 2v3.5M5 7.6v.1" stroke={open ? "var(--color-urgent)" : "#fff"} strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    </span>
  );
}

const badgeTone = (p: PlacedItem) =>
  p.kind === "recado"
    ? p.category
      ? `${categoryStyle(p.category).chip} hover:brightness-95`
      : "bg-primary-soft text-primary-strong hover:bg-[#E4DCF5]"
    : p.open
      ? "bg-urgent text-white shadow-[0_6px_18px_rgba(196,40,28,0.25)] hover:bg-[#B02318]"
      : "bg-paper text-ink-muted hover:bg-rule";

/**
 * "O dia do Seu José" as a time axis: recados hang above it, alerts below, each badge on the minute it
 * happened. `nowIso` marks "agora" on today; `null` shows a past day in full.
 */
export function HomeTimeline({ items, nowIso }: { items: TimelineItem[]; nowIso: string | null }) {
  const reduce = useReducedMotion();
  const [ref, width] = useWidth<HTMLDivElement>();
  const nowMin = nowIso ? minutesOfDay(nowIso) : null;
  const range = hourRange(items, nowMin);
  const span = range.end - range.start;
  const xOf = (min: number) => Math.round(((min - range.start) / span) * width);
  const { placed, folds } = width ? placeItems(items, width, range) : { placed: [], folds: [] };
  const all: Array<PlacedItem | FoldChip> = [...placed, ...folds];

  const rowsUp = Math.max(1, ...all.filter((p) => p.kind === "recado").map((p) => p.row + 1));
  const rowsDown = Math.max(1, ...all.filter((p) => p.kind === "alerta").map((p) => p.row + 1));
  const axisY = 26 + AXIS_GAP + rowsUp * ROW - (ROW - BADGE_H);
  const height = axisY + AXIS_GAP + rowsDown * ROW + HOURS_H;
  const nowX = nowMin !== null ? xOf(nowMin) : null;
  const hours: number[] = [];
  for (let h = range.start; h <= range.end; h += 120) hours.push(h);

  const badgeTop = (p: { kind: PlacedItem["kind"]; row: number }) => (p.kind === "recado" ? axisY - AXIS_GAP - BADGE_H - p.row * ROW : axisY + AXIS_GAP + p.row * ROW);

  return (
    <div ref={ref} className="relative w-full select-none" style={{ height }} role="list" aria-label="Acontecimentos do dia">
      {width > 0 && (
        <>
          {nowX !== null && <div className="absolute top-0 bg-[#FBFAFD]" style={{ left: nowX + 1, width: width - nowX - 1, height: height - HOURS_H }} />}
          {hours.map((h) => (
            <div key={h} className="absolute top-0 w-px bg-[#F0EDF4]" style={{ left: Math.min(xOf(h), width - 1), height: height - HOURS_H }} />
          ))}
          {hours.map((h) => {
            const future = nowMin !== null && h > nowMin;
            const x = xOf(h);
            return (
              <span
                key={`l${h}`}
                className={`absolute text-[13px] leading-4 ${future ? "text-[#B5AFC0]" : "text-[#8E879B]"}`}
                style={{ top: height - HOURS_H + 10, left: Math.min(Math.max(0, x - 8), width - 28) }}
              >
                {h / 60}h
              </span>
            );
          })}

          <span className="absolute top-2 left-1 flex items-center gap-1.5 text-[13px] leading-4 font-medium text-ink-muted">
            <span className="size-2 rounded-full bg-primary-strong" /> Recados
          </span>
          <span className="absolute left-1 flex items-center gap-1.5 text-[13px] leading-4 font-medium text-ink-muted" style={{ top: axisY + 24 }}>
            <span className="size-2 rounded-full bg-urgent" /> Quedas
          </span>

          <div className="absolute left-0 h-[3px] rounded-full bg-ink" style={{ top: axisY - 1, width: nowX ?? width }} />
          {nowX !== null && <div className="absolute h-px bg-[#D9D4E1]" style={{ top: axisY, left: nowX, width: width - nowX }} />}

          {placed.map((p) => {
            const top = badgeTop(p);
            const stemTop = p.kind === "recado" ? top + BADGE_H : axisY + 6;
            const stemH = p.kind === "recado" ? axisY - stemTop : top - stemTop;
            const color = p.kind === "recado" ? (p.category ? `${categoryStyle(p.category).dot} opacity-50` : "bg-primary") : p.open ? "bg-urgent" : "bg-ink-muted/50";
            return <div key={`s${p.id}`} className={`absolute w-px ${color}`} style={{ left: p.x, top: stemTop, height: Math.max(0, stemH) }} />;
          })}
          {placed.map((p) =>
            p.kind === "alerta" && p.open ? (
              <span
                key={`d${p.id}`}
                className="absolute size-5 rounded-full bg-urgent shadow-[0_0_0_6px_var(--color-urgent-soft)]"
                style={{ left: p.x - 10, top: axisY - 10 }}
              />
            ) : (
              <span
                key={`d${p.id}`}
                className={`absolute size-[11px] rounded-full border-[2.5px] bg-white ${p.kind === "recado" ? "border-primary-strong" : "border-ink-muted"}`}
                style={{ left: p.x - 5.5, top: axisY - 5.5 }}
              />
            ),
          )}

          {nowX !== null && (
            <>
              <div className="absolute w-0.5 bg-urgent/50" style={{ left: nowX - 1, top: 22, height: height - HOURS_H - 22 }} />
              <span className="absolute top-0 rounded-full bg-urgent px-2.5 py-[3px] text-[13px] leading-4 font-semibold text-white" style={{ left: Math.min(nowX - 22, width - 52) }}>
                agora
              </span>
            </>
          )}

          {placed.map((p, i) => (
            <motion.div
              key={p.id}
              role="listitem"
              className="absolute"
              style={{ left: p.left, top: badgeTop(p) }}
              initial={reduce ? false : { opacity: 0, y: p.kind === "recado" ? 6 : -6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: easeOutSoft, delay: reduce ? 0 : 0.05 * i }}
            >
              <Link
                to={p.href ?? "/painel"}
                className={`flex h-[34px] items-center gap-2 rounded-full py-[7px] pr-3.5 pl-1.5 whitespace-nowrap transition-colors duration-200 ${badgeTone(p)}`}
              >
                {p.kind === "recado" ? (p.category ? <span className={`size-2 shrink-0 rounded-full ${categoryStyle(p.category).dot} ml-1.5`} aria-hidden /> : <NoteIcon />) : <AlertIcon open={!!p.open} />}
                <span className={`text-[15px] leading-[18px] ${p.kind === "alerta" && p.open ? "font-bold" : "font-semibold"}`}>{p.time}</span>
                <span className="text-[15px] leading-[18px]">{p.text}</span>
              </Link>
            </motion.div>
          ))}
          {folds.map((f) => (
            <Link
              key={f.id}
              to={f.kind === "recado" ? "/agente/recados" : (f.href ?? "/painel")}
              className="absolute flex h-[34px] items-center rounded-full border border-dashed border-primary px-3.5 text-[15px] leading-[18px] font-semibold whitespace-nowrap text-primary-strong transition-colors hover:bg-primary-soft"
              style={{ left: f.left, top: badgeTop(f) }}
            >
              +{f.count} {f.kind === "recado" ? (f.count === 1 ? "recado" : "recados") : f.count === 1 ? "alerta" : "alertas"}
            </Link>
          ))}
        </>
      )}
    </div>
  );
}
