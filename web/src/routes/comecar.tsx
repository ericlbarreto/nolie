import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Navigate, useSearchParams } from "react-router";
import { API_URL, ApiCodeError, apiPostCoded } from "../lib/api";
import { getBoot } from "../lib/session";
import { ConfirmStep } from "../features/onboarding/confirm-step";
import { useOnboardingConfig } from "../features/onboarding/config";
import { comecarRedirect } from "../features/onboarding/entry";
import { darkButton, OnboardingHeader, SlotsFullCard, StateCard, WhatsAppIcon } from "../features/onboarding/ui";
import { emptySignup, startError, toStartBody, validateSignup, waitLabel, WAIT_OPTIONS, type SignupErrors, type SignupForm, type StartAnswer } from "../features/onboarding/form";
import { canUseLocation, CHECK_NUMBER_HINT, fetchAddress, fillAddress, locateAddress, locationErrorMessage, OSM_ATTRIBUTION } from "../features/onboarding/geocode";
import { formatPhone } from "../features/settings/phone";

/**
 * `/comecar`, the evaluator signup (Paper "Onboarding · 1 Começar" and "2 Confirmar pelo WhatsApp"): three
 * short blocks, then the WhatsApp confirmation. There is no phone field for the evaluator: the number that
 * sends the code becomes the owner. The address is typed, or filled from the
 * current location ("Usar minha localização atual", still editable).
 */

const field =
  "w-full rounded-[10px] border border-rule bg-white px-[14px] py-[11px] text-sm leading-[18px] text-ink outline-none transition-colors placeholder:text-ink-muted/70 focus:border-ink aria-[invalid=true]:border-urgent";
const smallField =
  "w-full rounded-[10px] border border-rule bg-white px-3 py-[10px] text-[14px] leading-[18px] text-ink outline-none transition-colors placeholder:text-ink-muted/70 focus:border-ink aria-[invalid=true]:border-urgent";

/** The order the form checks its fields in, to focus the first wrong one. */
const FIELD_ORDER: (keyof SignupErrors)[] = ["name", "calleeName", "calleePhone", "waitS", "address", "city"];

function Shell({ wide, children }: { wide: boolean; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-bg text-ink">
      <OnboardingHeader note="Leva 2 minutos" />
      <main className={`mx-auto flex w-full flex-col px-5 pt-7 pb-10 md:px-0 md:pt-16 md:pb-20 ${wide ? "md:w-[640px]" : "md:w-[560px] md:pt-20"}`}>{children}</main>
    </div>
  );
}

function FieldError({ id, text }: { id: string; text?: string }) {
  if (!text) return null;
  return <p id={id} className="text-[13px] leading-5 text-urgent">{text}</p>;
}

function Block({ n, title, lead, children }: { n: number; title: string; lead: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-t border-rule pt-[22px] md:flex-row md:gap-6 md:pt-7">
      <p aria-hidden className="w-8 shrink-0 text-lg leading-[28px] font-bold text-primary">{n}</p>
      <div className="flex min-w-0 grow basis-0 flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-[20px] leading-6 font-semibold tracking-[-0.015em] text-ink md:text-lg md:leading-[28px]">
            <span className="sr-only">{n}. </span>
            {title}
          </h2>
          <p className="text-sm leading-[22px] text-ink-muted">{lead}</p>
        </div>
        {children}
      </div>
    </section>
  );
}

/** A "who gets the call" option: the whole card is the radio; `children` (the other person's fields) sit below. */
function Choice({ name, checked, onSelect, title, hint, children }: { name: string; checked: boolean; onSelect: () => void; title: string; hint: string; children?: ReactNode }) {
  const hintId = useId();
  return (
    <div className={`flex flex-col gap-3 rounded-lg px-[18px] py-4 transition-colors ${checked ? "border-[1.5px] border-primary-strong bg-paper" : "border border-rule hover:border-ink-muted"}`}>
      <label className="flex cursor-pointer items-start gap-[14px]">
        <input type="radio" name={name} value={title} checked={checked} onChange={onSelect} aria-label={title} aria-describedby={hintId} className="peer sr-only" />
        <span
          aria-hidden
          className={`mt-px size-5 shrink-0 rounded-full border-solid peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary-strong ${checked ? "border-[6px] border-primary-strong bg-white" : "border-[1.5px] border-[#B5AFC0] bg-white"}`}
        />
        <span className="flex flex-col gap-[2px]">
          <span className="text-[16px] leading-5 font-semibold text-ink">{title}</span>
          <span id={hintId} className="text-[14px] leading-5 text-ink-muted">{hint}</span>
        </span>
      </label>
      {children && <div className="flex flex-col gap-3 md:pl-[34px]">{children}</div>}
    </div>
  );
}

