import { useEffect, useRef, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Link } from "react-router";
import { easeOutSoft } from "../../components/motion";
import { useMedications } from "../settings/meds-form";
import { useDoctors } from "../settings/doctors-form";
import { specialtyLabel } from "../settings/doctors";
import { useProfile } from "../settings/profile";
import { useOverview } from "../painel/live";

/**
 * Paper "3 Modal Seu José": the first thing "Pronto" shows after the signup. Who the evaluator is testing with,
 * read from the server (the medicines and doctors are the ones the settings tabs edit; nothing is made up here),
 * a way to edit them, and "Continuar" to the ready screen.
 */

const firstName = (name: string | undefined) => name?.trim().split(/\s+/)[0] ?? "";

/** "cardiologista", "clínico geral": the settings' label, lower case like the rest of the line. */
const specialtyText = (value: string) => {
  const label = specialtyLabel(value);
  return label.charAt(0).toLowerCase() + label.slice(1);
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-[10px]">
      <h3 className="text-xs leading-4 font-semibold tracking-[0.06em] text-ink-muted uppercase">{title}</h3>
      {children}
    </section>
  );
}

function Row({ main, side }: { main: string; side?: string | null }) {
  return (
    <li className="flex items-baseline justify-between gap-4 border-b border-rule py-3">
      <span className="min-w-0 text-[16px] leading-5 font-semibold break-words text-ink">{main}</span>
      {side && <span className="shrink-0 text-right text-[14px] leading-[18px] text-ink-muted">{side}</span>}
    </li>
  );
}

function Quiet({ children }: { children: ReactNode }) {
  return <p className="py-3 text-[14px] leading-5 text-ink-muted">{children}</p>;
}

export function SeuJoseModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const meds = useMedications();
  const doctors = useDoctors();
  const profile = useProfile();
  const overview = useOverview();
  const continueRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    continueRef.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [open, onClose]);

  const name = firstName(profile.data?.name);
  const age = overview.data?.person.age;
  const medItems = meds.data?.items ?? [];
  const doctorItems = doctors.data?.items ?? [];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center px-4 py-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22, ease: easeOutSoft }}
        >
          <div className="absolute inset-0 bg-ink/70" onClick={onClose} aria-hidden />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="seu-jose-title"
            aria-describedby="seu-jose-desc"
            className="relative flex max-h-full w-full max-w-[600px] flex-col gap-[26px] overflow-y-auto rounded-[20px] bg-white p-6 shadow-[0_24px_60px_rgba(29,23,41,0.25)] md:p-9"
            initial={{ opacity: 0, scale: 0.98, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 6 }}
            transition={{ duration: 0.28, ease: easeOutSoft }}
          >
            <header className="flex flex-col gap-[10px]">
              <p className="flex items-center gap-2 text-[14px] leading-[18px] font-semibold text-resolved">
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-resolved" />
                WhatsApp confirmado
              </p>
              <h2 id="seu-jose-title" className="text-xl leading-[34px] font-bold tracking-tight text-ink md:text-2xl md:leading-[36px]">
                {name ? `Pronto, ${name}.` : "Pronto."} O idoso integrado para você é o Seu José.
              </h2>
              <p id="seu-jose-desc" className="text-[16px] leading-6 text-ink-muted">
                {typeof age === "number" ? `Ele tem ${age} anos e já vem` : "Ele já vem"} com remédios e médicos, para você testar sem cadastrar nada agora.
              </p>
            </header>

            <Section title="Remédios">
              {meds.isError ? (
                <Quiet>Não deu para carregar os remédios agora. Eles estão em Configurações.</Quiet>
              ) : !meds.data ? (
                <Quiet>Carregando…</Quiet>
              ) : medItems.length === 0 ? (
                <Quiet>Nenhum remédio cadastrado.</Quiet>
              ) : (
                <ul>
                  {medItems.map((m) => (
                    <Row key={m.id} main={`${m.name}${m.dose ? ` ${m.dose}` : ""}`} side={m.purpose} />
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Médicos">
              {doctors.isError ? (
                <Quiet>Não deu para carregar os médicos agora. Eles estão em Configurações.</Quiet>
              ) : !doctors.data ? (
                <Quiet>Carregando…</Quiet>
              ) : doctorItems.length === 0 ? (
                <Quiet>Nenhum médico cadastrado.</Quiet>
              ) : (
                <>
                  <ul>
                    {doctorItems.map((d) => (
                      <Row key={d.id} main={d.name} side={d.specialty ? specialtyText(d.specialty) : null} />
                    ))}
                  </ul>
                  <p className="text-[14px] leading-5 text-ink-muted">Os médicos usam o seu número, para a mensagem ao médico chegar em você durante o teste.</p>
                </>
              )}
            </Section>

            <div className="flex flex-col-reverse items-stretch gap-4 pt-1 sm:flex-row sm:items-center sm:justify-between">
              <Link
                to="/config?tab=remedios"
                className="w-fit self-center text-sm leading-[18px] font-semibold text-primary-strong underline decoration-1 underline-offset-[3px] hover:text-ink sm:self-auto"
              >
                Editar remédios e médicos
              </Link>
              <button
                ref={continueRef}
                type="button"
                onClick={onClose}
                className="cursor-pointer rounded-full bg-ink px-[26px] py-[13px] text-[16px] leading-5 font-semibold text-white transition-[transform,background-color] duration-200 ease-out-soft hover:bg-primary-strong active:scale-[0.98]"
              >
                Continuar
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
