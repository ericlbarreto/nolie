import { AGENT_WHATSAPP, agentWhatsAppLink } from "../../lib/api";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { LogoMark, WhatsAppIcon } from "../../components/brand";
import { easeOutSoft } from "../../components/motion";
import { canSend } from "./chat-live";
import { ChartBlockView } from "./chart-block";
import { ConfirmBlockView } from "./confirm-block";
import { suggestions, type ChatMessage, type Conversation, type DayGroup } from "./data";
import { personById, useAgente } from "./state";
import { useFocusTrap } from "./use-focus-trap";
import { ArrowRightIcon, BackIcon, CloseIcon, DrawnCheck, PlusIcon, TrashIcon } from "./ui";

const dayOrder: DayGroup[] = ["Hoje", "Ontem", "Esta semana"];

export function ConversationModal({
  open,
  onClose,
  onSend,
}: {
  open: boolean;
  onClose: () => void;
  onSend: (conversationId: string | null, text: string) => void | Promise<boolean>;
}) {
  const reduce = useReducedMotion();

  // Lock page scroll while open.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center md:p-6">
          <motion.div
            aria-hidden
            className="absolute inset-0 bg-[#1D172973]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3, ease: easeOutSoft }}
            onClick={onClose}
          />
          <motion.div
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 28 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 16 }}
            transition={{ duration: 0.4, ease: easeOutSoft }}
            className="relative h-full w-full md:h-[760px] md:max-h-full md:w-[1080px] md:max-w-full"
          >
            <Panel onClose={onClose} onSend={onSend} />
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function Panel({
  onClose,
  onSend,
}: {
  onClose: () => void;
  onSend: (conversationId: string | null, text: string) => void | Promise<boolean>;
}) {
  const { state, dispatch } = useAgente();
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [confirming, setConfirming] = useState<Conversation | null>(null);
  const [pane, setPane] = useState<"list" | "chat">("chat");
  const deleteReturn = useRef<HTMLElement | null>(null);

  useFocusTrap(panelRef, true, inputRef);

  const current = state.conversations.find((c) => c.id === state.openConversation) ?? null;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (confirming) closeConfirm();
      else onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  function askDelete(c: Conversation, from: HTMLElement) {
    deleteReturn.current = from;
    setConfirming(c);
  }
  function closeConfirm() {
    setConfirming(null);
    requestAnimationFrame(() => deleteReturn.current?.focus());
  }
  function confirmDelete() {
    if (!confirming) return;
    dispatch({ type: "deleteChat", id: confirming.id });
    setConfirming(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="chat-title"
      className="relative flex h-full w-full overflow-clip bg-bg md:rounded-lg"
    >
      <div inert={confirming ? true : undefined} className="flex min-w-0 grow">
        <History
          hiddenOnPhone={pane === "chat"}
          onPick={(id) => {
            dispatch({ type: "openChat", id });
            setPane("chat");
          }}
          onNew={() => {
            dispatch({ type: "newChat", id: `c-${Date.now()}` });
            setPane("chat");
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
          onDelete={askDelete}
          onClose={onClose}
        />
        <Chat
          conversation={current}
          hiddenOnPhone={pane === "list"}
          inputRef={inputRef}
          onBack={() => setPane("list")}
          onClose={onClose}
          onSend={(text) => onSend(current?.id ?? null, text)}
        />
      </div>

      <AnimatePresence>
        {confirming && <ConfirmDelete conversation={confirming} onCancel={closeConfirm} onConfirm={confirmDelete} />}
      </AnimatePresence>
    </div>
  );
}

/* ------------------------------------------------------------------ History */

function History({
  hiddenOnPhone,
  onPick,
  onNew,
  onDelete,
  onClose,
}: {
  hiddenOnPhone: boolean;
  onPick: (id: string) => void;
  onNew: () => void;
  onDelete: (c: Conversation, from: HTMLElement) => void;
  onClose: () => void;
}) {
  const { state } = useAgente();
  return (
    <nav
      aria-label="Conversas salvas"
      className={`w-full shrink-0 flex-col overflow-y-auto bg-paper md:flex md:w-[320px] ${hiddenOnPhone ? "max-md:hidden" : "flex"}`}
    >
      <div className="flex flex-col gap-[14px] px-[20px] pt-6 pb-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-xl leading-[34px] font-black text-ink">Conversas</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex size-[40px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-bg md:hidden"
          >
            <CloseIcon />
          </button>
        </div>
        <button
          type="button"
          onClick={onNew}
          className="flex h-[44px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-md bg-primary-strong text-base leading-[22px] font-bold text-white transition-colors duration-200 hover:bg-ink"
        >
          <PlusIcon />
          Nova conversa
        </button>
      </div>
      <div className="flex flex-col gap-[2px] px-3 pb-4">
        {state.conversations.length === 0 && (
          <p className="px-2 pt-2 text-xs leading-[18px] text-ink-muted">Nenhuma conversa salva.</p>
        )}
        {dayOrder.map((day, gi) => {
          const items = state.conversations.filter((c) => c.day === day);
          if (items.length === 0) return null;
          return (
            <div key={day} className="flex flex-col gap-[2px]">
              <p className={`px-2 pb-1 text-xs leading-[18px] font-medium text-ink-muted ${gi === 0 ? "pt-2" : "pt-3"}`}>
                {day}
              </p>
              <AnimatePresence initial={false}>
                {items.map((c) => {
                  const active = c.id === state.openConversation;
                  return (
                    <motion.div
                      key={c.id}
                      layout
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.3, ease: easeOutSoft }}
                      className={`group relative flex items-center gap-[10px] rounded-md transition-colors duration-200 ${
                        active ? "bg-bg" : "hover:bg-bg/60"
                      }`}
                    >
                      <button
                        type="button"
                        aria-current={active ? "true" : undefined}
                        onClick={() => onPick(c.id)}
                        className="flex min-w-0 grow basis-0 cursor-pointer flex-col gap-[2px] p-3 pr-12 text-left"
                      >
                        <span className={`truncate text-base leading-[22px] text-ink ${active ? "font-bold" : "font-semibold"}`}>
                          {c.title}
                        </span>
                        <span className="text-xs leading-4 text-ink-muted">{c.meta}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Excluir conversa "${c.title}"`}
                        onClick={(e) => onDelete(c, e.currentTarget)}
                        className={`absolute right-3 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md bg-paper transition-opacity duration-200 hover:bg-primary-soft md:group-focus-within:opacity-100 md:group-hover:opacity-100 ${
                          active ? "opacity-100" : "opacity-100 md:opacity-0"
                        }`}
                      >
                        <TrashIcon />
                      </button>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          );
        })}
      </div>
    </nav>
  );
}

/* --------------------------------------------------------------------- Chat */

function Chat({
  conversation,
  hiddenOnPhone,
  inputRef,
  onBack,
  onClose,
  onSend,
}: {
  conversation: Conversation | null;
  hiddenOnPhone: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onBack: () => void;
  onClose: () => void;
  onSend: (text: string) => void | Promise<boolean>;
}) {
  const { state } = useAgente();
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const typing = conversation ? state.typing.includes(conversation.id) : false;
  const count = conversation?.messages.length ?? 0;

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: count ? "smooth" : "auto" });
  }, [count, typing, conversation?.id]);

  // Suggestions and the agent's "ask" buttons obey the same rule: one question at a time.
  const ask = (text: string) => { if (!typing) void onSend(text); };

  function submit(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!canSend(text, typing)) return;
    const result = onSend(text);
    setDraft("");
    // Not saved (live mode): put the text back unless the person already started something else.
    if (result) void result.then((ok) => { if (!ok) setDraft((d) => d || text); });
  }

  return (
    <section
      className={`min-w-0 grow basis-0 flex-col md:flex ${hiddenOnPhone ? "max-md:hidden" : "flex"}`}
      aria-label="Conversa atual"
    >
      <header className="flex items-center justify-between gap-4 border-b border-primary-soft px-4 py-4 md:px-6 md:py-[20px]">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Ver conversas"
            className="flex size-[40px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-paper md:hidden"
          >
            <BackIcon />
          </button>
          <span className="flex size-[36px] shrink-0 items-center justify-center rounded-md bg-ink">
            <LogoMark size={22} color="#FFFFFF" />
          </span>
          <div className="flex min-w-0 flex-col gap-px">
            <h2 id="chat-title" className="truncate text-lg leading-[28px] font-semibold text-ink">
              {conversation?.title ?? "Conversar com o agente"}
            </h2>
            <p className="text-xs leading-4 text-ink-muted">Agente da família · o mesmo do WhatsApp</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {AGENT_WHATSAPP && (
            <a
              href={agentWhatsAppLink()}
              target="_blank"
              rel="noreferrer"
              title="Continuar no WhatsApp"
              className="hidden items-center gap-1.5 rounded-full bg-paper px-3 py-2 text-[13px] leading-4 font-medium text-ink transition-colors hover:bg-primary-soft sm:flex"
            >
              <span className="text-[#1F8F4E]">
                <WhatsAppIcon size={16} />
              </span>
              Prefere o WhatsApp?
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex size-[40px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-paper transition-colors duration-200 hover:bg-primary-soft"
          >
            <CloseIcon />
          </button>
        </div>
      </header>

      <div ref={scrollRef} className="flex grow basis-0 flex-col gap-4 overflow-y-auto p-4 md:p-6" aria-live="polite">
        {count === 0 && !typing && (
          <p className="m-auto max-w-[360px] text-center text-sm leading-[22px] text-ink-muted">
            Pergunte sobre os recados, as tarefas da família ou o que a pulseira mediu. Não é diagnóstico: leve as dúvidas ao médico.
          </p>
        )}
        <AnimatePresence initial={false}>
          {conversation?.messages.map((m) => (
            <Bubble key={`${conversation.id}-${m.id}`} message={m} onAsk={ask} />
          ))}
          {typing && <TypingBubble key="typing" />}
        </AnimatePresence>
      </div>

      <div className="flex flex-col gap-3 border-t border-primary-soft px-4 pt-4 pb-6 md:px-6">
        <div className="flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => ask(s)}
              className="flex h-[34px] cursor-pointer items-center rounded-full bg-paper px-3 text-sm leading-[18px] font-semibold text-ink transition-colors duration-200 hover:bg-primary-soft"
            >
              {s}
            </button>
          ))}
        </div>
        <form
          onSubmit={submit}
          className="flex h-[56px] shrink-0 items-center gap-[10px] rounded-md border-2 border-rule pr-2 pl-[18px] transition-colors duration-200 focus-within:border-primary-strong"
        >
          <label htmlFor="agente-input" className="sr-only">
            Mensagem para o agente
          </label>
          <input
            id="agente-input"
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Pergunte sobre o Seu José"
            autoComplete="off"
            className="min-w-0 grow basis-0 bg-transparent text-base leading-[22px] text-ink outline-none placeholder:text-ink-muted"
          />
          <button
            type="submit"
            aria-label="Enviar"
            disabled={!canSend(draft, typing)}
            className="flex size-[40px] shrink-0 cursor-pointer items-center justify-center rounded-md bg-primary-strong transition-opacity duration-200 disabled:cursor-default disabled:opacity-60"
          >
            <ArrowRightIcon />
          </button>
        </form>
      </div>
    </section>
  );
}

function Bubble({ message, onAsk }: { message: ChatMessage; onAsk: (text: string) => void }) {
  const { state, dispatch } = useAgente();
  const reduce = useReducedMotion();
  const fromUser = message.from === "user";
  const motionProps = {
    layout: "position" as const,
    initial: reduce ? { opacity: 0 } : { opacity: 0, x: fromUser ? 16 : -16, y: 6 },
    animate: { opacity: 1, x: 0, y: 0 },
    exit: { opacity: 0 },
    transition: { duration: 0.35, ease: easeOutSoft },
  };

  if (message.from === "user") {
    return (
      <motion.div {...motionProps} className="flex justify-end">
        <p className="max-w-[min(420px,85%)] rounded-t-[16px] rounded-br-[4px] rounded-bl-[16px] bg-primary-strong px-4 py-3 text-base leading-[140%] text-white">
          {message.text}
        </p>
      </motion.div>
    );
  }

  return (
    <motion.div
      {...motionProps}
      className="flex max-w-[min(560px,92%)] flex-col gap-[10px] self-start rounded-t-[16px] rounded-br-[16px] rounded-bl-[4px] bg-paper px-[18px] py-4"
    >
      {message.paragraphs.map((p, i) => (
        <p key={i} className="text-base leading-normal whitespace-pre-wrap text-ink">
          {p}
        </p>
      ))}
      {message.blocks?.map((b, i) => (b.type === "chart" ? <ChartBlockView key={i} block={b} /> : null))}
      {message.blocks?.map((b, i) => (b.type === "confirm" ? <ConfirmBlockView key={i} block={b} /> : null))}
      {message.actions && (
        <div className="flex flex-wrap gap-2 pt-1">
          {message.actions.map((a) => {
            if (a.kind === "take") {
              const task = state.tasks.find((t) => t.id === a.taskId);
              const owner = task && !task.done && task.owner.kind === "person" ? personById(task.owner.person).name : null;
              if (task?.done || owner) {
                return (
                  <span
                    key={a.label}
                    className="inline-flex h-[36px] items-center gap-1.5 px-1 text-sm leading-[18px] font-bold text-resolved"
                  >
                    <DrawnCheck />
                    {task?.done ? "Remédio já comprado" : `${owner} cuida disso`}
                  </span>
                );
              }
            }
            return (
              <button
                key={a.label}
                type="button"
                onClick={() => (a.kind === "take" ? dispatch({ type: "take", taskId: a.taskId }) : onAsk(a.text))}
                className="flex h-[36px] cursor-pointer items-center rounded-md bg-bg px-[14px] text-sm leading-[18px] font-bold text-ink transition-colors duration-200 hover:bg-primary-soft"
              >
                {a.label}
              </button>
            );
          })}
        </div>
      )}
    </motion.div>
  );
}

function TypingBubble() {
  const reduce = useReducedMotion();
  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25, ease: easeOutSoft }}
      className="flex items-center gap-1.5 self-start rounded-t-[16px] rounded-br-[16px] rounded-bl-[4px] bg-paper px-[18px] py-[18px]"
      role="status"
      aria-label="O agente está escrevendo"
    >
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="size-2 rounded-full bg-ink-muted"
          animate={reduce ? { opacity: 0.6 } : { opacity: [0.3, 1, 0.3], y: [0, -3, 0] }}
          transition={reduce ? undefined : { duration: 0.9, repeat: Infinity, ease: "easeInOut", delay: i * 0.15 }}
        />
      ))}
    </motion.div>
  );
}

/* ------------------------------------------------------------ Confirm delete */

function ConfirmDelete({
  conversation,
  onCancel,
  onConfirm,
}: {
  conversation: Conversation;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const reduce = useReducedMotion();
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const raf = requestAnimationFrame(() => cancelRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div className="absolute inset-0 z-10 flex items-end justify-center p-4 md:items-center">
      <motion.div
        aria-hidden
        className="absolute inset-0 bg-[#2B174759]"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.25 }}
        onClick={onCancel}
      />
      <motion.div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-title"
        aria-describedby="delete-desc"
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.98 }}
        transition={{ duration: 0.3, ease: easeOutSoft }}
        className="relative flex w-[440px] max-w-full flex-col gap-4 rounded-lg bg-bg p-6 md:p-[28px]"
      >
        <h2 id="delete-title" className="text-xl leading-tight font-black text-ink">
          Excluir "{conversation.title}"
        </h2>
        <p id="delete-desc" className="text-base leading-normal text-ink">
          A conversa some do histórico de toda a família. Os recados e as tarefas do Seu José continuam salvos.
        </p>
        <div className="flex flex-wrap justify-end gap-[10px] pt-1">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="flex h-touch cursor-pointer items-center justify-center rounded-md border-2 border-rule px-[20px] text-base leading-[22px] font-bold text-ink transition-colors duration-200 hover:bg-paper max-sm:grow"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="flex h-touch cursor-pointer items-center justify-center rounded-md bg-urgent px-[20px] text-base leading-[22px] font-bold text-white transition-colors duration-200 hover:bg-[#A82116] max-sm:grow"
          >
            Excluir conversa
          </button>
        </div>
      </motion.div>
    </div>
  );
}
