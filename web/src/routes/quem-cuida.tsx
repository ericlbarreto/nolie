import { useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Stagger, StaggerItem } from "../components/motion";
import { apiPostCoded, CAREGIVER_ID, PERSON_ID } from "../lib/api";
import { taskPath } from "../features/agente/home-cards";
import { useLiveMembers, type ApiTask } from "../features/agente/live";
import { failureMessage } from "../features/agente/notice";
import { useAgenteUi } from "../features/agente/provider";
import { caregiverNames } from "../features/alerta/data";
import { ConversarButton } from "../features/diario/conversar";
import { diaryLive, useTasks } from "../features/diario/live";
import { spTime } from "../features/diario/model";
import { DiaryChip } from "../features/diario/ui";

interface Member { id: string; name: string; role: string }
const DEMO_MEMBERS: Member[] = [
  { id: CAREGIVER_ID, name: caregiverNames[CAREGIVER_ID]!, role: "filha" },
  { id: "cg_pedro", name: caregiverNames.cg_pedro!, role: "filho" },
  { id: "cg_ana", name: caregiverNames.cg_ana!, role: "neta" },
];
const WEEK_MS = 7 * 86_400_000;
const SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const when = (iso: string) => `${SHORT[new Date(Date.parse(iso) - 3 * 3_600_000).getUTCDay()]} ${new Date(Date.parse(iso) - 3 * 3_600_000).getUTCDate()}, ${spTime(iso)}`;
const category = (t: ApiTask) => (t.category === "Remédio" || t.category === "Consulta" ? t.category : "Saúde");

function Avatar({ name, dark = true, size = 32 }: { name: string; dark?: boolean; size?: number }) {
  return (
    <span style={{ width: size, height: size }} className={`flex shrink-0 items-center justify-center rounded-full text-[14px] font-semibold ${dark ? "bg-ink text-white" : "bg-primary text-ink"}`}>
      {name.slice(0, 1)}
    </span>
  );
}

function TaskCard({ t, members, onAssign, busy }: { t: ApiTask; members: Member[]; onAssign?: (taskId: string, caregiverId: string) => void; busy: boolean }) {
  const nobody = t.owner.kind !== "person";
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-rule bg-white p-3.5">
      <DiaryChip category={category(t)} />
      <Link to={taskPath(t.id)} className="text-[15px] leading-5 font-semibold text-ink hover:underline">
        {t.title}
      </Link>
      <span className="text-[13px] leading-[18px] text-ink-muted">
        {t.owner.kind === "person" ? `Assumiu ${when(t.owner.since)}` : t.owner.kind === "group" ? "Perguntado à família, sem resposta" : `Recado de ${when(t.requested_at)} · ninguém assumiu`}
      </span>
      {nobody && onAssign && (
        <span className="mt-1 flex flex-wrap items-center gap-1.5">
          <span className="text-[12px] leading-4 text-ink-muted">Dar para</span>
          {members.map((m) => (
            <button
              key={m.id}
              type="button"
              disabled={busy}
              title={m.name}
              aria-label={`Dar para ${m.name}`}
              onClick={() => onAssign(t.id, m.id)}
              className="flex size-6 cursor-pointer items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-ink transition hover:scale-110 hover:bg-ink hover:text-white disabled:opacity-50"
            >
              {m.name.slice(0, 1)}
            </button>
          ))}
        </span>
      )}
    </div>
  );
}

