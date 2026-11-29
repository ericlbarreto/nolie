import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost, API_URL, PERSON_ID } from "../../lib/api";
import type { ApiMessage } from "./live";

/**
 * "Passo a passo do agente", from the server: what was understood, how the agent decided and, for each step, its reason,
 * its result and the error in Portuguese when it failed. Shown on the detail pages of a recado and of a task.
 * It renders nothing when the API is not configured (the demo data has no plan).
 */

interface Step {
  id: string; kind: string; label: string; reason: string | null; status: string; summary: string | null; error: string | null; needs_caregiver: boolean; link: string | null;
}
export interface Detail {
  id: string; type: string; status: string; confidence: number; held: boolean; transcript: string | null;
  understood: {
    medication: { name: string | null; dose: string | null; alias: string | null; suggested: string | null } | null;
    exam: string | null; when: { iso: string | null; text: string | null; assumed: boolean } | null; body_part: string | null; symptom: string | null;
  };
  plan: { source: string | null; model: string | null; notes: string[]; steps: Step[] };
  /** "Já apareceu antes": earlier messages about the same symptom or body part (older servers omit it). */
  related?: Array<{ id: string; at: string; quote: string }>;
  /** Times it came up in the 7 days up to this message, this one included. */
  related_count_7d?: number;
}

/** `GET /messages/:id`, shared by every card of the detail page (one request). Disabled without the API. */
export function useMessageDetail(eventId: string | null | undefined) {
  return useQuery({
    queryKey: ["voice", "message", eventId],
    enabled: API_URL !== undefined && !!eventId,
    queryFn: () => apiGet<Detail & ApiMessage>(`/api/persons/${PERSON_ID}/messages/${encodeURIComponent(eventId!)}`),
  });
}

const STATUS: Record<string, { text: string; cls: string }> = {
  done: { text: "feito", cls: "bg-resolved-soft text-resolved" },
  failed: { text: "falhou", cls: "bg-[#FDECEA] text-[#7A1710]" },
  needs_confirmation: { text: "aguarda um cuidador", cls: "bg-[#FFF4DC] text-[#6B4000]" },
  pending: { text: "na fila", cls: "bg-[#F2F1F4] text-ink-muted" },
  running: { text: "executando", cls: "bg-[#F2F1F4] text-ink-muted" },
  cancelled: { text: "cancelado", cls: "bg-[#F2F1F4] text-ink-muted" },
};

const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

/** The facts that were pulled out of the phrase, as short labelled lines. */
export function understoodLines(u: Detail["understood"]): { k: string; v: string }[] {
  const out: { k: string; v: string }[] = [];
  if (u.medication) out.push({ k: "Remédio", v: u.medication.name ? `${u.medication.name}${u.medication.dose ? ` ${u.medication.dose}` : ""}${u.medication.alias ? ` (“${u.medication.alias}”)` : ""}` : `“${u.medication.suggested}” (ainda não identificado)` });
  if (u.exam) out.push({ k: "Exame", v: u.exam });
  if (u.when && !u.medication) out.push({ k: "Dia e hora", v: u.when.iso ? `${when(u.when.iso)}${u.when.assumed ? " (horário assumido: confira)" : ""}` : `“${u.when.text}” (sem horário certo)` });
  if (u.body_part) out.push({ k: "Onde", v: u.body_part });
  if (u.symptom) out.push({ k: "Sintoma", v: u.symptom });
  return out;
}

/** `compact`: leave out the phrase and the understood lines (the confirmation card above already shows them). */
/** "Tentar de novo" on a step that failed: the server runs it again (and reads the day and hour of the phrase again). */
function RetryButton({ eventId, stepId }: { eventId: string; stepId: string }) {
  const qc = useQueryClient();
  const [error, setError] = useState(false);
  const retry = useMutation({
    mutationFn: () => apiPost(`/api/persons/${PERSON_ID}/messages/${encodeURIComponent(eventId)}/steps/${encodeURIComponent(stepId)}/retry`, {}),
    onSuccess: () => { setError(false); void qc.invalidateQueries({ queryKey: ["voice"] }); },
    onError: () => setError(true),
  });
  return (
    <div className="flex flex-wrap items-center gap-3 pt-1">
      <button type="button" onClick={() => retry.mutate()} disabled={retry.isPending} className="cursor-pointer rounded-full border border-[#7A1710] px-3.5 py-1.5 text-[13px] leading-5 font-medium text-[#7A1710] transition-colors hover:bg-[#FDECEA] disabled:cursor-wait disabled:opacity-60">
        {retry.isPending ? "Tentando…" : "Tentar de novo"}
      </button>
      {error && <span role="alert" className="text-[13px] leading-5 text-[#7A1710]">Não consegui tentar agora.</span>}
    </div>
  );
}

