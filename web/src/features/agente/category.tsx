import type { Category } from "./data";

/**
 * One colour per kind of recado, the same family as the landing's use cases: remédio amber, saúde lilac,
 * consulta blue. Colour plus the word, never colour alone.
 */
export const CATEGORY_STYLE: Record<Category, { dot: string; chip: string; bar: string }> = {
  Remédio: { dot: "bg-pending", chip: "bg-pending-soft text-pending", bar: "bg-pending" },
  Saúde: { dot: "bg-primary-strong", chip: "bg-primary-soft text-primary-strong", bar: "bg-primary-strong" },
  Consulta: { dot: "bg-[#1A5FB4]", chip: "bg-[#E8F0FD] text-[#1A5FB4]", bar: "bg-[#1A5FB4]" },
};

const fallback = CATEGORY_STYLE.Saúde;
export const categoryStyle = (c: string) => CATEGORY_STYLE[c as Category] ?? fallback;

/** The category as a small coloured pill with a dot. */
export function CategoryChip({ category, className = "" }: { category: string; className?: string }) {
  const s = categoryStyle(category);
  return (
    <span className={`inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 py-[3px] text-[13px] leading-4 font-medium ${s.chip} ${className}`}>
      <span className={`size-1.5 rounded-full ${s.dot}`} aria-hidden />
      {category}
    </span>
  );
}
