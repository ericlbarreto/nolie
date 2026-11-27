import { animate } from "motion/react";
import { easeOutSoft } from "../../components/motion";

/** Room for the floating nav, so a section title is not hidden under it. */
const NAV_OFFSET = 88;

let current: ReturnType<typeof animate> | null = null;

/** Glides the page to `#id` quickly (about 0.7 s, longer for far jumps), or jumps when the user prefers less motion. */
export function scrollToSection(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  const target = Math.max(0, el.getBoundingClientRect().top + window.scrollY - NAV_OFFSET);
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  current?.stop();
  if (reduce) {
    window.scrollTo(0, target);
    return;
  }
  const distance = Math.abs(target - window.scrollY);
  const duration = Math.min(1.1, 0.5 + distance / 6000);
  current = animate(window.scrollY, target, {
    duration,
    ease: easeOutSoft,
    onUpdate: (v) => window.scrollTo(0, v),
  });
  // A wheel or touch from the user takes over right away.
  const stop = () => {
    current?.stop();
    window.removeEventListener("wheel", stop);
    window.removeEventListener("touchstart", stop);
  };
  window.addEventListener("wheel", stop, { passive: true, once: true });
  window.addEventListener("touchstart", stop, { passive: true, once: true });
}

/** onClick for an `<a href="#id">`: glide instead of jumping. */
export function onAnchorClick(e: React.MouseEvent<HTMLAnchorElement>) {
  const href = e.currentTarget.getAttribute("href");
  if (!href?.startsWith("#")) return;
  e.preventDefault();
  scrollToSection(href.slice(1));
  history.replaceState(null, "", href);
}
