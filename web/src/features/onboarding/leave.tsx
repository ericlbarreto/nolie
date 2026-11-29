import { useState } from "react";
import { API_URL } from "../../lib/api";
import { clearSession, getBoot } from "../../lib/session";
import { leaveSession } from "./access";
import { darkButton, linkButton } from "./ui";

/**
 * "Sair" on "Pronto" and "Sair e recomeçar" in Configurações (evaluator mode only): the API retires this Seu José,
 * the browser forgets the session and the signup opens with a full load (every module rereads the session).
 */
export function useLeave() {
  const [state, setState] = useState<"idle" | "leaving" | "error">("idle");
  const leave = async () => {
    const code = getBoot().session?.accessCode;
    if (!code) return;
    setState("leaving");
    if ((await leaveSession(API_URL, code, (url, init) => fetch(url, init))) === "left") {
      clearSession();
      window.location.replace("/comecar");
      return;
    }
    setState("error");
  };
  return { state, leave };
}

/** Whether this browser holds an evaluator's session, so leaving it makes sense. Mode "0": never. */
export function canLeave(): boolean {
  const boot = getBoot();
  return boot.required && boot.session !== null;
}

/** The second step before leaving: what it erases, and the way back. */
export function LeaveConfirm({ onCancel }: { onCancel: () => void }) {
  const { state, leave } = useLeave();
  return (
    <div role="group" aria-label="Sair do teste" className="flex flex-col gap-3 rounded-[12px] border border-rule bg-white p-4">
      <p className="text-[14px] leading-5 text-ink">
        Isso apaga este Seu José de teste e tudo o que ele tem. Para testar de novo, é só fazer outro cadastro.
      </p>
      <div className="flex flex-wrap items-center gap-4">
        <button type="button" onClick={() => void leave()} disabled={state === "leaving"} className={darkButton}>
          {state === "leaving" ? "Saindo…" : "Sair e apagar"}
        </button>
        <button type="button" onClick={onCancel} disabled={state === "leaving"} className={linkButton}>
          Cancelar
        </button>
      </div>
      {state === "error" && <p role="alert" className="text-[13px] leading-5 text-urgent">Não deu para sair agora. Tente de novo.</p>}
    </div>
  );
}
