import { useEffect, useState } from "react";
import { ApiCodeError, DEVICE_ID, PERSON_ID, apiPostCoded } from "../../lib/api";
import type { ConnStatus } from "./machine";
import type { LocationState } from "./location";
import { PillButton, QuietLink } from "./chrome";
import { heardLog, type HeardLine } from "./voice";

const heardStatus: Record<HeardLine["status"], string> = { sending: "transcrevendo…", heard: "", empty: "não entendi nada", failed: "não consegui enviar" };
const hhmmss = (t: number) => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** Every phrase sent and the transcript the server made of it, newest first (`?dev=1` only). */
function HeardList() {
  const [lines, setLines] = useState<HeardLine[]>([]);
  useEffect(() => {
    const read = () => setLines(heardLog.map((l) => ({ ...l })));
    read();
    const id = window.setInterval(read, 1000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <div className="flex flex-col gap-2">
      <h3 className="m-0 text-sm leading-[18px] font-bold">O que a pulseira ouviu</h3>
      {lines.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">Nada ainda. Fale uma frase e pare um instante.</p>
      ) : (
        <ol aria-live="polite" className="m-0 flex max-h-64 list-none flex-col gap-2 overflow-y-auto p-0">
          {lines.map((l) => (
            <li key={l.id} className="flex gap-2 text-sm leading-5">
              <span className="shrink-0 font-mono text-xs leading-5 text-ink-muted">{hhmmss(l.at)}</span>
              <span className={l.status === "heard" ? "text-ink" : "text-ink-muted"}>
                {l.status === "heard" ? `"${l.text}"` : `${l.text} · ${heardStatus[l.status]}`}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

const connText: Record<ConnStatus, string> = { connecting: "Conectando", online: "Conectada", offline: "Sem conexão" };
const locationText: Record<LocationState, string> = {
  off: "Desligada",
  asking: "Pedindo permissão",
  on: "Compartilhando",
  temporary: "Sem sinal agora",
  denied: "Negada",
  unavailable: "Indisponível",
};

type Reset = "idle" | "confirm" | "busy" | "done" | "disabled" | "failed";

/** Test drawer of the virtual wristband, only mounted with `?dev=1`. */
export function DevPanel({
  conn,
  location,
  lastAckedId,
  onSendText,
  onSimulateFall,
  diag,
}: {
  conn: ConnStatus;
  location: LocationState;
  lastAckedId: () => string | undefined;
  onSendText: (text: string) => void;
  onSimulateFall: () => void;
  /** One-line diagnostics of the mic and location, read every second (shown so a phone test can be debugged). */
  diag?: () => string;
}) {
  const [text, setText] = useState("");
  const [reset, setReset] = useState<Reset>("idle");
  const [acked, setAcked] = useState<string>();
  const [diagText, setDiagText] = useState("");

  useEffect(() => {
    if (!diag) return;
    const read = () => setDiagText(diag());
    read();
    const id = window.setInterval(read, 1000);
    return () => window.clearInterval(id);
  }, [diag]);

  // The acked id lives in the device client, not in React state: read it on a timer.
  useEffect(() => {
    const read = () => setAcked(lastAckedId());
    read();
    const id = window.setInterval(read, 1000);
    return () => window.clearInterval(id);
  }, [lastAckedId]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    onSendText(text);
    setText("");
  };

  const doReset = async () => {
    setReset("busy");
    try {
      await apiPostCoded("/api/voice/v1/dev/reset", { elder_id: PERSON_ID });
      setReset("done");
    } catch (e) {
      setReset(e instanceof ApiCodeError && e.status === 403 ? "disabled" : "failed");
    }
  };

  const row = "flex justify-between gap-3 text-sm leading-[18px]";
  return (
    <section aria-label="Ferramentas de teste" className="mx-5 mt-3 flex flex-col gap-3 rounded-2xl border-2 border-dashed border-rule bg-paper p-4 text-ink">
      <h2 className="m-0 text-sm leading-[18px] font-bold">Ferramentas de teste</h2>
      <dl className="m-0 flex flex-col gap-1">
        <div className={row}>
          <dt className="text-ink-muted">Conexão</dt>
          <dd className="m-0 font-semibold">{connText[conn]}</dd>
        </div>
        <div className={row}>
          <dt className="text-ink-muted">Pulseira</dt>
          <dd className="m-0 font-semibold break-all">{DEVICE_ID}</dd>
        </div>
        <div className={row}>
          <dt className="text-ink-muted">Último evento confirmado</dt>
          <dd className="m-0 font-semibold break-all">{acked ?? "nenhum"}</dd>
        </div>
        <div className={row}>
          <dt className="text-ink-muted">Localização</dt>
          <dd className="m-0 font-semibold">{locationText[location]}</dd>
        </div>
      </dl>
      {diagText && <p className="m-0 font-mono text-xs leading-4 break-all text-ink-muted">{diagText}</p>}

      <HeardList />

      <form onSubmit={submit} className="flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="Frase para enviar como fala"
          placeholder="Digite uma frase"
          className="h-11 min-w-0 flex-1 rounded-full border-2 border-rule bg-bg px-4 font-sans text-base text-ink"
        />
        <button type="submit" disabled={!text.trim()} className="h-11 shrink-0 cursor-pointer rounded-full bg-primary-strong px-4 font-sans text-sm font-bold text-on-primary disabled:opacity-50">
          Enviar como fala
        </button>
      </form>

      <PillButton onClick={onSimulateFall}>Simular queda</PillButton>

      {reset === "idle" && <QuietLink onClick={() => setReset("confirm")}>Limpar relatos</QuietLink>}
      {reset === "confirm" && (
        <div className="flex flex-col gap-2">
          <p className="m-0 text-sm leading-[18px] font-semibold">Apagar todos os relatos de teste? Não dá para desfazer.</p>
          <div className="flex gap-2">
            <PillButton className="flex-1" onClick={() => setReset("idle")}>
              Cancelar
            </PillButton>
            <PillButton tone="urgent" className="flex-1" onClick={() => void doReset()}>
              Apagar
            </PillButton>
          </div>
        </div>
      )}
      {reset === "busy" && <p className="m-0 text-center text-sm text-ink-muted">Limpando…</p>}
      {reset === "done" && <p role="status" className="m-0 text-center text-sm font-semibold">Relatos apagados.</p>}
      {reset === "disabled" && <p role="status" className="m-0 text-center text-sm font-semibold text-urgent">Ferramentas de teste desligadas no servidor</p>}
      {reset === "failed" && <p role="status" className="m-0 text-center text-sm font-semibold text-urgent">Não consegui limpar agora.</p>}
      {(reset === "done" || reset === "disabled" || reset === "failed") && <QuietLink onClick={() => setReset("idle")}>Fechar aviso</QuietLink>}
    </section>
  );
}