export function AgentSteps({ eventId, compact = false }: { eventId: string | null | undefined; compact?: boolean }) {
  const q = useMessageDetail(eventId);
  if (API_URL === undefined || !eventId) return null;
  const d = q.data;
  if (!d) return <p className="text-[13px] leading-5 text-ink-muted">{q.isError ? "Não consegui carregar o passo a passo do agente." : "Carregando o passo a passo do agente…"}</p>;

  const lines = understoodLines(d.understood);
  // The planner also logs the tools it skipped ("calendar" ignorada...): useful in the logs, noise for the family.
  const notes = d.plan.notes.filter((n) => !/\bignorad[ao]\b/i.test(n));
  return (
    <section aria-labelledby="agent-steps-title" className="flex flex-col gap-5 rounded-lg border border-rule bg-white p-5 md:p-7" data-testid="agent-steps">
      <h2 id="agent-steps-title" className="text-[18px] leading-6 font-semibold tracking-[-0.01em] text-ink">Passo a passo do agente</h2>

      {!compact && d.transcript && (
        <div className="flex flex-col gap-1">
          <p className="text-xs leading-[18px] font-medium text-ink-muted">O que a pulseira ouviu</p>
          <p className="text-[15px] leading-6 text-ink">“{d.transcript}”</p>
        </div>
      )}

      {!compact && lines.length > 0 && (
        <dl className="flex flex-col gap-2 rounded-[12px] bg-paper px-4 py-3 text-[14px] leading-5">
          {lines.map((l) => (
            <div key={l.k} className="flex justify-between gap-4"><dt className="text-ink-muted">{l.k}</dt><dd className="text-right font-medium text-ink">{l.v}</dd></div>
          ))}
        </dl>
      )}

      <div className="flex flex-col gap-3">
        <p className="text-xs leading-[18px] font-medium text-ink-muted">
          {d.plan.steps.length === 0 ? "Nenhuma ação: o relato só foi registrado." : `Como o agente decidiu${d.plan.source === "agent" ? " (pela IA, conferido por regras fixas)" : d.plan.source ? " (por regras fixas)" : ""}`}
        </p>
        <ol className="flex flex-col gap-3">
          {d.plan.steps.map((s, i) => {
            const st = STATUS[s.status] ?? { text: s.status, cls: "bg-[#F2F1F4] text-ink-muted" };
            return (
              <li key={`${s.kind}-${i}`} className="flex gap-3 rounded-[12px] border border-rule bg-white px-4 py-3">
                <span aria-hidden className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#F2F1F4] text-xs font-semibold text-ink">{i + 1}</span>
                <div className="flex min-w-0 grow flex-col gap-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[15px] leading-5 font-medium text-ink">{s.label}</p>
                    <span className={`rounded-full px-2.5 py-0.5 text-xs leading-[18px] font-medium ${st.cls}`}>{st.text}</span>
                  </div>
                  {s.summary && <p className="text-[14px] leading-5 text-ink">{s.summary}</p>}
                  {s.error && <p className="text-[13px] leading-5 text-[#7A1710]">{s.error}</p>}
                  {s.status === "failed" && <RetryButton eventId={d.id} stepId={s.id} />}
                  {s.reason && <p className="text-[13px] leading-5 text-ink-muted">Por quê: {s.reason}</p>}
                  {s.link && <a href={s.link.startsWith("/") ? `${API_URL}${s.link}` : s.link} target={s.link.startsWith("/") ? undefined : "_blank"} rel="noreferrer" className="w-fit text-[13px] leading-5 font-medium text-ink underline underline-offset-4">{s.kind === "google_calendar" ? "Abrir no Google Agenda ↗" : "Baixar o evento (.ics)"}</a>}
                </div>
              </li>
            );
          })}
        </ol>
        {notes.length > 0 && <ul className="flex list-disc flex-col gap-1 pl-5 text-[13px] leading-5 text-ink-muted">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        <p className="text-xs leading-[18px] text-ink-muted">O agente só registra e ajuda a família agir: não diagnostica nem recomenda remédio.</p>
      </div>
    </section>
  );
}
