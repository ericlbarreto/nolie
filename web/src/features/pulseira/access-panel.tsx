import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { QRCodeSVG } from "qrcode.react";
import { Link } from "react-router";
import { easeOutSoft } from "../../components/motion";
import { getBoot } from "../../lib/session";
import { qrTarget } from "../onboarding/entry";
import { CopyLink } from "../onboarding/ui";
import { useOverview } from "../painel/live";
import { isLocalOrigin, simulateCopy, wristbandStatus, type WristbandTone } from "./access";

/**
 * The "Pulseira" entry of the platform: the top bar button, its modal and the Configurações tab share one panel.
 * First how the real wristband is doing, then how to make a phone stand in for it (QR on a computer, a button on
 * a phone). In evaluator mode the QR carries the evaluator's code, like `/pronto`.
 */

const DOT: Record<WristbandTone, string> = {
  on: "bg-resolved",
  off: "bg-ink-muted/50",
  none: "bg-ink-muted/50",
  unknown: "bg-primary",
};

/** A small wristband, drawn in the text colour. */
export function WristbandIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M8.5 3h7l.6 3.2M8.5 21h7l.6-3.2M8.5 3l-.6 3.2M8.5 21l-.6-3.2" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <rect x="6" y="6.2" width="12" height="11.6" rx="3.2" stroke="currentColor" strokeWidth="1.7" />
      <path d="M12 9.5V12l1.6 1.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function useNow(everyMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

function useWristbandStatus() {
  const overview = useOverview();
  const now = useNow();
  return wristbandStatus(overview.data?.device, now);
}

/** Status of the real wristband, then the phone as a stand-in. */
export function WristbandPanel() {
  const boot = getBoot();
  const status = useWristbandStatus();
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const url = qrTarget(origin, boot);
  const path = url.slice(origin.replace(/\/+$/, "").length) || "/pulseira";
  const copy = simulateCopy(boot.required);

  return (
    <div className="flex flex-col gap-5">
      {!boot.required && (
        <section aria-labelledby="wristband-real" className="flex items-center gap-3.5 rounded-[14px] border border-rule p-4">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary-strong">
            <WristbandIcon size={22} />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <h3 id="wristband-real" className="flex items-center gap-2 text-[15px] leading-5 font-semibold text-ink">
              <span aria-hidden className={`size-2 shrink-0 rounded-full ${DOT[status.tone]}`} />
              {status.tone === "unknown" || status.tone === "none" ? "Pulseira do Seu José" : status.label}
            </h3>
            <p className="text-[13px] leading-[18px] text-ink-muted">
              {status.detail || "A pulseira ouve o Seu José, percebe a queda e avisa a família."}
            </p>
          </div>
        </section>
      )}

      <section aria-labelledby="wristband-simulate" className="flex flex-col gap-4 rounded-[14px] bg-paper p-5">
        <div className="flex flex-col gap-1">
          <h3 id="wristband-simulate" className="text-[17px] leading-6 font-semibold text-ink">{copy.title}</h3>
          <p className="text-[14px] leading-5 text-ink-muted">{copy.body}</p>
        </div>

        {/* Phone: this very phone becomes the wristband. */}
        <div className="flex flex-col gap-2 md:hidden">
          <Link
            to={path}
            className="flex items-center justify-center gap-2 rounded-full bg-ink px-6 py-3.5 text-[16px] leading-5 font-medium text-white transition-[transform,background-color] duration-200 hover:bg-primary-strong active:scale-[0.98]"
          >
            <WristbandIcon />
            Simular neste celular
          </Link>
          <p className="text-[13px] leading-[18px] text-ink-muted">Deixe a tela ligada enquanto testa.</p>
        </div>

        {/* Computer: point the phone's camera at the code. */}
        <div className="hidden items-center gap-5 md:flex">
          <div className="shrink-0 rounded-[10px] bg-white p-3">
            <QRCodeSVG value={url} size={148} fgColor="#1D1729" bgColor="#FFFFFF" level="M" title="Código QR para simular a pulseira no celular" />
          </div>
          <ol className="flex flex-col gap-2 text-[14px] leading-5 text-ink">
            <li>1. Aponte a câmera do celular para o código.</li>
            <li>2. Abra o link no Safari ou no Chrome.</li>
            <li>3. Toque em Começar e deixe a tela ligada.</li>
            <li className="pt-1"><CopyLink link={url} label="Ou copie o link" className="items-start" /></li>
          </ol>
        </div>

        {isLocalOrigin(origin) && (
          <p className="hidden text-[12px] leading-[18px] text-pending md:block">
            Endereço local: o celular não abre <code>localhost</code>. Rode o site com <code>--host</code> e abra pelo IP do computador na mesma rede.
          </p>
        )}
      </section>
    </div>
  );
}

/** The modal the top bar button opens. */
export function WristbandModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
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
          className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:px-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22, ease: easeOutSoft }}
        >
          <div className="absolute inset-0 bg-ink/40" onClick={onClose} aria-hidden />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="wristband-title"
            className="relative flex max-h-[92dvh] w-full flex-col gap-5 overflow-y-auto rounded-t-[20px] bg-white p-6 shadow-[0_8px_32px_rgba(29,23,41,0.10)] md:max-w-[520px] md:rounded-[16px] md:p-8"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.28, ease: easeOutSoft }}
          >
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="absolute top-4 right-4 flex size-10 items-center justify-center rounded-full text-ink-muted transition-colors duration-200 hover:bg-paper hover:text-ink"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
            <h2 id="wristband-title" className="pr-10 text-[22px] leading-7 font-semibold tracking-[-0.02em] text-ink">Pulseira</h2>
            <WristbandPanel />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Top bar: "Pulseira" with its status dot; opens the modal. `compact` (phone) shows only the icon and the dot. */
export function WristbandButton({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const status = useWristbandStatus();
  const label = compact ? undefined : getBoot().required ? "Simular pulseira" : status.label;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={compact ? `${status.label}: simular no celular` : undefined}
        aria-haspopup="dialog"
        className={`relative flex shrink-0 cursor-pointer items-center gap-2 rounded-full border border-rule text-[14px] leading-[18px] font-medium text-ink transition-colors hover:bg-[#F2F1F4] ${compact ? "size-10 justify-center" : "py-2 pr-3.5 pl-3"}`}
      >
        <WristbandIcon />
        {label}
        <span aria-hidden className={`size-2 rounded-full ${DOT[status.tone]} ${compact ? "absolute top-1.5 right-1.5 ring-2 ring-white" : ""}`} />
      </button>
      <WristbandModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
