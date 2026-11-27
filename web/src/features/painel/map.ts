import type { DayTimeline, IncidentView, Overview } from "@nolie/shared";
import type { ApiInsights } from "../agente/live";
import { hhmm } from "../alerta/data";
import type { ActiveAlert, AgentSummary, AllClearSummary, DayEvent, EscalationStep, Greeting, WeeklyInsights } from "./data";
import type { TimelineItem } from "./home-layout";
import type { WeekNumber } from "./week-numbers";


const FINAL: ReadonlyArray<IncidentView["status"]> = ["resolved", "cancelled", "dismissed"];
export const isFinal = (status: IncidentView["status"]) => FINAL.includes(status);

/**
 * Applies an `incident_updated` push to the cached overview: the card shows the incident while it is open and
 * clears when it ends. An update about another incident than the one shown never clears the card.
 */
export function applyIncidentUpdate(overview: Overview, incident: IncidentView): Overview {
  if (!isFinal(incident.status)) return { ...overview, active_incident: incident };
  if (overview.active_incident && overview.active_incident.id !== incident.id) return overview;
  return { ...overview, active_incident: null };
}

/* ---------------------------------------------- voice shapes (the parts the Painel reads) */

/** `GET /messages`: the fields the Painel uses (the full shape lives in features/agente/live.ts). */
export interface ApiMessage { id: string; at: string; quote: string; category: string; urgent?: boolean; status?: string }
/** `GET /tasks`: the fields the Painel uses. */
export interface ApiTask {
  id: string;
  category: string;
  title: string;
  owner: { kind: "none" } | { kind: "person"; caregiver_id: string; name: string } | { kind: "group" };
  done: unknown | null;
}

/* --------------------------------------------------------------- Painel mappers */

/** São Paulo is UTC−03:00 all year (no daylight saving since 2019). */
const spParts = (d: Date) => {
  const sp = new Date(d.getTime() - 3 * 3_600_000);
  return { hour: sp.getUTCHours(), weekday: sp.getUTCDay(), day: sp.getUTCDate(), month: sp.getUTCMonth() };
};
const WEEKDAYS = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

export function greetingFrom(o: Overview, caregiverName: string, now: Date): Greeting {
  const p = spParts(now);
  const salutation = p.hour >= 5 && p.hour < 12 ? "Bom dia" : p.hour >= 12 && p.hour < 18 ? "Boa tarde" : "Boa noite";
  const date = `${WEEKDAYS[p.weekday]}, ${p.day} de ${MONTHS[p.month]}`;
  const person = o.person.age !== undefined ? `${o.person.display_name}, ${o.person.age} anos` : o.person.display_name;
  const online = o.device ? `pulseira ${o.device.online ? "online" : "offline"}` : null;
  const battery = o.device && typeof o.device.battery === "number" ? o.device.battery : null;
  return {
    title: caregiverName ? `${salutation}, ${caregiverName}` : salutation,
    meta: [date, person, online, battery !== null ? `bateria ${battery}%` : null].filter(Boolean).join(" · "),
    metaShort: [date, online, battery !== null ? `${battery}%` : null].filter(Boolean).join(" · "),
  };
}

const VERDICT_TEXT: Record<NonNullable<IncidentView["triage"]>["verdict"], string> = {
  no_response: "Seu José não respondeu à pulseira.",
  needs_help: "Seu José pediu ajuda.",
  ok: "Seu José disse que está bem.",
  unclear: "Verificando com o Seu José.",
};
const STEP_STATUS_TEXT: Record<NonNullable<IncidentView["escalation"]>["steps"][number]["status"], string> = {
  pending: "Aguardando",
  sending: "Em andamento",
  sent: "Enviado",
  delivered: "Entregue",
  read: "Lido",
  answered: "Atendeu",
  failed: "Não deu certo",
  skipped: "Pulado",
};

/**
 * What the wristband itself said, which outranks the advisory audio triage: "Preciso de ajuda" confirms with
 * `via: "triage"`, a countdown that ran out confirms with no `via`. `undefined` while nothing was confirmed.
 */
