import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router";
import { ApiError, API_URL, CAREGIVER_ID } from "../lib/api";
import { GoogleCard } from "../features/google/google-card";
import { FamilyTab } from "../features/settings/family-form";
import { MedsTab } from "../features/settings/meds-form";
import { WristbandPanel } from "../features/pulseira/access-panel";
import { HomeForm } from "../features/settings/home-form";
import { ProfileForm } from "../features/settings/profile-form";
import { useProfile } from "../features/settings/profile";
import { canLeave, LeaveConfirm } from "../features/onboarding/leave";

type Tab = "perfil" | "familia" | "remedios" | "casa" | "pulseira" | "apps";
const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: "perfil", label: "Perfil", hint: "Nome, e-mail e telefone" },
  { id: "familia", label: "Família", hint: "Quem recebe os avisos" },
  { id: "remedios", label: "Remédios", hint: "O que toma e para que serve" },
  { id: "casa", label: "Endereço", hint: "Casa de quem você cuida" },
  { id: "pulseira", label: "Pulseira", hint: "Status e simular no celular" },
  { id: "apps", label: "Apps", hint: "Google Agenda" },
];

/**
 * `/config/:userId`: the caregiver's settings. Tabs: Perfil (edit the profile), Família (the people, their channels and the
 * order of alerts), Remédios (the medicines and what each is for), Endereço (`casa`, the home
 * address), Pulseira (the wristband status and the phone that stands in for it) and Apps (the Google Agenda card). `?tab=<id>` opens a tab. On a phone the tabs are one row that scrolls
 * sideways; the chosen one is always scrolled into view.
 */
export default function Config() {
  const { userId } = useParams();
  const { search } = useLocation();
  // Keeps `?tab=` so a link to `/config?tab=familia` opens that tab.
  if (!userId) return <Navigate to={`/config/${CAREGIVER_ID}${search}`} replace />;
  return <ConfigFor userId={userId} />;
}

