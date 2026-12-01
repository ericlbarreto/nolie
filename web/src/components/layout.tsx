import { NavLink, Outlet, useLocation } from "react-router";
import { motion } from "motion/react";
import { Avatar, Logo } from "./brand";
import { PageTransition, easeOutSoft } from "./motion";
import { ProfileLink } from "../features/settings/profile-link";
import { AgenteProvider } from "../features/agente/provider";
import { WristbandButton } from "../features/pulseira/access-panel";

const tabs = [
  { to: "/painel", label: "Painel" },
  { to: "/insights", label: "Insights" },
];

/** The Painel tab also covers what opens from it: a fall, a recado or a task, the chat pages. */
function isActive(pathname: string, to: string) {
  if (to === "/painel") return pathname.startsWith("/painel") || pathname.startsWith("/alerta") || pathname.startsWith("/agente");
  return pathname.startsWith(to);
}

/** Desktop top bar: logo, Painel/Insights tabs (active = dark pill), the wristband (status + simulate on a phone), Maria's profile. */
export function TopNav() {
  const { pathname } = useLocation();
  return (
    <header className="flex items-center gap-10 border-b border-rule px-16 py-[18px]">
      <NavLink to="/" aria-label="Início">
        <Logo />
      </NavLink>
      <nav className="flex grow gap-1.5" aria-label="Seções">
        {tabs.map((t) => {
          const active = isActive(pathname, t.to);
          return (
            <NavLink
              key={t.to}
              to={t.to}
              className={`relative rounded-full px-3.5 py-2 text-[15px] leading-5 font-medium transition-colors duration-200 ${
                active ? "text-white" : "text-ink-muted hover:text-ink"
              }`}
            >
              {active && (
                <motion.span
                  layoutId="nav-pill"
                  className="absolute inset-0 rounded-full bg-ink"
                  transition={{ duration: 0.35, ease: easeOutSoft }}
                />
              )}
              <span className="relative">{t.label}</span>
            </NavLink>
          );
        })}
      </nav>
      <div className="flex items-center gap-3">
        <WristbandButton />
        {/* The name opens the settings page (/config/:userId) when the API is on. */}
        <ProfileLink />
      </div>
    </header>
  );
}

/** Phone top bar: logo, the wristband button and the avatar. */
export function MobileTopBar() {
  return (
    <header className="flex items-center justify-between border-b border-rule px-5 pt-2 pb-4">
      <NavLink to="/" aria-label="Início">
        <Logo size={24} textSize={19} />
      </NavLink>
      <div className="flex items-center gap-2">
        <WristbandButton compact />
        <ProfileLink compact />
      </div>
    </header>
  );
}

/** Phone bottom tabs. */
export function MobileTabs() {
  const { pathname } = useLocation();
  return (
    <nav
      className="sticky bottom-0 z-20 flex justify-center gap-2 border-t border-rule bg-white px-5 pt-2.5 pb-7"
      aria-label="Seções"
    >
      {tabs.map((t) => {
        const active = isActive(pathname, t.to);
        return (
          <NavLink
            key={t.to}
            to={t.to}
            className={`relative flex h-11 flex-1 basis-0 items-center justify-center rounded-full text-[15px] leading-5 font-medium ${
              active ? "text-white" : "text-ink-muted"
            }`}
          >
            {active && (
              <motion.span
                layoutId="tab-pill"
                className="absolute inset-0 rounded-full bg-ink"
                transition={{ duration: 0.35, ease: easeOutSoft }}
              />
            )}
            <span className="relative">{t.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}

export function Footer({ className = "" }: { className?: string }) {
  return (
    <footer className={`border-t border-rule px-5 py-[18px] md:px-16 ${className}`}>
      <p className="text-[14px] leading-[18px] text-ink-muted">Dados sintéticos. Não substitui o 192.</p>
    </footer>
  );
}

/** Layout for the family screens (Painel, Insights, the detail pages). */
export function FamilyLayout() {
  const { pathname } = useLocation();
  return (
    // The Agente state sits above the pages, so the home, the lists and the detail pages share it.
    <AgenteProvider>
    <div className="flex min-h-dvh flex-col bg-white">
      <div className="hidden md:block">
        <TopNav />
      </div>
      <div className="md:hidden">
        <MobileTopBar />
      </div>
      <main className="flex-1">
        <PageTransition key={pathname}>
          <Outlet />
        </PageTransition>
      </main>
      <Footer />
      <div className="md:hidden">
        <MobileTabs />
      </div>
    </div>
    </AgenteProvider>
  );
}