function deviceVerdict(inc: IncidentView): "needs_help" | "no_response" | undefined {
  if (inc.type === "sos") return "needs_help";
  const confirmed = inc.timeline.find((t) => t.kind === "confirmed" && t.actor === "device");
  if (!confirmed) return undefined;
  return confirmed.data?.via === "triage" ? "needs_help" : "no_response";
}

function stepTitle(channel: string, name: string, state: EscalationStep["state"]): string {
  if (channel === "whatsapp_message") return `WhatsApp para ${name}`;
  if (channel === "whatsapp_call") return state === "current" ? `Ligando no WhatsApp para ${name}` : `Ligação no WhatsApp para ${name}`;
  return state === "current" ? `Ligando para ${name}` : state === "next" ? `Ligar para ${name}` : `Ligação para ${name}`;
}

/** Where it happened, as the family reads it. `link` is a map link, only when the phone gave coordinates. */
export interface Place { text: string; link?: string }

function ageText(seconds: number): string {
  if (seconds < 60) return "agora há pouco";
  if (seconds < 3600) return `há ${Math.round(seconds / 60)} min`;
  return `há ${Math.round(seconds / 3600)} h`;
}

export const NO_PLACE: Place = { text: "Local não informado" };

/**
 * Same rules as the server's `describeLocation` (decision Q4: the system never names a room): the phone's last
 * location with its age and a map link, or the registered address. Only the fallback wording differs: the
 * dashboard shows "Local não informado", while the server's WhatsApp and call texts say "local desconhecido".
 */
export function placeFrom(location: IncidentView["location"], now: Date): Place {
  if (!location) return NO_PLACE;
  if (location.source === "phone" && location.lat !== undefined && location.lng !== undefined) {
    const age = Math.max(0, Math.round((now.getTime() - new Date(location.captured_at).getTime()) / 1000));
    return { text: `última localização do celular, ${ageText(age)}`, link: `https://maps.google.com/?q=${location.lat},${location.lng}` };
  }
  const address = location.address?.trim();
  return address ? { text: `no endereço cadastrado: ${address}` } : NO_PLACE;
}

export function alertFrom(inc: IncidentView, names: Record<string, string>, now: Date): ActiveAlert {
  const title = inc.type === "sos" ? "Pedido de ajuda (SOS)" : "Possível queda";
  const place = placeFrom(inc.location, now);
  const steps: EscalationStep[] = [];
  const raw = inc.escalation?.steps ?? [];
  const currentIdx = raw.findIndex((s) => s.status === "sending" || s.status === "pending");
  raw.forEach((s, i) => {
    const state: EscalationStep["state"] = currentIdx === -1 || i < currentIdx ? "done" : i === currentIdx ? "current" : "next";
    const when = state === "current" ? "Agora" : state === "next" ? "Depois" : s.sent_at ? hhmm(s.sent_at) : "Antes";
    steps.push({
      id: `s${s.order}`,
      title: `${when} · ${stepTitle(s.channel, names[s.caregiver_id] ?? "a família", state)}`,
      detail: s.detail ?? STEP_STATUS_TEXT[s.status],
      state,
    });
  });
  const samu = inc.escalation?.samu_guidance_at;
  if (samu && new Date(samu).getTime() > now.getTime()) {
    steps.push({ id: "samu", title: "Depois · Orientar SAMU 192", detail: "Se ninguém confirmar", state: "next" });
  }
  return {
    id: inc.id,
    clock: hhmm(inc.opened_at),
    title,
    description: VERDICT_TEXT[deviceVerdict(inc) ?? inc.triage?.verdict ?? "unclear"],
    place,
    steps,
  };
}

export function dayEventsFrom(timeline: DayTimeline, messages: ApiMessage[] | undefined): DayEvent[] {
  const rows: Array<{ at: string; event: DayEvent }> = [];
  for (const it of timeline.items) {
    rows.push({
      at: it.at,
      event: {
        id: `inc-${it.incident_id}-${it.at}`,
        time: hhmm(it.at),
        text: it.address ? `${it.title} · ${it.address}` : it.title,
        tone: isFinal(it.status) ? "muted" : "urgent",
      },
    });
  }
  for (const m of messages ?? []) {
    rows.push({ at: m.at, event: { id: `msg-${m.id}`, time: hhmm(m.at), text: `Recado: "${m.quote}"`, tone: "default" } });
  }
  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).map((r) => r.event);
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** Tasks nobody took yet (or only asked in the group). */
const needSomeone = (tasks: ApiTask[]) => tasks.filter((t) => !t.done && t.owner.kind !== "person").length;