function ConfigFor({ userId }: { userId: string }) {
  const [params, setParams] = useSearchParams();
  // Coming back from the Google sign-in (`?google=...`) opens the Apps tab with the result.
  const [tab, setTab] = useState<Tab>(() => {
    if (params.has("google")) return "apps";
    const asked = TABS.find((t) => t.id === params.get("tab"));
    return asked ? asked.id : "perfil";
  });
  const profile = useProfile(userId);

  // On a phone the row of tabs scrolls sideways: keep the chosen tab whole on screen (also when `?tab=` opens one at the end).
  useEffect(() => {
    document.getElementById(`config-tab-${tab}`)?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [tab]);

  const choose = (t: Tab) => { setTab(t); const next = new URLSearchParams(params); next.set("tab", t); next.delete("google"); next.delete("code"); next.delete("elder"); setParams(next, { replace: true }); };

  return (
    <div className="flex flex-col gap-7 px-5 pt-7 pb-12 md:px-16 md:pt-[36px]">
      <header className="flex max-w-[820px] flex-col gap-[10px]">
        <h1 className="text-2xl leading-[38px] font-semibold tracking-[-0.025em] text-ink">Configurações</h1>
        <p className="text-base leading-[26px] text-ink-muted">
          {profile.data ? `Seu perfil, a família e os cadastros do ${profile.data.person.name}.` : "Seu perfil, a família e os cadastros."}
        </p>
      </header>

      {API_URL === undefined ? (
        <p className="max-w-[560px] rounded-[14px] border border-rule bg-white p-5 text-[14px] leading-6 text-ink-muted">
          Esta tela precisa do servidor. Defina <code>VITE_API_URL</code> (veja <code>web/.env.example</code>) e rode a API.
        </p>
      ) : profile.error instanceof ApiError && profile.error.status === 404 ? (
        <div className="flex max-w-[560px] flex-col gap-3 rounded-[14px] border border-rule bg-white p-5">
          <p className="text-[15px] leading-6 font-medium text-ink">Não encontrei o cuidador “{userId}”.</p>
          <Link to={`/config/${CAREGIVER_ID}`} className="text-[14px] leading-5 font-medium text-ink underline underline-offset-4">Abrir as minhas configurações</Link>
        </div>
      ) : (
        <div className="grid items-start gap-6 md:grid-cols-[210px_minmax(0,640px)]">
          <div role="tablist" aria-label="Seções das configurações" className="flex min-w-0 gap-1 overflow-x-auto md:flex-col">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`config-tab-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls="config-panel"
                onClick={() => choose(t.id)}
                className={`flex shrink-0 cursor-pointer flex-col rounded-[12px] px-4 py-3 text-left transition-colors ${tab === t.id ? "bg-ink text-white" : "text-ink hover:bg-[#F2F1F4]"}`}
              >
                <span className="text-[15px] leading-5 font-medium">{t.label}</span>
                <span className={`hidden text-xs leading-[18px] md:block ${tab === t.id ? "text-white/70" : "text-ink-muted"}`}>{t.hint}</span>
              </button>
            ))}
          </div>

          <div role="tabpanel" id="config-panel" aria-labelledby={`config-tab-${tab}`} className="flex min-w-0 flex-col gap-4 rounded-[16px] border border-[#E4E1E8] bg-white p-5 md:p-[28px]">
            {tab === "perfil" ? (
              <>
                <div className="flex flex-col gap-0.5">
                  <h2 className="text-xl leading-[34px] font-semibold tracking-[-0.02em] text-ink">Perfil</h2>
                  <p className="text-[14px] leading-5 text-ink-muted">Nome e telefone valem também para os avisos de queda e da família.</p>
                </div>
                {profile.data ? <ProfileForm key={profile.data.caregiver_id} profile={profile.data} /> : <p className="text-[13px] leading-5 text-ink-muted">{profile.isError ? "Sem conexão com o servidor." : "Carregando…"}</p>}
                {canLeave() && <StartOver />}
              </>
            ) : tab === "familia" ? (
              <>
                <div className="flex flex-col gap-0.5">
                  <h2 className="text-xl leading-[34px] font-semibold tracking-[-0.02em] text-ink">Família</h2>
                  <p className="text-[14px] leading-5 text-ink-muted">Quem recebe os avisos do {profile.data?.person.name ?? "Seu José"}, por onde, e em que ordem.</p>
                </div>
                <FamilyTab />
              </>
            ) : tab === "remedios" ? (
              <>
                <div className="flex flex-col gap-0.5">
                  <h2 className="text-xl leading-[34px] font-semibold tracking-[-0.02em] text-ink">Remédios</h2>
                  <p className="text-[14px] leading-5 text-ink-muted">Os remédios do {profile.data?.person.name ?? "Seu José"} e para que serve cada um.</p>
                </div>
                <MedsTab />
              </>
            ) : tab === "casa" ? (
              <>
                <div className="flex flex-col gap-0.5">
                  <h2 className="text-xl leading-[34px] font-semibold tracking-[-0.02em] text-ink">Endereço</h2>
                  <p className="text-[14px] leading-5 text-ink-muted">A casa de quem você cuida. É um só: vale para as farmácias perto e para o aviso de queda.</p>
                </div>
                <HomeForm />
              </>
            ) : tab === "pulseira" ? (
              <>
                <div className="flex flex-col gap-0.5">
                  <h2 className="text-xl leading-[34px] font-semibold tracking-[-0.02em] text-ink">Pulseira</h2>
                  <p className="text-[14px] leading-5 text-ink-muted">A pulseira do {profile.data?.person.name ?? "Seu José"} e como testar a Nolie com o celular no lugar dela.</p>
                </div>
                <WristbandPanel />
              </>
            ) : (
              <>
                <div className="flex flex-col gap-0.5">
                  <h2 className="text-xl leading-[34px] font-semibold tracking-[-0.02em] text-ink">Apps</h2>
                  <p className="text-[14px] leading-5 text-ink-muted">Contas e serviços que o Nolie pode usar para ajudar a família.</p>
                </div>
                <GoogleCard />
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Evaluator mode only: retire this test Seu José and start the signup again. */
function StartOver() {
  const [confirming, setConfirming] = useState(false);
  return (
    <section className="mt-2 flex flex-col gap-3 border-t border-rule pt-5">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-[16px] leading-[22px] font-semibold text-ink">Sair e recomeçar</h3>
        <p className="text-[14px] leading-5 text-ink-muted">Encerra este teste e volta ao cadastro.</p>
      </div>
      {confirming ? (
        <LeaveConfirm onCancel={() => setConfirming(false)} />
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="w-fit cursor-pointer rounded-full border border-rule px-5 py-[11px] text-[14px] leading-[18px] font-semibold text-ink transition-[transform,border-color] duration-200 ease-out-soft hover:border-ink-muted active:scale-[0.98]"
        >
          Sair e recomeçar
        </button>
      )}
    </section>
  );
}
