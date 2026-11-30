import type { ReactNode } from "react";

/** The pieces the settings forms share: the text field, its label, the status note and the save buttons. */

export const input = "w-full rounded-[10px] border border-rule bg-white px-3 py-2 text-[14px] leading-5 text-ink outline-none transition-colors placeholder:text-ink-muted focus:border-ink";

export function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[13px] leading-5 font-medium text-ink">{label}</label>
      {children}
      {hint && <p className="text-xs leading-[18px] text-ink-muted">{hint}</p>}
    </div>
  );
}

export type NoteValue = { tone: "ok" | "bad"; text: string } | null;

export function Note({ note }: { note: NoteValue }) {
  if (!note) return null;
  // A refusal is announced at once (alert); a confirmation politely (status).
  return <p role={note.tone === "bad" ? "alert" : "status"} className={`rounded-[10px] px-3 py-2 text-[13px] leading-5 ${note.tone === "ok" ? "bg-resolved-soft text-resolved" : "bg-[#FDECEA] text-[#7A1710]"}`}>{note.text}</p>;
}

/** While a list loads, or when it could not load: the reason and a way to try again. */
export function LoadState({ error, what, onRetry }: { error: boolean; what: string; onRetry: () => void }) {
  if (!error) return <p role="status" className="text-[13px] leading-5 text-ink-muted">Carregando {what}…</p>;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-[10px] bg-[#FDECEA] px-3 py-2 text-[13px] leading-5 text-[#7A1710]">
      <span>Não consegui carregar {what}. Confira se o servidor está no ar.</span>
      <button type="button" onClick={onRetry} className="cursor-pointer font-medium underline underline-offset-4">Tentar de novo</button>
    </div>
  );
}

export const primaryButton = "cursor-pointer rounded-full bg-ink px-4 py-2 text-[14px] leading-5 font-medium text-white transition-colors hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-50";
export const secondaryButton = "cursor-pointer rounded-full border border-rule px-4 py-2 text-[14px] leading-5 font-medium text-ink hover:bg-[#F2F1F4] disabled:cursor-not-allowed disabled:opacity-50";

/** "Salvar" (a submit button, off until something changed) and, while there are changes, "Descartar". */
export function SaveBar({ dirty, saving, onDiscard, label = "Salvar" }: { dirty: boolean; saving: boolean; onDiscard: () => void; label?: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      <button type="submit" disabled={!dirty || saving} className={primaryButton}>{saving ? "Salvando…" : label}</button>
      {dirty && <button type="button" onClick={onDiscard} className={secondaryButton}>Descartar</button>}
    </div>
  );
}

/** An on/off switch with its label and an optional hint. */
export function Switch({ checked, onChange, label, ariaLabel, hint, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; ariaLabel?: string; hint?: string; disabled?: boolean }) {
  return (
    <div className="flex items-start gap-3">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel ?? label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-10 shrink-0 cursor-pointer rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${checked ? "bg-ink" : "bg-rule"}`}
      >
        <span aria-hidden className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow-sm transition-transform ${checked ? "translate-x-4" : ""}`} />
      </button>
      <span className="flex min-w-0 flex-col">
        <span className="text-[14px] leading-6 text-ink">{label}</span>
        {hint && <span className="text-xs leading-[18px] text-ink-muted">{hint}</span>}
      </span>
    </div>
  );
}
