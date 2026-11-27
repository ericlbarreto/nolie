import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { MONTHS, monthGrid } from "./home-layout";

const WEEK = ["D", "S", "T", "Q", "Q", "S", "S"];

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden>
      <path d={dir === "left" ? "M12 5l-5 5 5 5" : "M8 5l5 5-5 5"} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * The "Calendário" button and its month popover. Days after `today` can't be picked; `marked` days (something
 * happened) get a dot.
 */
export function CalendarPopover({ selected, today, marked, onSelect }: { selected: string; today: string; marked: ReadonlySet<string>; onSelect: (date: string) => void }) {
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => ({ y: Number(selected.slice(0, 4)), m: Number(selected.slice(5, 7)) - 1 }));
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setView({ y: Number(selected.slice(0, 4)), m: Number(selected.slice(5, 7)) - 1 });
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, selected]);

  const shift = (n: number) => setView(({ y, m }) => ({ y: y + Math.floor((m + n) / 12), m: (((m + n) % 12) + 12) % 12 }));
  const atCurrentMonth = `${view.y}-${String(view.m + 1).padStart(2, "0")}` >= today.slice(0, 7);

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((o) => !o)}
        className={`flex cursor-pointer items-center gap-2 rounded-full border px-3.5 py-2 text-sm leading-5 font-medium text-ink transition-colors duration-200 ${open ? "border-ink bg-paper" : "border-rule hover:bg-paper"}`}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
          <rect x="2" y="3.5" width="12" height="10.5" rx="2" stroke="currentColor" strokeWidth="1.4" />
          <path d="M2 7h12M5.5 2v3M10.5 2v3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
        Calendário
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label="Escolher um dia"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: reduce ? 0 : -4 }}
            transition={{ duration: 0.2, ease: easeOutSoft }}
            className="absolute top-full right-0 z-30 mt-2 flex w-[320px] origin-top-right flex-col gap-3.5 rounded-lg border border-rule bg-paper p-5 shadow-[0_18px_40px_rgba(29,23,41,0.14)]"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm leading-5 font-semibold text-ink">
                {MONTHS[view.m]} {view.y}
              </span>
              <div className="flex gap-1 text-ink-muted">
                <button type="button" aria-label="Mês anterior" onClick={() => shift(-1)} className="cursor-pointer rounded-full p-1 hover:bg-white hover:text-ink">
                  <Chevron dir="left" />
                </button>
                <button
                  type="button"
                  aria-label="Próximo mês"
                  disabled={atCurrentMonth}
                  onClick={() => shift(1)}
                  className="cursor-pointer rounded-full p-1 hover:bg-white hover:text-ink disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
                >
                  <Chevron dir="right" />
                </button>
              </div>
            </div>
            <div className="flex justify-between">
              {WEEK.map((d, i) => (
                <span key={i} className="w-9 text-center text-[13px] leading-4 text-[#8E879B]">
                  {d}
                </span>
              ))}
            </div>
            <div className="flex flex-col gap-1">
              {monthGrid(view.y, view.m).map((week, wi) => (
                <div key={wi} className="flex justify-between">
                  {week.map((date, di) => {
                    if (!date) return <span key={di} className="size-9" />;
                    const future = date > today;
                    const isSel = date === selected;
                    const isToday = date === today;
                    return (
                      <button
                        key={date}
                        type="button"
                        disabled={future}
                        aria-pressed={isSel}
                        aria-label={date}
                        onClick={() => {
                          onSelect(date);
                          setOpen(false);
                        }}
                        className={`flex size-9 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-full text-[13px] leading-4 transition-colors duration-150 disabled:cursor-default ${
                          isSel ? "bg-ink font-semibold text-white" : future ? "text-[#B5AFC0]" : "text-ink hover:bg-white"
                        } ${isToday && !isSel ? "font-semibold ring-1 ring-ink" : ""}`}
                      >
                        {Number(date.slice(8))}
                        <span className={`size-1 rounded-full ${marked.has(date) ? (isSel ? "bg-[#FF8A7F]" : "bg-ink") : "bg-transparent"}`} />
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