export function agentSummaryFrom(messages: ApiMessage[], tasks: ApiTask[]): AgentSummary {
  const need = needSomeone(tasks);
  const parts = [
    messages.length === 0 ? "Nenhum recado hoje." : `${count(messages.length, "recado", "recados")} hoje.`,
    need === 0 ? "" : `${count(need, "coisa precisa", "coisas precisam")} de alguém.`,
  ].filter(Boolean);
  const last = [...messages].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  return {
    title: "Agente da família",
    summary: parts.join(" "),
    lastMessage: last ? { time: hhmm(last.at), text: `"${last.quote}"` } : null,
    tasks: tasks
      .filter((t) => !t.done)
      .slice(0, 3)
      .map((t) => ({ id: t.id, label: t.title, owner: t.owner.kind === "person" ? t.owner.name : t.owner.kind === "group" ? "No grupo" : null })),
  };
}

/**
 * `messages`/`tasks` are `undefined` when the voice side is off. `incidentsToday` is the number of incidents in
 * today's timeline: the card never calls the day quiet when one was closed earlier. Counts only, no verdict.
 */
export function allClearFrom(messages: ApiMessage[] | undefined, tasks: ApiTask[] | undefined, now: Date, incidentsToday: number | null | "error" = 0): AllClearSummary {
  // `"error"`: the timeline failed to load. Report that, claim nothing about the day.
  if (incidentsToday === "error") {
    return { status: "Nenhum alerta agora.", title: "Sem alerta agora", summary: "Não deu para carregar o resumo do dia.", meta: `Atualizado às ${hhmm(now.toISOString())}`, phone: "" };
  }
  // `null`: the timeline has not loaded, so the card cannot say anything about the day yet.
  if (incidentsToday === null) {
    return { status: "Nenhum alerta agora.", title: "Sem alerta agora", summary: "Carregando o resumo do dia…", meta: `Atualizado às ${hhmm(now.toISOString())}`, phone: "" };
  }
  const closed = incidentsToday > 0 ? `${count(incidentsToday, "alerta", "alertas")} hoje, já ${incidentsToday === 1 ? "encerrado" : "encerrados"}.` : "";
  let summary: string;
  if (!messages || !tasks) summary = closed || "Nenhum alerta hoje.";
  else {
    const need = needSomeone(tasks);
    if (messages.length === 0 && need === 0 && !closed) summary = "Nenhum alerta e nenhum recado hoje.";
    else
      summary = [
        closed,
        messages.length === 0 ? "Nenhum recado hoje." : `Mandou ${count(messages.length, "recado", "recados")} hoje.`,
        need === 0 ? "" : `${count(need, "coisa precisa", "coisas precisam")} de alguém.`,
      ].filter(Boolean).join(" ");
  }
  return {
    status: incidentsToday > 0 ? "Nenhum alerta agora." : "Sem alertas hoje",
    title: "Sem alerta agora",
    summary,
    meta: `Atualizado às ${hhmm(now.toISOString())}`,
    phone: "",
  };
}

/** Counts and quotes only. `null` when the week has nothing to show. */
export function weeklyInsightsFrom(insights: ApiInsights, tasks: ApiTask[]): WeeklyInsights | null {
  const top = insights.highlights[0];
  if (!top) return null;
  const rows: WeeklyInsights["rows"] = [];
  const med = tasks.find((t) => t.category === "Remédio" && !t.done);
  if (med) {
    rows.push({
      id: `task-${med.id}`,
      label: med.title,
      status: med.owner.kind === "person" ? { tone: "ink", label: med.owner.name } : { tone: "pending", label: "Sem responsável" },
    });
  }
  const second = insights.highlights[1];
  if (second) rows.push({ id: "highlight-1", label: second.label, status: { tone: "muted", label: `${second.count}×` } });
  return { title: "Insights da semana", highlight: { value: top.count, suffix: "×", text: `${top.label} esta semana.` }, rows };
}

