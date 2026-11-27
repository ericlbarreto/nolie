import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost, API_URL, PERSON_ID } from "../../lib/api";
import { understoodLines, type Detail } from "./agent-steps";
import { DarkButton, LineButton } from "./ui";

/**
 * "Confirme o que o agente entendeu": shown on a message that is waiting for a caregiver. It puts the literal phrase next to
 * what was understood and what will run, and takes the answer on the screen ("É isso" runs it, "Não foi isso" cancels it).
 * A medicine with no name asks for one (the suggested name is already filled in). Nothing renders without the API.
 *
 * Design notes: it sits first on the page (it is the one thing the person has to do); after the answer the card stays as a
 * short confirmation (read out by screen readers) instead of vanishing; the button that cannot be pressed says why.
 */
export function ConfirmCard({ eventId }: { eventId: string }) {
  const qc = useQueryClient();
  const uid = useId();
  const base = `/api/persons/${PERSON_ID}/messages/${encodeURIComponent(eventId)}`;
  const q = useQuery({ queryKey: ["voice", "message", eventId], enabled: API_URL !== undefined, queryFn: () => apiGet<Detail>(base) });
  const d = q.data;
  const [name, setName] = useState<string | null>(null);
  const [dose, setDose] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const will = d ? d.plan.steps.filter((s) => s.status === "needs_confirmation").map((s) => s.label.toLowerCase()) : [];

  const answer = useMutation({
    mutationFn: (path: "confirm" | "reject") => apiPost(`${base}/${path}`, path === "confirm" ? { medication_name: name ?? undefined, medication_dose: dose || undefined } : {}),
    onSuccess: (_r, path) => {
      setError(null);
      setResult(path === "confirm"
        ? { ok: true, text: `Confirmado.${will.length ? ` O agente está fazendo: ${will.join(", ")}.` : ""}` }
        : { ok: false, text: "Cancelado. Nada foi feito." });
      void qc.invalidateQueries({ queryKey: ["voice"] });
    },
    onError: () => setError("Não consegui enviar a resposta. Tente de novo."),
  });

  if (API_URL === undefined) return null;
  // After the answer the message is no longer "waiting": keep the short confirmation on screen.
  if (result) {
    return (
      <p role="status" className={`rounded-[16px] px-5 py-4 text-[15px] leading-6 font-medium ${result.ok ? "bg-resolved-soft text-resolved" : "bg-[#F2F1F4] text-ink"}`} data-testid="confirm-result">
        {result.ok ? "✓ " : ""}{result.text}
      </p>
    );
  }
  if (!d || d.status !== "waiting") return null;

  const med = d.understood.medication;
  const isMedicine = d.type === "medication_out" || d.type === "medication_missed";
  const needsName = isMedicine && !med?.name;
  const value = name ?? med?.suggested ?? "";
  const canConfirm = !needsName || value.trim().length > 0;
  // The medicine name is asked for in its own field below, so the summary does not repeat it.
  const lines = understoodLines(d.understood).filter((l) => !(needsName && l.k === "Remédio") && !(isMedicine && l.k === "Dia e hora")); // a medicine has no date: "da noite" is noise
  const sure = d.confidence >= 0.7;
  const hintId = `${uid}-hint`;

  return (
    <section aria-labelledby="r-confirmar" className="flex flex-col gap-5 rounded-[16px] border border-[#F0D9A0] bg-[#FFF9EA] p-5 md:p-7" data-testid="confirm-card">
      <div className="flex flex-col gap-1">
        <h2 id="r-confirmar" className="text-[20px] leading-7 font-semibold tracking-[-0.01em] text-ink">Confira antes de o agente agir</h2>
        <p className="text-[14px] leading-5 text-ink-muted">
          {sure ? "O agente entendeu, mas espera a sua conferência." : "O agente não teve certeza do que ouviu e por isso não fez nada. Veja se a frase abaixo está certa."}
        </p>
      </div>

      {d.transcript && (
        <figure className="flex flex-col gap-1 rounded-[12px] border-l-4 border-ink bg-white px-4 py-3">
          <figcaption className="text-xs leading-[18px] font-medium text-ink-muted">O que a pulseira ouviu</figcaption>
          <blockquote className="text-[18px] leading-7 font-medium text-ink">“{d.transcript}”</blockquote>
        </figure>
      )}

      {lines.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-xs leading-[18px] font-medium text-ink-muted">O que o agente entendeu</p>
          <dl className="flex flex-col gap-2 rounded-[12px] bg-white px-4 py-3 text-[14px] leading-5">
            {lines.map((l) => (
              <div key={l.k} className="flex justify-between gap-4"><dt className="text-ink-muted">{l.k}</dt><dd className="text-right font-medium text-ink">{l.v}</dd></div>
            ))}
          </dl>
        </div>
      )}

      {needsName && (
        <div className="flex flex-col gap-3 rounded-[12px] bg-white px-4 py-3">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${uid}-med`} className="text-[14px] leading-5 font-medium text-ink">Qual é o remédio?</label>
            <input id={`${uid}-med`} value={value} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Nome do remédio" aria-describedby={hintId} className="rounded-md border border-[#DEDBE3] px-3 py-2 text-[15px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink" />
            <p id={hintId} className="text-[13px] leading-5 text-ink-muted">
              {med?.suggested ? `O agente ouviu “${med.suggested}”. Corrija se estiver diferente.` : "O agente não ouviu o nome. Escreva para continuar."} O preço será buscado na internet por esse nome.
            </p>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${uid}-dose`} className="text-[14px] leading-5 font-medium text-ink">Dose <span className="font-normal text-ink-muted">(se souber)</span></label>
            <input id={`${uid}-dose`} value={dose} onChange={(e) => setDose(e.target.value)} maxLength={30} placeholder="Ex.: 500 mg" className="rounded-md border border-[#DEDBE3] px-3 py-2 text-[15px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink" />
          </div>
        </div>
      )}

      {will.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs leading-[18px] font-medium text-ink-muted">Se estiver certo, o agente vai</p>
          <ul className="flex flex-col gap-1 text-[14px] leading-5 text-ink">
            {will.map((w) => <li key={w} className="flex gap-2"><span aria-hidden className="text-ink-muted">→</span>{w.charAt(0).toUpperCase() + w.slice(1)}</li>)}
          </ul>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <DarkButton className="disabled:opacity-50" onClick={() => answer.mutate("confirm")} disabled={!canConfirm || answer.isPending} aria-describedby={!canConfirm ? hintId : undefined}>
            {answer.isPending ? "Enviando…" : "É isso, pode fazer"}
          </DarkButton>
          <LineButton onClick={() => answer.mutate("reject")} disabled={answer.isPending}>Não foi isso</LineButton>
        </div>
        <p className="text-[13px] leading-5 text-ink-muted">“Não foi isso” cancela: nada é feito e nenhuma mensagem sai para a família.</p>
      </div>
      {error && <p role="alert" className="text-[14px] leading-5 font-medium text-[#7A1710]">{error}</p>}
    </section>
  );
}
