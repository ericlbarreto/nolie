import { useAgenteUi } from "../agente/provider";

/**
 * Floating "Perguntar ao agente" (opens the chat right here): a dot at rest that opens leftwards into a pill on hover or keyboard focus
 * (always open on touch screens, which have no hover). Reduced motion swaps without animating (index.css).
 */
export function AgentFab() {
  const { openChat } = useAgenteUi();
  return (
    <button
      type="button"
      onClick={() => openChat()}
      aria-haspopup="dialog"
      aria-label="Perguntar ao agente sobre o dia do Seu José"
      className="group fixed right-5 cursor-pointer bottom-28 z-40 flex items-center rounded-full bg-ink p-2 shadow-[0_10px_26px_rgba(29,23,41,0.28)] transition-[box-shadow,transform] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:shadow-[0_0_0_2px_rgba(183,156,240,0.55),0_16px_36px_rgba(74,44,130,0.35)] focus-visible:-translate-y-0.5 focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_rgba(183,156,240,0.8),0_16px_36px_rgba(74,44,130,0.35)] md:right-10 md:bottom-10"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary">
        <svg width="20" height="20" viewBox="0 0 16 16" fill="none" aria-hidden className="agent-star transition-transform duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:rotate-90 group-focus-visible:rotate-90">
          <path d="M8 1.5c.4 3.2 1.3 4.1 4.5 4.5-3.2.4-4.1 1.3-4.5 4.5-.4-3.2-1.3-4.1-4.5-4.5 3.2-.4 4.1-1.3 4.5-4.5z" fill="#1D1729" />
          <path d="M13 10.5c.2 1.3.6 1.7 1.9 1.9-1.3.2-1.7.6-1.9 1.9-.2-1.3-.6-1.7-1.9-1.9 1.3-.2 1.7-.6 1.9-1.9z" fill="#fff" />
        </svg>
      </span>
      {/* grid-cols 0fr → 1fr animates the width to the text's own size. */}
      <span className="grid grid-cols-[1fr] transition-[grid-template-columns] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] [@media(hover:hover)]:grid-cols-[0fr] [@media(hover:hover)]:group-hover:grid-cols-[1fr] [@media(hover:hover)]:group-focus-visible:grid-cols-[1fr]">
        <span className="overflow-hidden">
          <span className="flex flex-col gap-px pr-3 pl-3 whitespace-nowrap transition-[opacity,transform] delay-[60ms] duration-200 [@media(hover:hover)]:translate-x-2 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:translate-x-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-visible:translate-x-0 [@media(hover:hover)]:group-focus-visible:opacity-100">
            <span className="text-[15px] leading-[18px] font-semibold text-white">Perguntar ao agente</span>
            <span className="text-[13px] leading-4 text-[#B5AFC0]">Sobre o dia do Seu José</span>
          </span>
        </span>
      </span>
    </button>
  );
}
