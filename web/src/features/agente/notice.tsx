import { useEffect } from "react";
import { AnimatePresence, motion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { ApiCodeError } from "../../lib/api";

/** What the screen tells the person when a task action did not reach the server. No cause, no judgement. */
export function errorMessage(status: number, code: string | undefined): string {
  if (status === 409 && code === "task_already_done") return "Outra pessoa já marcou essa tarefa como feita.";
  if (status === 0) return "Sem conexão com o servidor. Nada foi salvo.";
  return "Não deu para salvar. A tela voltou ao que está no servidor.";
}

/** The message for a rejected API call: the server's code when it sent one, the generic text otherwise. */
export function failureMessage(e: unknown): string {
  return e instanceof ApiCodeError ? errorMessage(e.status, e.code) : errorMessage(-1, undefined);
}

const HIDE_AFTER_MS = 6000;

/** A toast at the bottom of the screen; hides by itself after 6 s. `message` is null when there is nothing to say. */
export function Notice({ message, onClose }: { message: string | null; onClose: () => void }) {
  useEffect(() => {
    if (!message) return;
    const t = window.setTimeout(onClose, HIDE_AFTER_MS);
    return () => window.clearTimeout(t);
  }, [message, onClose]);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <AnimatePresence>
        {message && (
          <motion.div
            key={message}
            role="alert"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.25, ease: easeOutSoft }}
            className="pointer-events-auto flex max-w-[480px] items-center gap-3 rounded-[12px] bg-ink px-4 py-3 text-sm leading-5 text-white shadow-lg"
          >
            <span>{message}</span>
            <button type="button" onClick={onClose} className="shrink-0 rounded-md px-2 py-1 font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-white">
              Fechar
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