/** What the detail screen says when "Falso alarme" or "Marcar como resolvido" fails (`status` 0 = no connection). */
export function actionError(status: number): string {
  if (status === 409) return "Esse alerta já foi encerrado.";
  if (status === 0) return "Sem conexão com o servidor. Nada foi salvo.";
  return "Não deu para salvar. Tente de novo.";
}

/** Copy for the timeline area when the day could not be loaded; `null` when there is nothing to say. */
export function timelineErrorCopy(isError: boolean): string | null {
  return isError ? "Não deu para carregar o dia." : null;
}

/* ------------------------------------------------------------------ Home v2 */

const clip = (text: string, max = 34) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** The day's badges: incidents (alerts) and recados, each with where it leads. */
export function timelineItemsFrom(timeline: DayTimeline | undefined, messages: ApiMessage[] | undefined): TimelineItem[] {
  const items: TimelineItem[] = [];
  for (const it of timeline?.items ?? []) {
    items.push({
      id: `inc-${it.incident_id}-${it.at}`,
      at: it.at,
      kind: "alerta",
      time: hhmm(it.at),
      text: clip(it.title, 40),
      open: !isFinal(it.status),
      href: `/alerta/${it.incident_id}`,
    });
  }
  for (const m of messages ?? []) {
    items.push({ id: `msg-${m.id}`, at: m.at, kind: "recado", time: hhmm(m.at), text: clip(`"${m.quote}"`), href: `/agente/recados/${m.id}` });
  }
  return items;
}

const byCount = (rec: Record<string, number>) => Object.entries(rec).sort((a, b) => b[1] - a[1]);
const painText = (part: string) => (part === "local não dito" ? "dor" : `dor (${part})`);

/** "Esta semana": each count with what is behind it (which symptoms, which alerts, which recados), no verdicts. */
export function weekNumbersFrom(o: Overview, insights: ApiInsights | undefined, week: ApiMessage[] | undefined): WeekNumber[] {
  const byType = insights?.counts.by_type ?? {};
  const symptoms = [
    ...byCount(insights?.counts.symptoms ?? {}).map(([k, n]) => ({ id: `s-${k}`, text: k, count: n })),
    ...byCount(insights?.counts.pain_by_body_part ?? {}).map(([k, n]) => ({ id: `p-${k}`, text: painText(k), count: n })),
  ].sort((a, b) => b.count - a.count);
  const w = o.last_7_days;
  const alerts = [
    w.total > w.falls ? { id: "total", text: `${w.total} alertas no total` } : null,
    w.false_alarms ? { id: "falso", text: `${w.false_alarms} ${w.false_alarms === 1 ? "foi falso alarme" : "foram falso alarme"}` } : null,
    w.sos ? { id: "sos", text: `${w.sos} ${w.sos === 1 ? "pedido de ajuda" : "pedidos de ajuda"}` } : null,
  ].filter((d): d is NonNullable<typeof d> => d !== null);
  const highlights = (insights?.highlights ?? []).map((h, i) => ({ id: `h-${i}`, text: h.kind === "pain" ? painText(h.label) : h.label, count: h.count }));
  const waiting = (week ?? []).filter((m) => m.status === "waiting").sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return [
    { id: "sintomas", value: (byType.symptom ?? 0) + (byType.pain ?? 0), label: "sintomas relatados", tone: "ink", cta: "Ver mais", to: "/agente", details: symptoms },
    { id: "quedas", value: w.falls, label: w.falls === 1 ? "alerta de queda" : "alertas de queda", tone: w.falls ? "urgent" : "ink", cta: "Ver mais", to: "/agente", details: alerts },
    { id: "insights", value: highlights.length, label: "insights do agente", tone: "ink", cta: "Ver mais", to: "/agente", details: highlights },
    {
      id: "conferir",
      value: waiting.length,
      label: "ações esperando alguém confirmar",
      tone: waiting.length ? "pending" : "ink",
      cta: "Confirmar",
      to: "/agente/recados",
      details: waiting.map((m) => ({ id: m.id, text: clip(`"${m.quote}"`, 30), to: `/agente/recados/${m.id}` })),
    },
  ];
}
