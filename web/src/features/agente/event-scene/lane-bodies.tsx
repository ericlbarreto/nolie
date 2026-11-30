import type { ReactNode } from "react";
import { motion } from "motion/react";
import { easeOutSoft } from "../../../components/motion";
import type { Lane, LaneState, SceneDetail, SceneStep } from "./model";

/** What goes inside each lane card. Each item enters by rising when the lane gets to it. */

const brl = (n: number) => `R$ ${n.toFixed(2).replace(".", ",")}`;
const hm = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const dayLong = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" });
const dist = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`);
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };

/** A row that enters rising when `show` turns on; before that, a soft shimmer where the value will be. */
function Item({ show, i, children }: { show: boolean; i: number; children: ReactNode }) {
  if (!show) return <div aria-hidden className="h-9 rounded-[10px] bg-[#F2F1F4] scene-shimmer" style={{ animationDelay: `${i * 120}ms` }} />;
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: easeOutSoft, delay: i * 0.08 }}>
      {children}
    </motion.div>
  );
}

/** The alert call states, in the screen's words. */
const CALL_STATUS: Record<string, string> = { sent: "mensagem enviada", delivered: "entregue", read: "leu", ringing: "chamando", calling: "chamando", answered: "atendeu", confirmed: "confirmou", no_answer: "não atendeu", busy: "ocupado", failed: "falhou" };

const row = "flex items-center justify-between gap-3 rounded-[10px] bg-[#F8F7FA] px-3 py-2 text-[14px] leading-5";

export function LaneBody({ lane, state, detail }: { lane: Lane; state: LaneState; detail: SceneDetail }) {
  const show = state === "done" || state === "failed";
  const r = (lane.result ?? {}) as Record<string, unknown>;

  if (state === "failed") return <p className="text-[13px] leading-5 text-urgent">{lane.error ?? "Não deu certo. Dá para tentar de novo."}</p>;
  if (state === "waiting") return <p className="text-[13px] leading-5 text-pending">Aguarda você confirmar antes de rodar.</p>;

  switch (lane.body) {
    case "price_quote": {
      const offers = (r.offers as Array<{ store: string; price_brl: number; url: string }> | undefined) ?? [];
      return (
        <div className="flex flex-col gap-2">
          <p className="text-xs leading-[18px] text-ink-muted">{show ? `${offers.length} ${offers.length === 1 ? "oferta conferida" : "ofertas conferidas"}` : "Procurando nas farmácias online…"}</p>
          {(show ? offers.slice(0, 3) : [0, 1, 2]).map((o, i) => (
            <Item key={i} show={show} i={i}>
              {typeof o === "object" && <div className={row}><span className="truncate text-ink">{host(o.url) || o.store}</span><span className="font-semibold text-ink">{brl(o.price_brl)} <span className="text-resolved">✓</span></span></div>}
            </Item>
          ))}
          {show && offers.length === 0 && <p className="text-[13px] text-ink-muted">Nenhum preço confiável agora.</p>}
        </div>
      );
    }
    case "pharmacies": {
      const ph = (r.pharmacies as Array<{ name: string; distance_m: number; address?: string }> | undefined) ?? [];
      return (
        <div className="flex flex-col gap-2">
          <p className="text-xs leading-[18px] text-ink-muted">{show ? `${ph.length} ${ph.length === 1 ? "farmácia perto" : "farmácias perto"}` : "Procurando perto da casa…"}</p>
          {(show ? ph.slice(0, 3) : [0, 1, 2]).map((p, i) => (
            <Item key={i} show={show} i={i}>
              {typeof p === "object" && <div className={row}><span className="truncate text-ink">{p.name}</span><span className="shrink-0 text-ink-muted">{dist(p.distance_m)}</span></div>}
            </Item>
          ))}
          {show && ph.length === 0 && <p className="text-[13px] text-ink-muted">Cadastre o endereço para achar farmácias perto.</p>}
        </div>
      );
    }
    case "todo": {
      const text = (r.text as string | undefined) ?? lane.summary ?? lane.label;
      return (
        <Item show={show} i={0}>
          <div className="flex flex-col gap-2 rounded-[12px] border border-rule bg-white p-3">
            <p className="flex items-center gap-2 text-[15px] leading-5 font-medium text-ink"><span aria-hidden className="size-4 rounded-[4px] border-2 border-rule" />{text}</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[13px] leading-5"><dt className="text-ink-muted">Quem faz</dt><dd className="text-right text-ink">a família decide</dd><dt className="text-ink-muted">Onde aparece</dt><dd className="text-right text-ink">Painel e WhatsApp</dd></dl>
          </div>
        </Item>
      );
    }
    case "calendar": {
      const starts = r.starts_at as string | undefined;
      const reminders = (r.reminders as Array<{ at: string; channel: string; label: string; sent?: boolean }> | undefined) ?? [];
      return (
        <div className="flex flex-col gap-2">
          <Item show={show} i={0}>
            {starts && (
              <div className="flex items-center gap-3 rounded-[12px] border border-rule bg-white p-2.5">
                <div className="flex w-12 flex-col items-center rounded-[8px] bg-[#2A3A8F] py-1 text-white">
                  <span className="text-[10px] font-semibold uppercase">{new Date(starts).toLocaleDateString("pt-BR", { weekday: "short", timeZone: "America/Sao_Paulo" }).replace(".", "")}</span>
                  <span className="text-[20px] leading-6 font-bold">{new Date(starts).toLocaleDateString("pt-BR", { day: "2-digit", timeZone: "America/Sao_Paulo" })}</span>
                </div>
                <div className="flex flex-col"><span className="text-[18px] leading-6 font-semibold text-ink">{hm(starts)}</span><span className="text-xs text-ink-muted">Agenda do Nolie</span></div>
              </div>
            )}
          </Item>
          {reminders.map((rm, i) => (
            <Item key={i} show={show} i={i + 1}>
              <div className={row}><span className="text-ink">{rm.label}</span><span className="text-xs text-ink-muted">{rm.channel === "whatsapp" ? "WhatsApp" : "pulseira"}</span></div>
            </Item>
          ))}
        </div>
      );
    }
    case "google_calendar":
      return <Item show={show} i={0}><div className={row}><span className="text-ink">Evento criado</span>{typeof r.link === "string" && <a className="text-xs font-medium text-ink underline" href={r.link} target="_blank" rel="noreferrer">abrir ↗</a>}</div></Item>;
    case "reminder":
      return <Item show={show} i={0}><div className={row}><span className="text-ink">{lane.summary ?? "Lembrete agendado"}</span></div></Item>;
    case "ask": return <AskBody lane={lane} />;
    case "day": {
      const day = (r.day as string | null) ?? detail.understood.when?.iso?.slice(0, 10) ?? null;
      return <Item show i={0}><div className={row}><span className="text-ink-muted">Dia confirmado</span><span className="font-semibold text-ink">{day ? dayLong(`${day}T12:00:00-03:00`) : "—"}</span></div></Item>;
    }
    case "complete": {
      const steps = ((r.steps as SceneStep[] | undefined) ?? []);
      return (
        <div className="flex flex-col gap-1.5">
          {steps.map((s, i) => (
            <Item key={s.id} show i={i}>
              <div className="flex items-center justify-between text-[13px] leading-5"><span className="text-ink">{s.label}</span><span className={s.status === "done" ? "text-resolved" : s.status === "failed" ? "text-urgent" : "text-ink-muted"}>{s.status === "done" ? "✓" : s.status === "failed" ? "falhou" : "…"}</span></div>
            </Item>
          ))}
        </div>
      );
    }
    case "calls": {
      const calls = ((r.incident as { calls?: Array<{ name: string; channel: string; status: string; at: string }> } | undefined)?.calls) ?? [];
      return (
        <div className="flex flex-col gap-1.5">
          {(calls.length === 0 || state === "queued") && <p className="text-[13px] text-ink-muted">{state === "queued" ? "Na fila." : "Chamando…"}</p>}
          {state !== "queued" && calls.map((c, i) => (
            <Item key={i} show i={i}><div className={row}><span className="text-ink">{c.name} <span className="text-xs text-ink-muted">{c.channel === "phone_call" ? "ligação" : "WhatsApp"}</span></span><span className="text-xs text-ink-muted">{CALL_STATUS[c.status] ?? c.status} · {hm(c.at)}</span></div></Item>
          ))}
        </div>
      );
    }
    case "history": {
      const falls = ((r.falls as Array<{ at: string }> | undefined) ?? []);
      return <Item show i={0}><p className="text-[14px] leading-5 text-ink"><b className="text-[20px]">{falls.length}</b> {falls.length === 1 ? "queda" : "quedas"} em 7 dias</p></Item>;
    }
    case "band":
      return <Item show i={0}><p className="text-[13px] leading-5 text-ink">A pulseira perguntou “Tudo bem?” e ficou vermelha.</p></Item>;
    case "record":
      return <Item show i={0}><p className="text-[13px] leading-5 text-ink">Fica no histórico, com as palavras dele, para a família e o médico.</p></Item>;
    default:
      return lane.summary ? <Item show={show} i={0}><p className="text-[13px] leading-5 text-ink">{lane.summary}</p></Item> : null;
  }
}

/** The question on the wristband, drawn as the band, with his answer next to it. */
function AskBody({ lane }: { lane: Lane }) {
  const a = (lane.result as { ask?: { question: string; status: string; answer?: string | null; answered_at?: string | null } } | null)?.ask;
  if (!a) return null;
  return (
    <div className="flex items-start gap-3">
      <div aria-hidden className="flex h-[104px] w-[64px] shrink-0 flex-col items-center justify-center gap-2 rounded-[14px] bg-[#E8874A] p-1.5">
        <div className="flex size-full flex-col items-center justify-center rounded-[10px] bg-[#1D1729] px-1 text-center text-[9px] leading-[11px] font-semibold text-white">{a.question}</div>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        {a.status === "answered" && a.answer ? (
          <motion.p initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="rounded-[12px] bg-primary-soft px-3 py-2 text-[14px] leading-5 text-ink">
            <span className="block text-[11px] text-ink-muted">Seu José{a.answered_at ? `, ${hm(a.answered_at)}` : ""}</span>
            <i className="font-display">“{a.answer}”</i>
          </motion.p>
        ) : a.status === "open" ? (
          <p className="text-[13px] leading-5 text-ink-muted">Esperando a resposta…</p>
        ) : (
          <p className="text-[13px] leading-5 text-pending">Sem resposta. A família foi chamada.</p>
        )}
      </div>
    </div>
  );
}
