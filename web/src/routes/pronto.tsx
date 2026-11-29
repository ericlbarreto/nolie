import { useState, type ReactNode } from "react";
import { Link, Navigate } from "react-router";
import { QRCodeSVG } from "qrcode.react";
import { AGENT_WHATSAPP } from "../lib/api";
import { getBoot, type Session } from "../lib/session";
import { useOnboardingConfig } from "../features/onboarding/config";
import { agentChatLink, prontoRedirect, pulseiraLink } from "../features/onboarding/entry";
import { LeaveConfirm } from "../features/onboarding/leave";
import { SeuJoseModal } from "../features/onboarding/seu-jose-modal";
import { CopyLink, OnboardingHeader, outlineButton, WHATSAPP_GREEN, WhatsAppIcon } from "../features/onboarding/ui";

/**
 * `/pronto` (Paper "4 Pronto", computer and phone): after the Seu José summary (modal), the phone becomes the
 * wristband: a QR and a link with the evaluator's code on a computer, "Simular a pulseira neste celular" on a phone.
 * Then the 4-step script, the Painel, WhatsApp, and the optional Google Agenda. Reads the session of this load.
 */
export default function Pronto() {
  const boot = getBoot();
  const away = prontoRedirect(boot.required, boot.session !== null);
  if (away || !boot.session) return <Navigate to={away ?? "/comecar"} replace />;
  return <Ready session={boot.session} />;
}

const STEPS: ReactNode[] = [
  <>Perto do celular, diga: <span className="font-semibold">“O remédio da pressão tá acabando.”</span></>,
  <>Mande um <span className="font-semibold">oi</span> para a Nolie no WhatsApp e pergunte como ele está.</>,
  <>Jogue o celular no sofá para simular uma <span className="font-semibold">queda</span> e não toque em nada.</>,
  <>Abra o Painel e veja tudo organizado; converse com o agente por lá.</>,
];

