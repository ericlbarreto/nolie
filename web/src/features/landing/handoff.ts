import { useState } from "react";

/**
 * True when this render replaces index.html's static hero (#seo-static): that hero is already on screen in the
 * same place, so the landing skips its intro animation instead of fading the same text out and in again.
 * Read once per mount, before React's first commit removes the static block; later visits to "/" animate.
 */
export function useStaticHandoff(): boolean {
  const [handoff] = useState(() => typeof document !== "undefined" && document.getElementById("seo-static") !== null);
  return handoff;
}
