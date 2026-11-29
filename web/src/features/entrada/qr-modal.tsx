import { useEffect, useRef } from "react";
import { AnimatePresence, motion } from "motion/react";
import { QRCodeSVG } from "qrcode.react";
import { Link } from "react-router";
import { easeOutSoft } from "../../components/motion";
import { getBoot } from "../../lib/session";
import { qrTarget } from "../onboarding/entry";

/**
 * "Simular a pulseira no celular": QR code that opens /pulseira on the juror's phone (with the evaluator's code in evaluator
 * mode). Without a session there the phone could not connect (it has no Seu José yet), so the modal sends to the
 * signup instead.
 */
export function QrModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const boot = getBoot();
  const signupFirst = boot.required && boot.session === null;
  const closeRef = useRef<HTMLButtonElement>(null);
  // With the evaluator's session the QR carries their code: the phone pairs with their own Seu José.
  const url = typeof window === "undefined" ? "/pulseira" : qrTarget(window.location.origin, boot);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    closeRef.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center px-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22, ease: easeOutSoft }}
        >
          <div className="absolute inset-0 bg-ink/40" onClick={onClose} aria-hidden />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="qr-title"
            aria-describedby="qr-desc"
            className="relative flex w-full max-w-[400px] flex-col gap-5 rounded-[12px] bg-white p-8 shadow-[0_8px_32px_rgba(29,23,41,0.10)]"
            initial={{ opacity: 0, scale: 0.98, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 6 }}
            transition={{ duration: 0.28, ease: easeOutSoft }}
          >
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="absolute top-4 right-4 flex size-10 items-center justify-center rounded-full text-ink-muted transition-colors duration-200 hover:bg-paper hover:text-ink active:scale-[0.96]"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
            <div className="flex flex-col gap-2 pr-10">
              <h2 id="qr-title" className="text-[22px] leading-7 font-semibold tracking-[-0.02em] text-ink">
                Simular a pulseira no celular
              </h2>
              <p id="qr-desc" className="text-[15px] leading-[22px] text-ink-muted">
                {signupFirst
                  ? "A Nolie foi feita para a pulseira. Para testar sem ela, faça um cadastro rápido: depois a Nolie mostra o código que faz o seu celular simular a pulseira do Seu José."
                  : "A Nolie foi feita para a pulseira. Sem ela por perto, aponte a câmera do celular para o código e ele simula a pulseira do Seu José."}
              </p>
            </div>
            {signupFirst ? (
              <Link
                to="/comecar"
                className="flex items-center justify-center rounded-full bg-ink px-6 py-3.5 text-[16px] leading-5 font-medium text-white transition-[transform,background-color] duration-200 ease-out-soft hover:bg-primary-strong active:scale-[0.98]"
              >
                Entrar na plataforma
              </Link>
            ) : (
              <>
                <div className="flex items-center justify-center rounded-[8px] bg-paper p-6">
                  <div className="rounded-[8px] bg-white p-4">
                    <QRCodeSVG value={url} size={200} fgColor="#1D1729" bgColor="#FFFFFF" level="M" title="Código QR para abrir a pulseira" />
                  </div>
                </div>
                <p className="text-center text-[13px] leading-[18px] break-all text-ink-muted">{url}</p>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
