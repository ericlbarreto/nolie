import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPostCoded, API_URL, CAREGIVER_ID, PERSON_ID } from "../../lib/api";
import { ApiCodeError } from "../../lib/api";
import { failureMessage } from "./notice";
import { useAgenteUi } from "./provider";
import { DarkButton, LineButton } from "./ui";

/**
 * "Conferir o que ele disse": a held message waits for a caregiver. The same check the WhatsApp link offers,
 * now in the panel. Renders nothing when the API is off or nothing is waiting.
 */
export interface Confirmation {
  kind: "simple" | "medication";
  suggested: string | null;
  medication_options: { id: string; name: string; dose: string | null }[];
}
interface Detail { id: string; transcript: string | null; confirmation: Confirmation | null }

/** The body of `POST .../confirm` for a medication check: a registry choice wins over typed text. */
export function medicationBody(choiceId: string | null, typed: string, options: Confirmation["medication_options"]): { caregiver_id: string; medication_id?: string; medication_name?: string } | null {
  const body = { caregiver_id: CAREGIVER_ID };
  if (choiceId && options.some((o) => o.id === choiceId)) return { ...body, medication_id: choiceId };
  const name = typed.trim();
  return name ? { ...body, medication_name: name } : null;
}

/** What the card says once the check went through: confirmed, or rejected (nothing will run). */
export const doneCopy = (kind: "confirmed" | "rejected") =>
  kind === "confirmed" ? "Pronto. O agente vai seguir." : "Pronto. O agente não vai fazer nada com esse recado.";

/** The toast for a failed check; a 409 means another caregiver got there first. */
export function checkErrorMessage(e: unknown): string {
  return e instanceof ApiCodeError && e.status === 409 && e.code === "not_waiting" ? "Outra pessoa já conferiu esse recado." : failureMessage(e);
}

export function CheckCard({ eventId, quote }: { eventId: string; quote: string }) {
  const qc = useQueryClient();
  const { notify } = useAgenteUi();
  const q = useQuery({
    queryKey: ["voice", "message", eventId],
    enabled: API_URL !== undefined,
    queryFn: () => apiGet<Detail>(`/api/persons/${PERSON_ID}/messages/${encodeURIComponent(eventId)}`),
  });
  const [choice, setChoice] = useState<string | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<"confirmed" | "rejected" | null>(null);

  const c = q.data?.confirmation;
  if (API_URL === undefined) return null;
  if (done) return <section className="rounded-[16px] border border-rule bg-white p-5 md:p-7"><p role="status" className="text-[15px] leading-6 font-medium text-resolved">{doneCopy(done)}</p></section>;
  if (!c) return null;

  const text = typed ?? c.suggested ?? "";
  const body = c.kind === "medication" ? medicationBody(choice, text, c.medication_options) : { caregiver_id: CAREGIVER_ID };

  async function send(path: "confirm" | "reject", payload: object) {
    setBusy(true);
    try {
      await apiPostCoded(`/api/persons/${PERSON_ID}/messages/${encodeURIComponent(eventId)}/${path}`, payload);
      setDone(path === "confirm" ? "confirmed" : "rejected");
    } catch (e) {
      notify(checkErrorMessage(e));
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ["voice"] });
    }
  }

  return (
    <section aria-labelledby="check-title" className="flex flex-col gap-4 rounded-[16px] border border-ink bg-white p-5 md:p-7" data-testid="check-card">
      <h2 id="check-title" className="text-[18px] leading-6 font-semibold tracking-[-0.01em] text-ink">Conferir o que ele disse</h2>
      <p className="text-[20px] leading-[30px] font-medium text-ink">{quote}</p>
      {c.kind === "medication" && (
        <fieldset className="flex flex-col gap-2">
          <legend className="pb-1 text-sm leading-5 text-ink-muted">Qual remédio é?</legend>
          {c.medication_options.map((o) => (
            <label key={o.id} className="flex cursor-pointer items-center gap-3 rounded-lg bg-[#F6F5F8] px-4 py-3 text-[15px] leading-6 text-ink">
              <input type="radio" name="medication" checked={choice === o.id} onChange={() => setChoice(o.id)} />
              {o.name}{o.dose ? ` ${o.dose}` : ""}
            </label>
          ))}
          <label className="flex flex-col gap-1 pt-1 text-sm leading-5 text-ink-muted">
            Ou digite o remédio
            <input type="text" value={text} maxLength={60} onChange={(e) => { setTyped(e.target.value); if (e.target.value.trim()) setChoice(null); }} className="rounded-lg border border-rule px-3 py-2 text-[15px] text-ink" />
          </label>
        </fieldset>
      )}
      <div className="flex flex-wrap gap-2">
        {c.kind === "medication" ? (
          <DarkButton className="disabled:opacity-50" disabled={busy || !body} onClick={() => body && void send("confirm", body)}>Confirmar remédio</DarkButton>
        ) : (
          <DarkButton disabled={busy} onClick={() => void send("confirm", { caregiver_id: CAREGIVER_ID })}>Certo</DarkButton>
        )}
        <LineButton disabled={busy} onClick={() => void send("reject", { caregiver_id: CAREGIVER_ID })}>Não é isso</LineButton>
      </div>
    </section>
  );
}