export default function QuemCuida() {
  const [now] = useState(() => new Date());
  const { tasks, error } = useTasks(now);
  const live = useLiveMembers();
  const qc = useQueryClient();
  const { notify } = useAgenteUi();
  const [busy, setBusy] = useState(false);
  const members: Member[] = diaryLive ? (live.members ?? []).map((m) => ({ id: m.caregiverId, name: m.name, role: m.role })) : DEMO_MEMBERS;

  const open = (tasks ?? []).filter((t) => !t.done);
  const nobody = open.filter((t) => t.owner.kind !== "person");
  const doneWeek = (tasks ?? []).filter((t) => t.done && now.getTime() - Date.parse(t.done.at) < WEEK_MS).sort((a, b) => Date.parse(b.done!.at) - Date.parse(a.done!.at));
  const ofMember = (id: string) => open.filter((t) => t.owner.kind === "person" && t.owner.caregiver_id === id);

  const assign = async (taskId: string, caregiverId: string) => {
    if (!diaryLive || busy) return;
    setBusy(true);
    try {
      await apiPostCoded(`/api/persons/${PERSON_ID}/tasks/${taskId}/${caregiverId === CAREGIVER_ID ? "claim" : "assign"}`, { caregiver_id: caregiverId });
    } catch (e) {
      notify(failureMessage(e));
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ["voice"] });
    }
  };

  const stats = [
    { n: open.length, label: open.length === 1 ? "tarefa aberta" : "tarefas abertas", accent: false, edit: false },
    { n: nobody.length, label: "sem responsável", accent: nobody.length > 0, edit: false },
    { n: doneWeek.length, label: "feitas nos últimos 7 dias", accent: false, edit: false },
    { n: members.length, label: members.length === 1 ? "pessoa da família" : "pessoas da família", accent: false, edit: true },
  ];

  return (
    <Stagger gap={0.07} className="flex flex-col gap-7 px-5 pt-6 pb-14 md:px-16 md:pt-8">
      <StaggerItem className="flex flex-col gap-3">
        <Link to="/painel" className="w-fit text-sm leading-5 font-semibold text-primary-strong hover:underline">
          ← Painel
        </Link>
        <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between md:gap-10">
          <div className="flex flex-col gap-1.5">
            <h1 className="text-xl leading-[115%] font-semibold tracking-[-0.02em] text-ink md:text-2xl md:leading-[38px] md:tracking-[-0.025em]">Quem cuida do quê</h1>
            <p className="text-base leading-[26px] text-ink-muted">Tarefas que saíram dos recados, por pessoa da família.</p>
          </div>
          <ConversarButton />
        </div>
      </StaggerItem>

      {error && <p className="text-sm text-pending">Não deu para carregar as tarefas agora.</p>}

      <StaggerItem>
        <div className="grid grid-cols-2 gap-y-5 rounded-2xl bg-ink px-6 py-5 md:flex md:px-7">
          {stats.map((s, i) => (
            <div key={s.label} className={`flex flex-1 flex-col gap-0.5 ${i > 0 ? "md:border-l md:border-white/20 md:pl-7" : ""} ${i % 2 ? "pl-5 md:pl-7" : ""}`}>
              <span className={`text-[40px] leading-[44px] font-semibold tracking-[-0.02em] ${s.accent ? "text-[#FFD08A]" : "text-white"}`}>{tasks ? s.n : "–"}</span>
              <span className="text-sm leading-5 text-[#C9C4D3]">{s.label}</span>
              {s.edit && (
                <Link to="/config?tab=familia" className="mt-1 w-fit text-sm leading-5 font-semibold text-white underline underline-offset-4 hover:text-primary">
                  Editar família
                </Link>
              )}
            </div>
          ))}
        </div>
      </StaggerItem>

      <StaggerItem className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <section aria-label="Sem dono" className="flex min-h-[260px] flex-col gap-2.5 rounded-2xl bg-[#FFF8F0] p-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-full border-[1.5px] border-dashed border-pending text-sm font-bold text-pending">?</span>
            <span className="flex flex-1 flex-col">
              <span className="text-base leading-[22px] font-semibold text-pending">Sem dono</span>
              <span className="text-[13px] leading-[18px] text-ink-muted">ninguém assumiu</span>
            </span>
            <span className="text-[20px] font-semibold text-pending">{nobody.length}</span>
          </div>
          {nobody.map((t) => (
            <TaskCard key={t.id} t={t} members={members} onAssign={diaryLive ? (id, c) => void assign(id, c) : undefined} busy={busy} />
          ))}
          {tasks && nobody.length === 0 && <p className="px-1 text-sm leading-5 text-ink-muted">Tudo tem alguém cuidando.</p>}
        </section>
        {members.map((m) => {
          const mine = ofMember(m.id);
          return (
            <section key={m.id} aria-label={m.name} className="flex min-h-[260px] flex-col gap-2.5 rounded-2xl bg-paper p-3.5">
              <div className="flex items-center gap-2.5">
                <Avatar name={m.name} />
                <span className="flex flex-1 flex-col">
                  <span className="text-base leading-[22px] font-semibold text-ink">{m.name}</span>
                  {m.role && <span className="text-[13px] leading-[18px] text-ink-muted">{m.role}</span>}
                </span>
                <span className="text-[20px] font-semibold text-ink">{mine.length}</span>
              </div>
              {mine.map((t) => (
                <TaskCard key={t.id} t={t} members={members} busy={busy} />
              ))}
              {mine.length === 0 && <p className="rounded-xl border border-dashed border-[#D9D4E1] bg-white p-4 text-sm leading-5 text-ink-muted">Nada com {m.name} agora.</p>}
            </section>
          );
        })}
      </StaggerItem>

      <StaggerItem>
        <section className="flex flex-col gap-2.5 rounded-2xl border border-rule bg-white p-6">
          <div className="flex justify-between">
            <h2 className="text-[17px] leading-6 font-semibold text-ink">Feito nos últimos 7 dias</h2>
            <span className="text-sm leading-5 text-ink-muted">{doneWeek.length} {doneWeek.length === 1 ? "tarefa" : "tarefas"}</span>
          </div>
          {doneWeek.length === 0 && <p className="text-sm text-ink-muted">Nenhuma tarefa marcada como feita nesta semana.</p>}
          {doneWeek.map((t) => (
            <Link key={t.id} to={taskPath(t.id)} className="flex flex-col items-start gap-1 border-t border-[#F0EDF4] py-3 hover:bg-[#FCFBFD] md:flex-row md:items-center md:gap-3.5">
              <span className="shrink-0 md:w-24">
                <DiaryChip category={category(t)} />
              </span>
              <span className="min-w-0 text-[15px] leading-5 font-medium [overflow-wrap:anywhere] text-ink md:flex-1">{t.title}</span>
              <span className="text-sm leading-5 font-medium text-ink-muted">{t.done!.name}</span>
              <span className="text-[13px] md:w-[110px] md:text-right leading-[18px] text-[#8E879B]">{when(t.done!.at)}</span>
            </Link>
          ))}
        </section>
      </StaggerItem>
    </Stagger>
  );
}