function SignupFormView({ form, setForm, errors, sending, sendError, onSubmit }: {
  form: SignupForm;
  setForm: (f: SignupForm) => void;
  errors: SignupErrors;
  sending: boolean;
  sendError: string | null;
  onSubmit: (e: FormEvent) => void;
}) {
  const uid = useId();
  const id = (k: keyof SignupErrors) => `${uid}-${k}`;
  const [waitOpen, setWaitOpen] = useState(false);
  const [locating, setLocating] = useState(false);
  // The answer lands seconds later: fill onto what the form holds then, not what it held at the tap.
  const latest = useRef(form);
  latest.current = form;
  /** After a fill: "Confira o número da casa."; after a failure: its message (neither blocks typing). */
  const [locationNote, setLocationNote] = useState<{ ok: boolean; text: string } | null>(null);
  const canLocate = API_URL !== undefined && canUseLocation({ geolocation: globalThis.navigator?.geolocation, isSecureContext: globalThis.isSecureContext });
  // The tap in flight: cancelled when the screen goes away, so a late answer never lands.
  const cancelLocate = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelLocate.current?.(), []);
  const useLocation = () => {
    setLocating(true);
    setLocationNote(null);
    cancelLocate.current?.();
    cancelLocate.current = locateAddress({
      getPosition: (ok, fail) => navigator.geolocation.getCurrentPosition(
        (pos) => ok({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
        (err) => fail(err.code),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
      ),
      fetchAddress: (coords) => fetchAddress(API_URL!, coords, (url, init) => fetch(url, init)),
      onDone: (outcome) => {
        cancelLocate.current = null;
        if (outcome.kind === "ok") {
          setForm(fillAddress(latest.current, outcome));
          setLocationNote({ ok: true, text: CHECK_NUMBER_HINT });
        } else {
          setLocationNote({ ok: false, text: locationErrorMessage(outcome.failure) });
        }
        setLocating(false);
      },
    });
  };
  const set = (k: "name" | "calleeName" | "address" | "city") => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  const a11y = (k: keyof SignupErrors) => ({ id: id(k), name: k, "aria-invalid": errors[k] ? true : undefined, "aria-describedby": errors[k] ? `${id(k)}-err` : undefined });

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-7 md:gap-10">
      <header className="flex flex-col gap-[14px]">
        <p className="text-xs leading-4 font-semibold tracking-[0.08em] text-primary-strong uppercase">Antes de testar</p>
        <h1 className="text-2xl leading-9 font-bold tracking-[-0.035em] text-ink md:text-[44px] md:leading-[48px]">Três coisas rápidas e a Nolie passa a avisar você.</h1>
        <p className="text-[16px] leading-6 text-ink-muted md:text-base md:leading-[26px]">
          Você vai testar como alguém da família do Seu José, um idoso que já vem pronto, com os remédios cadastrados. No dia a dia, é a pulseira que ouve e percebe a queda; neste teste, o seu celular simula a pulseira.
        </p>
      </header>

      <Block n={1} title="Você" lead="Assim a Nolie sabe como chamar você nas mensagens.">
        <div className="flex flex-col gap-3 md:flex-row">
          <div className="flex grow basis-0 flex-col gap-[6px]">
            <label htmlFor={id("name")} className="text-xs leading-4 font-medium text-ink">Seu nome</label>
            <input {...a11y("name")} className={field} value={form.name} onChange={set("name")} maxLength={100} autoComplete="name" placeholder="Ex.: Ana Ribeiro" />
            <FieldError id={`${id("name")}-err`} text={errors.name} />
          </div>
          <div className="flex grow basis-0 flex-col justify-end">
            {/* Aligned with the field, not with its error. */}
            <p className={`flex items-center gap-2 rounded-[10px] bg-paper px-[14px] py-[11px] text-[14px] leading-5 text-ink ${errors.name ? "md:mb-6" : ""}`}>
              <WhatsAppIcon color="#1F8F4E" />
              O seu WhatsApp é confirmado no próximo passo, sem digitar.
            </p>
          </div>
        </div>
      </Block>

      <Block n={2} title="Numa queda, quem é avisado?" lead={form.waitS === 0 ? "A Nolie manda uma mensagem no WhatsApp e liga na mesma hora." : `Primeiro vai uma mensagem no WhatsApp. Se ninguém responder em ${waitLabel(form.waitS)}, a Nolie liga.`}>
        <fieldset className="flex flex-col gap-4">
          <legend className="sr-only">Quem recebe a ligação</legend>
          <Choice name={`${uid}-who`} checked={!form.other} onSelect={() => setForm({ ...form, other: false })} title="Você recebe a mensagem e a ligação" hint="Mais simples para testar sozinho." />
          <Choice name={`${uid}-who`} checked={form.other} onSelect={() => setForm({ ...form, other: true })} title="Outra pessoa recebe a ligação" hint="Você fica com a mensagem; outra pessoa atende a ligação.">
            {form.other && (
              <>
                <div className="flex flex-col gap-1">
                  <label htmlFor={id("calleeName")} className="sr-only">Nome de quem recebe a ligação</label>
                  <input {...a11y("calleeName")} className={smallField} value={form.calleeName} onChange={set("calleeName")} maxLength={100} autoComplete="off" placeholder="Nome de quem atende" />
                  <FieldError id={`${id("calleeName")}-err`} text={errors.calleeName} />
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor={id("calleePhone")} className="sr-only">Telefone de quem recebe a ligação</label>
                  <input
                    {...a11y("calleePhone")}
                    className={smallField}
                    type="tel"
                    inputMode="tel"
                    value={form.calleePhone}
                    onChange={(e) => setForm({ ...form, calleePhone: formatPhone(e.target.value) })}
                    maxLength={20}
                    autoComplete="off"
                    placeholder="+55 11 91234-5678"
                  />
                  <FieldError id={`${id("calleePhone")}-err`} text={errors.calleePhone} />
                </div>
                <p className="text-xs leading-[18px] text-ink-muted">Só recebe a ligação. Não precisa confirmar nada.</p>
              </>
            )}
          </Choice>
        </fieldset>
        <button
          type="button"
          aria-expanded={waitOpen}
          aria-controls={id("waitS")}
          onClick={() => setWaitOpen(!waitOpen)}
          className="w-fit cursor-pointer text-left text-[14px] leading-[18px] font-medium text-primary-strong underline decoration-1 underline-offset-[3px] hover:text-ink"
        >
          Ajustar o tempo entre a mensagem e a ligação ({waitLabel(form.waitS)})
        </button>
        {waitOpen && (
          <div id={id("waitS")} role="group" aria-label="Tempo entre a mensagem e a ligação" className="flex flex-wrap gap-2">
            {WAIT_OPTIONS.map((w) => (
              <button
                key={w}
                type="button"
                aria-pressed={form.waitS === w}
                onClick={() => setForm({ ...form, waitS: w })}
                className={`cursor-pointer rounded-full px-4 py-2 text-[14px] leading-[18px] font-medium transition-colors ${form.waitS === w ? "border-[1.5px] border-primary-strong bg-paper text-ink" : "border border-rule text-ink-muted hover:border-ink-muted hover:text-ink"}`}
              >
                {waitLabel(w)}
              </button>
            ))}
          </div>
        )}
      </Block>

      <Block n={3} title="Onde o Seu José mora?" lead="Pode ser o seu endereço. É por ele que a Nolie acha farmácias e mostra o mapa.">
        <div className="flex flex-col gap-3 md:flex-row">
          <div className="flex grow-2 basis-0 flex-col gap-[6px]">
            <label htmlFor={id("address")} className="text-xs leading-4 font-medium text-ink">Endereço</label>
            <input {...a11y("address")} className={field} value={form.address} onChange={set("address")} maxLength={220} autoComplete="street-address" placeholder="Ex.: Rua Harmonia, 250 - Vila Madalena" />
            <FieldError id={`${id("address")}-err`} text={errors.address} />
          </div>
          <div className="flex grow basis-0 flex-col gap-[6px]">
            <label htmlFor={id("city")} className="text-xs leading-4 font-medium text-ink">Cidade</label>
            <input {...a11y("city")} className={field} value={form.city} onChange={set("city")} maxLength={100} autoComplete="address-level2" placeholder="Ex.: São Paulo" />
            <FieldError id={`${id("city")}-err`} text={errors.city} />
          </div>
        </div>
        {canLocate && (
          <div className="flex flex-col gap-2">
            <button
              type="button"
              disabled={locating}
              onClick={useLocation}
              className="flex w-fit cursor-pointer items-center gap-[10px] rounded-full border border-rule bg-white px-4 py-[10px] text-[15px] leading-[18px] font-semibold text-ink transition-colors hover:border-ink-muted disabled:cursor-not-allowed disabled:opacity-60"
            >
              <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" className="shrink-0">
                <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" fill="none" stroke="#4A2C82" strokeWidth="2" />
                <circle cx="12" cy="9.5" r="2.5" fill="none" stroke="#4A2C82" strokeWidth="2" />
              </svg>
              {locating ? "Buscando endereço…" : "Usar minha localização atual"}
            </button>
            {locationNote && (
              <p role={locationNote.ok ? "status" : "alert"} className={`text-[13px] leading-5 ${locationNote.ok ? "text-ink-muted" : "text-urgent"}`}>{locationNote.text}</p>
            )}
            {locationNote?.ok && (
              <p className="text-[12px] leading-4 text-ink-muted">
                <a href={OSM_ATTRIBUTION.href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-ink">{OSM_ATTRIBUTION.label}</a>
              </p>
            )}
          </div>
        )}
      </Block>

      <div className="flex flex-col gap-3 border-t border-rule pt-7 md:pl-14">
        {sendError && <p role="alert" className="rounded-[10px] bg-urgent-soft px-3 py-2 text-[13px] leading-5 text-urgent">{sendError}</p>}
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-5">
          <button
            type="submit"
            disabled={sending}
            className="cursor-pointer rounded-full bg-ink px-[26px] py-[14px] text-[16px] leading-5 font-semibold text-white transition-[transform,background-color] duration-200 ease-out-soft hover:bg-primary-strong active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {sending ? "Enviando…" : "Continuar"}
          </button>
          <p className="text-[14px] leading-5 text-ink-muted">Depois, você confirma o seu WhatsApp e conecta o Google Agenda.</p>
        </div>
      </div>
    </form>
  );
}

type Step = { kind: "form" } | { kind: "confirm"; answer: StartAnswer; startedAt: number } | { kind: "slots_full" };

export default function Comecar() {
  // Mode "0" has no signup: the platform opens as before.
  const away = comecarRedirect(getBoot().required);
  if (away) return <Navigate to={away} replace />;
  return <Signup />;
}

function Signup() {
  const [params, setParams] = useSearchParams();
  const ended = params.get("motivo") === "expirou";
  const [form, setForm] = useState<SignupForm>(emptySignup);
  const [errors, setErrors] = useState<SignupErrors>({});
  const [step, setStep] = useState<Step>({ kind: "form" });
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  // No free slot left: say so before the evaluator types anything.
  const config = useOnboardingConfig();

  /** `POST /start` with the form as it is (also "Gerar novo código": the data stays). */
  const start = async () => {
    setSending(true);
    setSendError(null);
    try {
      const answer = await apiPostCoded<StartAnswer>("/api/onboarding/start", toStartBody(form));
      setStep({ kind: "confirm", answer, startedAt: Date.now() });
      window.scrollTo({ top: 0 });
    } catch (e) {
      const failure = e instanceof ApiCodeError ? startError(e.status, e.code) : startError(0, undefined);
      if (failure.kind === "slots_full") setStep({ kind: "slots_full" });
      else setSendError(failure.text);
    } finally {
      setSending(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const found = validateSignup(form);
    setErrors(found);
    const first = FIELD_ORDER.find((k) => found[k]);
    if (first) {
      // Each input is named after its field; the wait has no input (it always holds a valid choice).
      const el = (e.currentTarget as HTMLFormElement).elements.namedItem(first);
      if (el instanceof HTMLElement) el.focus();
      return;
    }
    void start();
  };

  if (ended) {
    return (
      <Shell wide={false}>
        <StateCard
          tone="muted"
          eyebrow="Acesso encerrado"
          title="Seu teste terminou ou expirou."
          action={
            <button type="button" onClick={() => setParams({}, { replace: true })} className={darkButton}>
              Começar de novo
            </button>
          }
        >
          Para testar de novo, faça um cadastro rápido. Leva 2 minutos.
        </StateCard>
      </Shell>
    );
  }

  if (step.kind === "slots_full" || (step.kind === "form" && config.data?.slots_left === 0)) {
    return (
      <Shell wide={false}>
        <SlotsFullCard />
      </Shell>
    );
  }

  if (step.kind === "confirm") {
    return (
      <Shell wide={false}>
        <ConfirmStep
          key={step.answer.pending_id}
          answer={step.answer}
          startedAt={step.startedAt}
          onNewCode={() => void start()}
          renewing={sending}
          renewError={sendError}
        />
      </Shell>
    );
  }

  return (
    <Shell wide>
      <SignupFormView form={form} setForm={(f) => { setForm(f); if (Object.keys(errors).length) setErrors(validateSignup(f)); }} errors={errors} sending={sending} sendError={sendError} onSubmit={onSubmit} />
    </Shell>
  );
}
