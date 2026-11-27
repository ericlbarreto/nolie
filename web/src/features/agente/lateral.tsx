import { AnimatePresence, motion } from "motion/react";
import { easeOutSoft } from "../../components/motion";
import { people } from "./data";
import { viewer } from "./people";
import { liveEnabled, useLiveMembers, type LiveMember } from "./live";
import { useAgente, workload, workloadLine } from "./state";
import { Initial } from "./ui";

export function WhoDoesWhat() {
  const live = useLiveMembers();
  if (liveEnabled && live.members) return <LiveWhoDoesWhat members={live.members} unassigned={live.unassigned} inGroup={live.inGroup} />;
  if (liveEnabled && !live.error)
    return (
      <section aria-labelledby="quem-title" className="flex flex-col rounded-[14px] bg-[#F6F5F8] p-6">
        <h2 id="quem-title" className="pb-3 text-[20px] leading-[26px] font-semibold tracking-[-0.015em] text-ink">Quem cuida do quê</h2>
        <p className="border-t border-[#E4E1E8] pt-3 text-xs leading-[18px] text-ink-muted">Carregando…</p>
      </section>
    );
  return <DemoWhoDoesWhat />;
}

/** The caregivers as the server has them, with the tasks each one took. */
function LiveWhoDoesWhat({ members, unassigned, inGroup }: { members: LiveMember[]; unassigned: number; inGroup: number }) {
  const waiting = [unassigned ? `${unassigned} sem responsável` : "", inGroup ? `${inGroup} ${inGroup === 1 ? "perguntada" : "perguntadas"} no grupo` : ""].filter(Boolean).join(" · ");
  return (
    <section aria-labelledby="quem-title" className="flex flex-col rounded-[14px] bg-[#F6F5F8] p-6">
      <h2 id="quem-title" className="pb-3 text-[20px] leading-[26px] font-semibold tracking-[-0.015em] text-ink">
        Quem cuida do quê
      </h2>
      {members.length === 0 ? (
        <p className="border-t border-[#E4E1E8] pt-3 text-xs leading-[18px] text-ink-muted">Nenhum cuidador cadastrado.</p>
      ) : (
        <ul>
          {members.map((m, i) => {
            const count = m.openTasks.length;
            const line = count ? m.openTasks.join(", ") : "Nada em aberto";
            return (
              <li
                key={m.caregiverId}
                className={`flex items-center gap-3 border-t border-[#E4E1E8] ${i === members.length - 1 ? "pt-3" : "py-3"}`}
              >
                <Initial letter={m.name.charAt(0).toUpperCase()} tone={m.isViewer ? "primary" : "neutral"} />
                <div className="flex min-w-0 grow basis-0 flex-col">
                  <p className="text-sm leading-5 font-medium text-ink">
                    {m.name}{m.role ? ` · ${m.role}` : ""}
                  </p>
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.p
                      key={line}
                      initial={{ opacity: 0, y: 3 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -3 }}
                      transition={{ duration: 0.25, ease: easeOutSoft }}
                      className="text-xs leading-[18px] text-ink-muted"
                    >
                      {line}
                    </motion.p>
                  </AnimatePresence>
                </div>
                <span className={`text-sm leading-5 font-semibold ${count ? "text-ink" : "text-ink-muted"}`} aria-label={`${count} em aberto`}>
                  {count}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {waiting && <p className="pt-3 text-xs leading-[18px] text-ink-muted">{waiting}</p>}
    </section>
  );
}

function DemoWhoDoesWhat() {
  const { state } = useAgente();
  return (
    <section aria-labelledby="quem-title" className="flex flex-col rounded-[14px] bg-[#F6F5F8] p-6">
      <h2 id="quem-title" className="pb-3 text-[20px] leading-[26px] font-semibold tracking-[-0.015em] text-ink">
        Quem cuida do quê
      </h2>
      <ul>
        {people.map((p, i) => {
          const count = workload(state.tasks, p.id).open.length;
          const line = workloadLine(state.tasks, p.id);
          return (
            <li
              key={p.id}
              className={`flex items-center gap-3 border-t border-[#E4E1E8] ${i === people.length - 1 ? "pt-3" : "py-3"}`}
            >
              <Initial letter={p.initial} tone={p.id === viewer() ? "primary" : "neutral"} />
              <div className="flex min-w-0 grow basis-0 flex-col">
                <p className="text-sm leading-5 font-medium text-ink">
                  {p.name} · {p.role}
                </p>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.p
                    key={line}
                    initial={{ opacity: 0, y: 3 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -3 }}
                    transition={{ duration: 0.25, ease: easeOutSoft }}
                    className="text-xs leading-[18px] text-ink-muted"
                  >
                    {line}
                  </motion.p>
                </AnimatePresence>
              </div>
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={count}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.25, ease: easeOutSoft }}
                  className={`text-sm leading-5 font-semibold ${count ? "text-ink" : "text-ink-muted"}`}
                  aria-label={`${count} em aberto`}
                >
                  {count}
                </motion.span>
              </AnimatePresence>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function ConversationsCard({ onOpen }: { onOpen: (id?: string) => void }) {
  const { state } = useAgente();
  const list = state.conversations.slice(0, 3);
  return (
    <section aria-labelledby="conversas-title" className="flex flex-col rounded-[14px] border border-rule p-6">
      <div className="flex items-baseline justify-between gap-4 pb-3">
        <h2 id="conversas-title" className="text-[20px] leading-[26px] font-semibold tracking-[-0.015em] text-ink">
          Conversas com o agente
        </h2>
        <button
          type="button"
          onClick={() => onOpen()}
          className="shrink-0 cursor-pointer rounded-sm text-[14px] leading-5 font-medium text-ink underline-offset-4 hover:underline"
        >
          Ver todas
        </button>
      </div>
      {list.length === 0 ? (
        <p className="border-t border-rule pt-3 text-xs leading-[18px] text-ink-muted">Nenhuma conversa ainda.</p>
      ) : (
        <ul>
          <AnimatePresence initial={false}>
            {list.map((c, i) => (
              <motion.li
                key={c.id}
                layout
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.25, ease: easeOutSoft }}
                className="border-t border-rule"
              >
                <button
                  type="button"
                  onClick={() => onOpen(c.id)}
                  className={`group flex w-full cursor-pointer flex-col gap-[2px] text-left ${i === list.length - 1 ? "pt-3" : "py-3"}`}
                >
                  <span className="text-sm leading-5 font-medium text-ink group-hover:underline group-hover:underline-offset-4">
                    {c.title}
                  </span>
                  <span className="text-xs leading-[18px] text-ink-muted">{c.sideMeta}</span>
                </button>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
    </section>
  );
}
