import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { API_URL } from "../../lib/api";
import { saveSession } from "../../lib/session";
import { exchangeCode } from "./access";
import { withoutCode } from "./entry";
import { CopyLink } from "./ui";

/**
 * The wristband page before it is a wristband (evaluator mode): Paper "6 Pulseira sem cadastro (celular)" and the
 * same layout for the pairing link's states. None of these opens a socket or sends a request with demo ids.
 */

function PhoneIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <rect x="7" y="3" width="10" height="18" rx="3" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M10 17h4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

const primary =
  "flex cursor-pointer justify-center rounded-full bg-ink px-5 py-[15px] text-[16px] leading-5 font-semibold text-white transition-[transform,background-color] duration-200 ease-out-soft hover:bg-primary-strong active:scale-[0.98]";

function PhoneScreen({ title, children, action, note }: { title: string; children: ReactNode; action?: ReactNode; note?: ReactNode }) {
  return (
    <div className="min-h-dvh bg-bg">
      <main className="mx-auto flex min-h-dvh w-full max-w-[390px] flex-col justify-center gap-5 px-6 pt-14 pb-10 font-sans text-ink">
        <span className="flex size-16 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary-strong">
          <PhoneIcon />
        </span>
        <h1 className="text-[30px] leading-[34px] font-bold tracking-tight text-ink">{title}</h1>
        <p role="status" className="text-base leading-[26px] text-ink-muted">{children}</p>
        {action}
        {note && <p className="text-center text-[14px] leading-5 text-ink-muted">{note}</p>}
      </main>
    </div>
  );
}

/** Evaluator mode, no session on this phone and no pairing link. */
export function PulseiraNoSession() {
  return (
    <PhoneScreen
      title="Primeiro, faça o cadastro."
      action={<Link to="/comecar" className={primary}>Fazer o cadastro</Link>}
      note="Já fez no computador? Abra o link da pulseira que aparece lá."
    >
      Esta pulseira ainda não está ligada a ninguém. Faça o cadastro rápido e depois abra o link ou o QR que aparece no final.
    </PhoneScreen>
  );
}

/**
 * The pairing link opened inside another app (Instagram, WhatsApp...): that browser keeps its own storage and
 * lacks the sensors, so the code is not taken here.
 */
export function PulseiraEmbedded() {
  return (
    <PhoneScreen
      title="Abra no Safari ou no Chrome."
      action={<CopyLink link={window.location.href} label="Copiar o link" />}
      note="Depois, cole o link no Safari ou no Chrome deste celular."
    >
      Este link abriu dentro de outro app, e aqui o celular não consegue ser a pulseira. Toque no menu do app (⋯) e escolha abrir no navegador.
    </PhoneScreen>
  );
}

/** Drops `?c=` from the address bar and the history entry. */
function forgetCode(): void {
  const { pathname, search, hash } = window.location;
  window.history.replaceState(window.history.state, "", `${pathname}${withoutCode(search)}${hash}`);
}

/**
 * `/pulseira?c=<código>`: exchanges the code for the evaluator's session, keeps it, takes the code out of the
 * address and reloads, so the wristband mounts only with the session read at load.
 */
export function PulseiraPairing({ code }: { code: string }) {
  const [state, setState] = useState<"working" | "refused" | "error">("working");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!API_URL) return;
    let cancelled = false;
    void exchangeCode(API_URL, code, (url, init) => fetch(url, init)).then((out) => {
      if (cancelled) return;
      if (out.kind === "ok") {
        saveSession(out.session);
        forgetCode();
        window.location.reload();
        return;
      }
      // A dead code is dropped from the address, so a reload does not ask again.
      if (out.kind === "refused") forgetCode();
      setState(out.kind);
    });
    return () => {
      cancelled = true;
    };
  }, [code, attempt]);

  if (state === "refused") {
    return (
      <PhoneScreen title="Este link não vale mais." action={<Link to="/comecar" className={primary}>Fazer o cadastro</Link>}>
        O teste deste link terminou ou expirou. Faça o cadastro de novo e abra o link que aparece no final.
      </PhoneScreen>
    );
  }
  if (state === "error") {
    return (
      <PhoneScreen
        title="Não deu para conectar agora."
        action={<button type="button" onClick={() => { setState("working"); setAttempt((n) => n + 1); }} className={primary}>Tentar de novo</button>}
      >
        Confira a internet do celular e tente de novo.
      </PhoneScreen>
    );
  }
  return <PhoneScreen title="Conectando a pulseira…">Só um instante.</PhoneScreen>;
}
