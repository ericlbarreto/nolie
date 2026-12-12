import { createContext, useContext } from "react";

/** The card and section title of the recado and task detail pages (`agente/pages.tsx`), so the fall detail reads at the same scale. */
export const card = "flex min-w-0 flex-col gap-3 rounded-lg border border-rule bg-white p-5 md:p-7";
export const h2 = "text-[18px] leading-6 font-semibold tracking-[-0.01em] text-ink";

/**
 * Inside the fall scene (`fall-scene.tsx`) each card is one stage: the stage draws the frame and the title, so the card
 * drops its own border and its title becomes a quiet caption. Outside it (nothing provided) the cards look as before.
 */
export const StageContext = createContext(false);
const stageCard = "flex min-w-0 flex-col gap-3";
const stageH2 = "text-[13px] leading-5 font-medium text-ink-muted";

export function useCard(): { card: string; h2: string } {
  return useContext(StageContext) ? { card: stageCard, h2: stageH2 } : { card, h2 };
}
