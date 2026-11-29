import { useEffect, useRef, useState } from "react";
import { API_URL } from "../../lib/api";
import { forgetHere, getBoot, setLeaving } from "../../lib/session";
import { leaveSession } from "./access";
import { darkButton, linkButton } from "./ui";

/**
 * "Sair" on "Pronto" and "Sair e recomeçar" in Configurações (evaluator mode only): the API retires this Seu José,
 * the browser forgets the session and the signup opens with a full load (every module rereads the session).
 */
export function useLeave() {
  const [state, setState] = useState<"idle" | "leaving" | "error">("idle");
  const failed = useRef(false);
  const leave = async () => {
    const code = getBoot().session?.accessCode;
    if (!code) return;
    failed.current = false;
    setState("leaving");
    // The API closes this Seu José's sockets (4401) before it answers: that is not "expirou".
    setLeaving(true);
    if ((await leaveSession(API_URL, code, (url, init) => fetch(url, init))) === "left") {
      forgetHere();
      return;
    }
    // Still "leaving" while the error shows: a leave that failed after the code stopped working turns every other
    // call into 401/4401, and that must not become "expirou" (trying again still works: leave accepts that code).
    failed.current = true;
    setState("error");
  };
  /** "Cancelar" after a failed leave: back to an ordinary session. */
  const cancel = () => {
    failed.current = false;
    setLeaving(false);
  };
  // Leaving the screen after a failed leave counts as "Cancelar".
  useEffect(() => () => { if (failed.current) setLeaving(false); }, []);
  return { state, leave, cancel };
}

/** Whether this browser holds an evaluator's session, so leaving it makes sense. Mode "0": never. */
export function canLeave(): boolean {
  const boot = getBoot();
  return boot.required && boot.session !== null;
}

/** The second step before leaving: what it erases, and the way back. */
export function LeaveConfirm({ onCancel }: { onCancel: () => void }) {
  const { state, leave, cancel } = useLeave();
  return (
    <div role="group" aria-label="Sair do teste" className="flex flex-col gap-3 rounded-[12px] border border-rule bg-white p-4">
      <p className="text-[14px] leading-5 text-ink">
        Isso apaga este Seu José de teste e tudo o que ele tem. Para testar de novo, é só fazer outro cadastro.
      </p>
      <div className="flex flex-wrap items-center gap-4">
        <button type="button" onClick={() => void leave()} disabled={state === "leaving"} className={darkButton}>
          {state === "leaving" ? "Saindo…" : "Sair e apagar"}
        </button>
        <button type="button" onClick={() => { cancel(); onCancel(); }} disabled={state === "leaving"} className={linkButton}>
          Cancelar
        </button>
      </div>
      {state === "error" && (
        <div className="flex flex-col gap-2">
          <p role="alert" className="text-[13px] leading-5 text-urgent">Não deu para sair agora. Tente de novo.</p>
          <p className="text-[13px] leading-5 text-ink-muted">
            Se continuar sem dar, você pode sair só deste navegador. Este Seu José de teste continua no servidor e é apagado
            sozinho depois de alguns dias sem uso.
          </p>
          <button type="button" onClick={() => forgetHere()} className={linkButton}>
            Sair só deste navegador
          </button>
        </div>
      )}
    </div>
  );
}
