/**
 * Landing photos are WebP files in `web/public/images/landing/`, each exported at two widths
 * (`<name>-<width>.webp`). `responsive` turns a base path into `src` (the largest) and `srcSet`.
 */
export function responsive(base: string, widths: readonly number[]): { src: string; srcSet: string } {
  return {
    src: `${base}-${widths[widths.length - 1]}.webp`,
    srcSet: widths.map((w) => `${base}-${w}.webp ${w}w`).join(", "),
  };
}

/** Widths of the hero photo. `web/index.html` preloads the same files: keep the two in step. */
export const HERO_WIDTHS = [600, 900] as const;
/** `sizes` of the hero photo: full width under `lg`, about half the page above. Same value in the preload. */
export const HERO_SIZES = "(min-width: 1024px) 50vw, 100vw";
/** Widths of the use-case and wristband photos. */
export const CARD_WIDTHS = [480, 800] as const;
