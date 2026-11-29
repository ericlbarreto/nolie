import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import { API_URL } from "../lib/api";
import { getBoot, saveSession } from "../lib/session";
import { exchangeCode } from "../features/onboarding/access";
import { entrarPlan } from "../features/onboarding/entry";
import { darkButton, OnboardingHeader, StateCard } from "../features/onboarding/ui";

/**
 * `/entrar/<código>`: the evaluator's own link reopens their Seu José in another browser. The code is exchanged
 * for the session, kept, and the Painel opens with a full load (every module rereads the session). The link's
 * code replaces whatever this browser held. Mode "0": the Painel, as always.
 */
export default function Entrar() {
  const { code } = useParams();
  const plan = entrarPlan(getBoot().required, code);
  if (plan.kind === "go") return <Navigate to={plan.to} replace />;
  return <Exchange code={plan.code} />;
}

function Exchange({ code }: { code: string }) {
  const [state, setState] = useState<"working" | "refused" | "error">("working");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!API_URL) return;
    let cancelled = false;
    void exchangeCode(API_URL, code, (url, init) => fetch(url, init)).then((out) => {
      if (cancelled) return;
      if (out.kind === "ok") {
        saveSession(out.session);
        window.location.replace("/painel");
        return;
      }
      setState(out.kind);
    });
    return () => {
      cancelled = true;
    };
  }, [code, attempt]);

  return (
    <div className="min-h-dvh bg-bg text-ink">
      <OnboardingHeader />
      <main className="mx-auto flex w-full flex-col px-5 pt-7 pb-10 md:w-[560px] md:px-0 md:pt-20">
        {state === "working" ? (
          <p role="status" className="text-[16px] leading-6 text-ink-muted">Abrindo o Seu José…</p>
        ) : state === "refused" ? (
          <StateCard
            tone="muted"
            eyebrow="Acesso encerrado"
            title="Este link não vale mais."
            action={<Link to="/comecar" className={darkButton}>Fazer o cadastro</Link>}
          >
            O teste deste link terminou ou expirou. Para testar de novo, faça um cadastro rápido. Leva 2 minutos.
          </StateCard>
        ) : (
          <StateCard
            tone="urgent"
            eyebrow="Sem conexão"
            title="Não deu para falar com a Nolie agora."
            action={
              <button type="button" onClick={() => { setState("working"); setAttempt((n) => n + 1); }} className={darkButton}>
                Tentar de novo
              </button>
            }
          >
            Confira a internet e tente de novo.
          </StateCard>
        )}
      </main>
    </div>
  );
}