function Script() {
  return (
    <section className="flex flex-col border-t border-rule">
      <h2 className="pt-[18px] pb-[6px] text-xs leading-4 font-semibold tracking-[0.06em] text-ink-muted uppercase">Para testar tudo</h2>
      <ol>
        {STEPS.map((step, i) => (
          <li key={i} className="flex gap-4 border-b border-rule py-3">
            <span aria-hidden className="w-6 shrink-0 text-[16px] leading-5 font-bold text-primary">{i + 1}</span>
            <span className="text-[16px] leading-[22px] text-ink">{step}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Ready({ session }: { session: Session }) {
  const [summaryOpen, setSummaryOpen] = useState(true);
  const [leaving, setLeaving] = useState(false);
  const config = useOnboardingConfig();
  const link = pulseiraLink(window.location.origin, session.accessCode);
  const whatsapp = agentChatLink(config.data?.whatsapp_number ?? AGENT_WHATSAPP);

  const whatsappButton = whatsapp && (
    <a href={whatsapp} target="_blank" rel="noopener noreferrer" className={outlineButton}>
      <WhatsAppIcon color={WHATSAPP_GREEN} />
      Falar com a Nolie no WhatsApp
    </a>
  );

  return (
    <div className="min-h-dvh bg-bg text-ink">
      <OnboardingHeader />
      <main className="mx-auto flex w-full max-w-[1120px] flex-col gap-6 px-5 pt-7 pb-10 md:gap-10 md:px-8 lg:flex-row lg:items-start lg:gap-[72px] md:pt-[72px] md:pb-[88px] xl:px-0">
        <div className="flex min-w-0 grow basis-0 flex-col gap-6 md:gap-7">
          <header className="flex flex-col gap-[14px]">
            <p className="text-xs leading-4 font-semibold tracking-[0.08em] text-primary-strong uppercase">Tudo pronto</p>
            <h1 className="text-2xl leading-9 font-bold tracking-[-0.035em] text-ink md:text-[48px] md:leading-[50px]">Agora o seu celular simula a pulseira do Seu José.</h1>
            <p className="text-[16px] leading-6 text-ink-muted md:text-base md:leading-[26px]">
              <span className="md:hidden">Toque em Simular a pulseira e depois em Começar.</span>
              <span className="hidden md:inline">Aponte a câmera para o código ao lado e toque em Começar.</span> Deixe a tela ligada enquanto testa. No dia a dia, é a pulseira que faz isso; o celular só simula para você testar sem ela.
            </p>
          </header>

          {/* On a phone: this phone is the wristband. */}
          <div className="flex flex-col gap-[10px] rounded-[16px] bg-paper p-5 md:hidden">
            <p className="text-sm leading-[22px] text-ink">Você está no celular. Use este mesmo aparelho para simular a pulseira:</p>
            <Link
              to="/pulseira"
              className="flex justify-center rounded-full bg-ink px-5 py-[15px] text-[16px] leading-5 font-semibold text-white transition-[transform,background-color] duration-200 ease-out-soft hover:bg-primary-strong active:scale-[0.98]"
            >
              Simular a pulseira neste celular
            </Link>
            <div className="flex flex-wrap items-baseline gap-x-1 text-[13px] leading-[18px] text-ink-muted">
              <span>Prefere outro celular?</span>
              <CopyLink link={link} label="Copie o link da pulseira." className="items-start" />
            </div>
          </div>

          <Script />

          {/* Phone: WhatsApp, then the Painel (both outlined). Computer: the Painel first, dark. */}
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-5">
            {whatsappButton}
            <Link
              to="/painel"
              className="flex justify-center rounded-full border border-rule px-5 py-[14px] text-sm leading-[18px] font-semibold text-ink transition-[transform,background-color,border-color] duration-200 ease-out-soft active:scale-[0.98] md:order-first md:border-transparent md:bg-ink md:px-[26px] md:text-[16px] md:leading-5 md:text-white md:hover:bg-primary-strong"
            >
              Abrir o Painel
            </Link>
          </div>

          <p className="text-[14px] leading-5 text-ink-muted">
            <Link to="/config?tab=apps" className="font-semibold text-primary-strong underline decoration-1 underline-offset-[3px] hover:text-ink">
              Conectar Google Agenda
            </Link>{" "}
            (opcional): as consultas que ele contar entram na sua agenda. O Google pode pedir uma liberação da equipe.
          </p>

          {session.confirmedPhoneMasked && (
            <div className="flex flex-col gap-3">
              <p className="text-[13px] leading-5 text-ink-muted">
                Confirmado pelo número {session.confirmedPhoneMasked} — não é você?{" "}
                <button type="button" onClick={() => setLeaving(true)} className="cursor-pointer font-semibold text-primary-strong underline decoration-1 underline-offset-[3px] hover:text-ink">
                  Sair
                </button>
              </p>
              {leaving && <LeaveConfirm onCancel={() => setLeaving(false)} />}
            </div>
          )}
        </div>

        {/* On a computer: the QR for the phone. */}
        <aside className="hidden w-[380px] shrink-0 flex-col items-center gap-[18px] rounded-[20px] bg-paper p-8 md:flex">
          <div className="flex size-[240px] items-center justify-center rounded-lg bg-white">
            <QRCodeSVG value={link} size={200} fgColor="#1D1729" bgColor="#FFFFFF" level="M" title="Código QR para abrir a pulseira no celular" />
          </div>
          <p className="text-sm leading-[18px] font-semibold text-ink">Abra no celular do teste</p>
          <p className="text-center text-xs leading-[18px] text-ink-muted">Ou copie o link da pulseira e abra no Safari ou no Chrome do celular.</p>
          <CopyLink link={link} label="Copiar link" />
        </aside>
      </main>

      <SeuJoseModal open={summaryOpen} onClose={() => setSummaryOpen(false)} />
    </div>
  );
}
