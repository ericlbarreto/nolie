import type { FastifyInstance, FastifyRequest } from "fastify";
import { phoneFieldSchema } from "@nolie/shared";
import { z } from "zod";
import { samePhone } from "../agent/channels/whatsapp/phone.js";
import { withPersonLock } from "../db/person-lock.js";
import type { DemoPhoneRules } from "../onboarding/phones.js";
import { bearerAuthorizer } from "../routes/authorize.js";
import { autoAlias, norm } from "./text.js";
import { weekdayHour } from "./datetime.js";
import { confirmationOf, medicationPatch } from "./check.js";
import { changed, confirmEvent, rejectEvent, retryAction, type Deps } from "./engine.js";
import { newId, type ActionRow, type EventRow, type MedRow, type PeopleDirectory, type TodoRow } from "./store.js";
import { weeklySummary } from "./summary.js";
import { relatedMessages, RELATED_DAYS } from "./related.js";
import { SPECIALTIES } from "./extract/rules.js";

/**
 * Routes the web app reads, in the shape the screens need (docs/20-ui-to-api-map.md): the messages ("recados"),
 * the tasks ("Precisa de alguém"), the weekly insights and who looks after what. They sit next to the incident
 * routes under `/api/persons/:personId`. The data comes from what the person said (the phrase stays literal)
 * and from what the agent did; nothing here interprets health.
 */

/** Screen categories. */
export type Category = "Remédio" | "Consulta" | "Saúde";

export const CATEGORY: Record<string, Category> = {
  medication_out: "Remédio", medication_missed: "Remédio",
  appointment: "Consulta", appointment_to_schedule: "Consulta", exam_to_schedule: "Consulta", question_for_doctor: "Consulta",
  pain: "Saúde", symptom: "Saúde", cough: "Saúde", urgent: "Saúde",
};

const STEP_DONE: Record<string, string> = {
  price_quote: "buscou preços e farmácias perto",
  todo: "criou uma tarefa",
  reminder: "agendou um lembrete",
  calendar: "marcou na agenda do Nolie",
  google_calendar: "criou o evento no Google Agenda",
  whatsapp: "avisou a família",
  message_doctor: "pediu horário ao médico",
  checker_request: "pediu a conferência de um cuidador",
};

/** What the price search found, with where it came from, so the screen can show proof instead of a bare number. */
export interface PriceInfo {
  /** `web` = found now by a web search (every offer has a link that was checked); `demo_recorded` = a recorded EXAMPLE, not real prices. */
  source: "web" | "demo_recorded";
  found_at: string;
  offers: Array<{ store: string; price_brl: number; url: string }>;
  pharmacies: Array<{ name: string; distance: string; address: string; opening_hours?: string; phone?: string; route_url?: string }>;
  pharmacies_source: string | null;
}

type PriceResult = { offers?: PriceInfo["offers"]; source?: PriceInfo["source"]; found_at?: string; pharmacies?: Array<{ name: string; address: string; distance_m: number; opening_hours?: string; phone?: string; route_url?: string }>; pharmacies_source?: string };

/** The price search of an event, if it ran and finished. */
export function priceInfoOf(actions: ActionRow[]): PriceInfo | null {
  const done = actions.find((a) => a.kind === "price_quote" && a.status === "done");
  const r = done?.result as PriceResult | null | undefined;
  if (!r) return null;
  return {
    source: r.source === "web" ? "web" : "demo_recorded",
    found_at: r.found_at ?? done!.created_at,
    offers: (r.offers ?? []).map((o) => ({ store: o.store, price_brl: o.price_brl, url: o.url })),
    pharmacies: (r.pharmacies ?? []).slice(0, 3).map((p) => ({ name: p.name, distance: distance(p.distance_m), address: p.address, ...(p.opening_hours ? { opening_hours: p.opening_hours } : {}), ...(p.phone ? { phone: p.phone } : {}), ...(p.route_url ? { route_url: p.route_url } : {}) })),
    pharmacies_source: r.pharmacies_source ?? null,
  };
}

export interface Importance { level: 0 | 1 | 2 | 3; label: string }
const IMPORTANCE: Record<Importance["level"], string> = { 3: "emergência", 2: "precisa de um cuidador", 1: "em andamento", 0: "normal" };
const importance = (level: Importance["level"]): Importance => ({ level, label: IMPORTANCE[level] });

export type MessageStatus = "recorded" | "waiting" | "working" | "done" | "failed" | "rejected";

/** One message ("recado"): what he said, what the agent did with it, and how it stands. */
export interface MessageItem {
  id: string;
  at: string;
  quote: string;
  category: Category;
  type: string;
  urgent: boolean;
  status: MessageStatus;
  /** Short sentence in Portuguese for the screen. */
  action: string;
  task_id: string | null;
  steps: Array<{ kind: string; status: string }>;
  /**
   * How much it needs a person, decided here so no screen has to read the Portuguese text:
   * 3 emergency, 2 waits for a caregiver or failed, 1 the agent is working on it, 0 ordinary.
   */
  importance: Importance;
  /** A caregiver must check it before anything runs. */
  needs_caregiver: boolean;
  /** Proof of what the agent did, when it did it: the price search, the Google event, the Nolie agenda entry. */
  prices: PriceInfo | null;
  google_event: { link: string } | null;
  agenda: { label: string; ics: string } | null;
}

function describeEvent(ev: EventRow, actions: ActionRow[], taskId: string | null, link: (path: string) => string = (path) => path): MessageItem {
  const steps = actions.map((a) => ({ kind: a.kind, status: a.status }));
  let status: MessageStatus = "recorded";
  let action = "Registrado.";
  if (ev.status === "rejected") { status = "rejected"; action = "Corrigido: nada foi feito."; }
  else if (ev.urgent) { action = "Emergência registrada. Nenhuma ação automática."; }
  else if (actions.some((a) => a.status === "needs_confirmation") || ev.status === "pending" && actions.length > 0 && ev.held) {
    status = "waiting"; action = "Aguardando a conferência de um cuidador.";
  } else if (actions.some((a) => a.status === "pending" || a.status === "running")) { status = "working"; action = "Em andamento."; }
  else if (actions.some((a) => a.status === "failed")) { status = "failed"; action = "Alguma ação falhou. Dá para tentar de novo."; }
  else if (actions.length) {
    status = "done";
    const done = actions.filter((a) => a.status === "done").map((a) => STEP_DONE[a.kind]).filter((x): x is string => !!x);
    action = done.length ? `Agente ${done.join(", ")}.` : "Registrado.";
  }
  const doneResult = <T,>(kind: string) => actions.find((a) => a.kind === kind && a.status === "done")?.result as T | null | undefined;
  const g = doneResult<{ link?: string }>("google_calendar");
  const cal = doneResult<{ label?: string; ics?: string }>("calendar");
  return {
    id: ev.id, at: ev.occurred_at, quote: ev.raw_quote, category: CATEGORY[ev.type] ?? "Saúde", type: ev.type, urgent: ev.urgent, status, action, task_id: taskId, steps,
    importance: importance(ev.urgent ? 3 : status === "waiting" || status === "failed" ? 2 : status === "working" ? 1 : 0), needs_caregiver: status === "waiting",
    prices: priceInfoOf(actions), google_event: g?.link ? { link: g.link } : null, agenda: cal?.ics ? { label: cal.label ?? "", ics: link(cal.ics) } : null,
  };
}

const distance = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`);

export interface TaskItem {
  id: string;
  category: Category;
  requested_at: string;
  title: string;
  quote: string | null;
  place: { name: string; distance: string; detail: string; maps_query: string; route_url?: string } | null;
  /** Every pharmacy the search found near the home, nearest first, with coordinates when the source had them (for the map). */
  pharmacies: Array<{ name: string; address: string; distance: string; distance_m: number; opening_hours?: string; phone?: string; route_url?: string; lat?: number; lon?: number }>;
  /** The home the distances were measured from, when the source geocoded it. */
  home: { lat: number; lon: number } | null;
  /** The offers the search found for this medicine (medication tasks), with their source and time. */
  prices: PriceInfo | null;
  owner: { kind: "none" } | { kind: "person"; caregiver_id: string; name: string; since: string; via: string | null } | { kind: "group"; since: string | null };
  done: { by: string; name: string; at: string } | null;
  /** The message this task came from (its detail has what the agent did). */
  event_id: string | null;
  /** 3 nobody has it, 2 asked in the group, 1 someone is on it, 0 done. */
  importance: Importance;
}

/** E.164 phone, the rule of the profile and the family settings (shared with the web). */
export const PhoneField = phoneFieldSchema;

/** What every person route shares: the bearer check, and a Zod error becomes 400 `invalid_request`. */
export function guardPersonRoutes(app: FastifyInstance, authorized: (req: FastifyRequest) => boolean): void {
  app.addHook("onRequest", async (req, reply) => { if (req.method !== "OPTIONS" && !authorized(req)) return reply.code(401).send({ error: "unauthorized" }); });
  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof z.ZodError) return reply.code(400).send({ error: "invalid_request", issues: err.issues });
    const code = err.statusCode ?? 500;
    if (code === 500) console.error("voice person route:", err.message);
    reply.code(code).send({ error: code === 500 ? "internal_error" : err.message });
  });
}

export interface PersonRoutesOptions {
  deps: Deps;
  directory: PeopleDirectory;
  demoToken?: string;
  /** Evaluator mode: the owner's phone is locked and no member takes another signup's owner phone. */
  phoneRules?: DemoPhoneRules;
}

export function registerPersonRoutes(host: FastifyInstance, o: PersonRoutesOptions): void {
  const { deps, directory } = o;
  const { store, cfg } = deps;
  const authorized = bearerAuthorizer(o.demoToken);

  host.register(async (app) => {
    guardPersonRoutes(app, authorized);

    const known = async (personId: string) => !!(await store.getElder(personId));
    /** An `.ics` path as the screen gets it: signed for this elder in evaluator mode (a plain download sends no code). */
    const signed = (path: string, personId: string) => deps.signLink?.(path, personId) ?? path;
    const nameOf = async (personId: string) => new Map((await directory.caregivers(personId)).map((c) => [c.id, c.name]));

    /** Start of today (Brasília, UTC-3 all year) as an instant. */
    const startOfToday = () => {
      const sp = new Date(deps.now().getTime() - 3 * 3600_000);
      return new Date(Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate(), 3, 0, 0));
    };

    // ---- messages ("recados") ----
    /** `?sort=importance` puts what needs a person first (then the newest); `?limit=3` is what the home shows. `total` and `counts` are before the limit. */
    const ListQuery = z.object({ sort: z.enum(["recent", "importance"]).default("recent"), limit: z.coerce.number().int().min(1).max(200).optional() });
    const byRecent = (a: { at: string }, b: { at: string }) => b.at.localeCompare(a.at);

    const messageItems = async (personId: string, from: Date, to: Date): Promise<MessageItem[]> => {
      const events = (await store.eventsBetween(personId, from.toISOString(), to.toISOString())).filter((e) => !(e.held && e.status === "pending" && e.type === "pain"));
      const actions = await store.actionsOfEvents(events.map((e) => e.id));
      const todos = await store.todosOf(personId, 200);
      const taskByEvent = new Map(todos.filter((t) => t.source_event_id).map((t) => [t.source_event_id as string, t.id]));
      const byEvent = new Map<string, ActionRow[]>();
      for (const a of actions) (byEvent.get(a.event_id) ?? byEvent.set(a.event_id, []).get(a.event_id)!).push(a);
      return events.map((e) => describeEvent(e, byEvent.get(e.id) ?? [], taskByEvent.get(e.id) ?? null, (path) => signed(path, personId)));
    };

    /** `?date=YYYY-MM-DD` (Brasília) lists that whole day instead of `range`; the Painel's calendar uses it. */
    app.get<{ Params: { personId: string }; Querystring: { range?: string; date?: string; sort?: string; limit?: string } }>("/api/persons/:personId/messages", async (req, reply) => {
      if (!(await known(req.params.personId))) return reply.code(404).send({ error: "person_not_found" });
      const range = z.enum(["day", "week"]).default("day").parse(req.query.range ?? "day");
      const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().parse(req.query.date);
      const q = ListQuery.parse({ sort: req.query.sort, limit: req.query.limit });
      const dayStart = date ? new Date(`${date}T03:00:00.000Z`) : null;
      if (dayStart && Number.isNaN(dayStart.getTime())) return reply.code(400).send({ error: "invalid_date" });
      const to = dayStart ? new Date(Math.min(dayStart.getTime() + 86400_000, deps.now().getTime())) : deps.now();
      const from = dayStart ?? (range === "day" ? startOfToday() : new Date(startOfToday().getTime() - 6 * 86400_000));
      const all = await messageItems(req.params.personId, from, to);
      const sorted = [...all].sort(q.sort === "importance" ? (a, b) => b.importance.level - a.importance.level || byRecent(a, b) : byRecent);
      const counts = { needs_caregiver: all.filter((m) => m.needs_caregiver).length, urgent: all.filter((m) => m.urgent).length };
      return { range, sort: q.sort, from: from.toISOString(), to: to.toISOString(), total: all.length, counts, items: q.limit ? sorted.slice(0, q.limit) : sorted };
    });

    /** "Tentar de novo" on a step that failed (the day could not be read, Google needed to reconnect, a send failed...). */
    app.post<{ Params: { personId: string; eventId: string; actionId: string } }>("/api/persons/:personId/messages/:eventId/steps/:actionId/retry", async (req, reply) => {
      const ev = await store.getEvent(req.params.eventId);
      if (!ev || ev.elder_id !== req.params.personId) return reply.code(404).send({ error: "message_not_found" });
      const step = (await store.actionsOfEvent(ev.id)).find((x) => x.id === req.params.actionId);
      if (!step) return reply.code(404).send({ error: "step_not_found" });
      if (step.status !== "failed") return reply.code(409).send({ error: "step_not_failed", status: step.status });
      if (!(await retryAction(deps, step.id))) return reply.code(409).send({ error: "step_busy" });
      changed(deps, ev.elder_id);
      return { ok: true };
    });

    // ---- one message, in full: what he said, what was understood, what the agent planned and did ----
    /** What a lane of the animated panel shows, from a step's stored result. Only what the screen needs, never phones. */
    function laneResult(a: ActionRow): Record<string, unknown> | null {
      const r = (a.result ?? null) as Record<string, unknown> | null;
      if (!r) return null;
      const pick = (...keys: string[]) => Object.fromEntries(keys.filter((k) => r[k] !== undefined).map((k) => [k, r[k]]));
      switch (a.kind) {
        case "price_quote": return pick("offers", "source", "found_at", "pharmacies", "pharmacies_home", "pharmacies_source", "prices_ms", "pharmacies_ms", "price_error", "pharmacies_error");
        case "todo": return pick("text", "todo_id", "reused");
        case "calendar": return pick("label", "starts_at", "appointment_id");
        case "google_calendar": return pick("link", "event_id");
        case "reminder": return pick("remind_at");
        case "whatsapp": case "checker_request": {
          const sent = (Array.isArray(r.recipients) ? r.recipients : Array.isArray(r.sent_to) ? r.sent_to : []) as Array<string | { name?: string; status?: string }>;
          return { recipients: sent.map((x) => (typeof x === "string" ? { name: x } : { name: x.name ?? "", status: x.status ?? null })) };
        }
        default: return null;
      }
    }

    const STEP_LABEL: Record<string, string> = {
      price_quote: "Buscar preços e farmácias perto", todo: "Criar a tarefa", reminder: "Agendar o lembrete", calendar: "Marcar na agenda do Nolie",
      google_calendar: "Criar o evento no Google Agenda", whatsapp: "Avisar a família", message_doctor: "Pedir horário ao médico", checker_request: "Pedir a conferência de um cuidador",
    };
    const ERROR_HINT: Record<string, string> = {
      google_reconnect_needed: "A autorização do Google expirou: conecte a conta de novo.", google_not_configured: "O Google Agenda não está conectado.",
      no_datetime: "Não consegui entender o dia e a hora.", send_failed: "Não consegui enviar a mensagem.", all_sends_failed: "Não consegui enviar a mensagem.", no_checker: "Não há cuidador para conferir.",
    };
    /** One line about what a step did, from its result. Nothing here is interpreted: it only restates what was recorded. */
    function stepSummary(a: ActionRow): string | null {
      const r = (a.result ?? {}) as Record<string, unknown>;
      switch (a.kind) {
        case "price_quote": { const p = priceInfoOf([a]); return p ? `${p.offers.length} ${p.offers.length === 1 ? "oferta" : "ofertas"} ${p.source === "web" ? "encontradas na web" : "de exemplo"} e ${p.pharmacies.length} ${p.pharmacies.length === 1 ? "farmácia" : "farmácias"} perto` : null; }
        case "todo": return typeof r.text === "string" ? r.text : null;
        case "reminder": return typeof r.remind_at === "string" ? `Lembrete para ${new Date(r.remind_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}` : null;
        case "calendar": return typeof r.label === "string" ? `Na agenda: ${r.label}` : null;
        case "google_calendar": return r.link ? "Evento criado no Google Agenda" : null;
        case "whatsapp": case "checker_request": {
          const sent = (Array.isArray(r.recipients) ? r.recipients : Array.isArray(r.sent_to) ? r.sent_to : []) as Array<string | { name?: string }>;
          const names = sent.map((x) => (typeof x === "string" ? x : x.name)).filter(Boolean);
          return names.length ? `Para ${names.join(", ")}` : null;
        }
        case "message_doctor": return typeof r.doctor === "string" ? `Para ${r.doctor}` : null;
        default: return null;
      }
    }

    const messageDetail = async (personId: string, eventId: string) => {
      const ev = await store.getEvent(eventId);
      if (!ev || ev.elder_id !== personId) return null;
      const since = new Date(new Date(ev.occurred_at).getTime() - RELATED_DAYS * 86400_000).toISOString();
      const [actions, utt, todos, earlier] = await Promise.all([
        store.actionsOfEvent(ev.id), store.getUtterance(ev.utterance_id), store.todosOf(personId, 200), store.eventsBetween(personId, since, ev.occurred_at),
      ]);
      const item = describeEvent(ev, actions, todos.find((t) => t.source_event_id === ev.id)?.id ?? null, (path) => signed(path, personId));
      const d = ev.details as Record<string, unknown>;
      const str = (k: string) => (typeof d[k] === "string" ? (d[k] as string) : undefined);
      const plan = (ev.plan ?? {}) as { source?: string; model?: string; notes?: string[] };
      const ics = (a: ActionRow) => (a.result as { ics?: string } | null)?.ics;
      const link = (a: ActionRow) => (a.kind === "google_calendar" ? ((a.result as { link?: string } | null)?.link ?? null) : a.kind === "calendar" ? (ics(a) ? signed(ics(a)!, personId) : null) : null);
      return {
        ...item,
        confidence: ev.confidence,
        held: !!ev.held,
        /** What a caregiver must check before this runs (null when nothing is waiting). */
        confirmation: await confirmationOf(deps, ev, actions),
        transcript: utt?.transcript ?? null,
        /** When the wristband heard it: the clock of the panel ("da fala ao aviso") starts here. */
        heard_at: utt?.created_at ?? ev.occurred_at,
        /** What was understood, in the person's own terms. No interpretation beyond what was extracted. */
        understood: {
          medication: str("medication_name") ? { name: str("medication_name")!, dose: str("medication_dose") ?? null, alias: str("alias") ?? null, suggested: str("medication_suggested") ?? null } : str("medication_suggested") ? { name: null, dose: null, alias: null, suggested: str("medication_suggested")! } : null,
          exam: str("exam_text") ?? null,
          when: str("when_iso") ? { iso: str("when_iso")!, text: str("when_text") ?? null, assumed: !!d.when_assumed } : str("when_text") ? { iso: null, text: str("when_text")!, assumed: false } : null,
          body_part: str("body_part") ?? null,
          symptom: str("symptom") ?? null,
        },
        /** "Já apareceu antes": earlier messages of this person about the same symptom or body part (see related.ts). */
        ...relatedMessages(ev, earlier),
        plan: {
          source: plan.source ?? null, model: plan.model ?? null, notes: plan.notes ?? [],
          steps: actions.map((a) => ({
            id: a.id, kind: a.kind, label: STEP_LABEL[a.kind] ?? a.kind, reason: a.reason ?? null, status: a.status, summary: stepSummary(a),
            error: a.error ? (ERROR_HINT[a.error.split(":")[0]!.trim()] ?? a.error.slice(0, 120)) : null, needs_caregiver: !!a.needs_caregiver, link: link(a),
            // the animated panel: when each lane was queued, started and ended, and what it found
            created_at: a.created_at, started_at: a.running_since ?? null, finished_at: a.finished_at ?? null, result: laneResult(a),
          })),
        },
      };
    };

    app.get<{ Params: { personId: string; eventId: string } }>("/api/persons/:personId/messages/:eventId", async (req, reply) => {
      if (!(await known(req.params.personId))) return reply.code(404).send({ error: "person_not_found" });
      const d = await messageDetail(req.params.personId, req.params.eventId);
      return d ?? reply.code(404).send({ error: "message_not_found" });
    });

    // ---- a caregiver checks a held message in the panel (same effect as the WhatsApp link) ----
    const Confirm = z.object({ caregiver_id: z.string().min(1), medication_id: z.string().optional(), medication_name: z.string().max(60).optional(), medication_dose: z.string().max(30).optional() });
    const Reject = z.object({ caregiver_id: z.string().min(1) });

    /** The message of this person that is still waiting; otherwise the reply to send (404, 409 or 400). */
    async function waitingMessage(personId: string, eventId: string, caregiverId: string) {
      if (!(await known(personId))) return { error: { status: 404, error: "person_not_found" } };
      const ev = await store.getEvent(eventId);
      if (!ev || ev.elder_id !== personId) return { error: { status: 404, error: "message_not_found" } };
      if (!(await directory.caregivers(personId)).some((c) => c.id === caregiverId)) return { error: { status: 400, error: "unknown_caregiver" } };
      const confirmation = await confirmationOf(deps, ev, await store.actionsOfEvent(ev.id));
      if (!confirmation) return { error: { status: 409, error: "not_waiting" } };
      return { ev, confirmation };
    }

    app.post<{ Params: { personId: string; eventId: string } }>("/api/persons/:personId/messages/:eventId/confirm", async (req, reply) => {
      const b = Confirm.parse(req.body);
      const w = await waitingMessage(req.params.personId, req.params.eventId, b.caregiver_id);
      if (w.error) return reply.code(w.error.status).send({ error: w.error.error });
      const patch = w.confirmation.kind === "medication" ? await medicationPatch(deps, w.ev, b) : {};
      if (!patch) return reply.code(400).send({ error: "medication_required" });
      // one winner: the medicine is written only if the message is still pending at that moment
      if (!(await store.claimPendingEvent(w.ev.id, "confirmed", patch))) return reply.code(409).send({ error: "not_waiting" });
      try { await confirmEvent(deps, w.ev.id, { fromChecker: true, wait: false }); } catch (e) {
        await store.revertClaimedToPending(w.ev.id); // the actions are still held: let a caregiver try again
        throw e;
      }
      changed(deps, req.params.personId);
      return { ok: true };
    });

    app.post<{ Params: { personId: string; eventId: string } }>("/api/persons/:personId/messages/:eventId/reject", async (req, reply) => {
      const b = Reject.parse(req.body);
      const w = await waitingMessage(req.params.personId, req.params.eventId, b.caregiver_id);
      if (w.error) return reply.code(w.error.status).send({ error: w.error.error });
      if (!(await store.claimPendingEvent(w.ev.id, "rejected"))) return reply.code(409).send({ error: "not_waiting" });
      await rejectEvent(deps, w.ev.id);
      return { ok: true };
    });

    // ---- tasks ("Precisa de alguém") ----
    async function taskItems(personId: string, only?: string): Promise<TaskItem[]> {
      const todos = (await store.todosOf(personId, 100)).filter((t) => !only || t.id === only);
      if (!todos.length) return [];
      const names = await nameOf(personId);
      const eventIds = todos.map((t) => t.source_event_id).filter((x): x is string => !!x);
      const events = new Map((await store.eventsOf(personId, 300)).filter((e) => eventIds.includes(e.id)).map((e) => [e.id, e]));
      const actions = await store.actionsOfEvents(eventIds);
      return todos.map((t: TodoRow) => {
        const ev = t.source_event_id ? events.get(t.source_event_id) : undefined;
        const quote = actions.find((a) => a.event_id === t.source_event_id && a.kind === "price_quote" && a.status === "done");
        const found = quote?.result as { pharmacies?: Array<{ name: string; address: string; distance_m: number; opening_hours?: string; phone?: string; route_url?: string; lat?: number; lon?: number }>; pharmacies_home?: { lat: number; lon: number } | null } | null;
        const nearby = found?.pharmacies ?? [];
        const first = nearby[0];
        const place = first ? {
          name: first.name, distance: distance(first.distance_m),
          detail: [first.address, first.opening_hours, first.phone].filter(Boolean).join(" · "),
          maps_query: `${first.name}, ${first.address}`, ...(first.route_url ? { route_url: first.route_url } : {}),
        } : null;
        const owner: TaskItem["owner"] = t.owner_kind === "person" && t.owner_id
          ? { kind: "person", caregiver_id: t.owner_id, name: names.get(t.owner_id) ?? t.owner_id, since: t.owner_since ?? t.created_at, via: t.owner_via ?? null }
          : t.owner_kind === "group" ? { kind: "group", since: t.owner_since ?? null } : { kind: "none" };
        return {
          id: t.id, category: t.kind === "buy_medication" ? "Remédio" : "Consulta", requested_at: t.created_at, title: t.text,
          quote: ev?.raw_quote ?? null, place,
          pharmacies: nearby.map((p) => ({ ...p, distance: distance(p.distance_m) })),
          home: found?.pharmacies_home ?? null,
          prices: priceInfoOf(actions.filter((a) => a.event_id === t.source_event_id)), owner,
          done: t.done && t.done_by ? { by: t.done_by, name: names.get(t.done_by) ?? t.done_by, at: t.done_at ?? t.created_at } : null,
          event_id: t.source_event_id ?? null,
          importance: importance(t.done ? 0 : owner.kind === "none" ? 3 : owner.kind === "group" ? 2 : 1),
        } satisfies TaskItem;
      });
    }

    /** Searches the pharmacies near the CURRENT home again for a medicine task (the address may have been set after the task was made). */
    const searching = new Set<string>();
    app.post<{ Params: { personId: string; taskId: string } }>("/api/persons/:personId/tasks/:taskId/pharmacies", async (req, reply) => {
      const { personId, taskId } = req.params;
      const elder = await store.getElder(personId);
      if (!elder) return reply.code(404).send({ error: "person_not_found" });
      const t = await store.getTodo(taskId);
      if (!t || t.elder_id !== personId || t.kind !== "buy_medication" || !t.source_event_id) return reply.code(404).send({ error: "task_not_found" });
      if (!elder.address?.trim()) return reply.code(409).send({ error: "no_address" });
      const quote = await store.doneActionOfKind(t.source_event_id, "price_quote");
      if (!quote) return reply.code(404).send({ error: "no_quote" });
      if (searching.has(taskId)) return reply.code(409).send({ error: "search_in_progress" });
      searching.add(taskId);
      try {
        let found;
        try { found = await deps.pharmacies.nearby({ address: elder.address, city: elder.city ?? "" }); }
        catch (e) { req.log.warn({ err: (e as Error).message, taskId }, "pharmacy search failed"); return reply.code(502).send({ error: "pharmacy_search_failed" }); }
        await store.mergeActionResult(quote.id, { pharmacies: found.pharmacies, pharmacies_source: found.source, pharmacies_home: found.home ?? null, pharmacies_error: null });
        changed(deps, personId);
        return { ok: true, count: found.pharmacies.length, task: (await taskItems(personId, taskId))[0] };
      } finally { searching.delete(taskId); }
    });

    /** `?status=open|done|all`, `?sort=importance` (nobody has it first, then asked in the group, then someone is on it) and `?limit=3` for the home. */
    app.get<{ Params: { personId: string }; Querystring: { status?: string; sort?: string; limit?: string } }>("/api/persons/:personId/tasks", async (req, reply) => {
      if (!(await known(req.params.personId))) return reply.code(404).send({ error: "person_not_found" });
      const status = z.enum(["all", "open", "done"]).default("all").parse(req.query.status ?? "all");
      const q = ListQuery.parse({ sort: req.query.sort, limit: req.query.limit });
      const all = await taskItems(req.params.personId);
      const counts = { open: all.filter((t) => !t.done).length, nobody: all.filter((t) => t.importance.level === 3).length, in_group: all.filter((t) => t.importance.level === 2).length, in_progress: all.filter((t) => t.importance.level === 1).length, done: all.filter((t) => !!t.done).length };
      const shown = all.filter((t) => (status === "open" ? !t.done : status === "done" ? !!t.done : true));
      const newest = (a: TaskItem, b: TaskItem) => b.requested_at.localeCompare(a.requested_at);
      const sorted = [...shown].sort(q.sort === "importance" ? (a, b) => b.importance.level - a.importance.level || newest(a, b) : newest);
      return { status, sort: q.sort, total: shown.length, counts, items: q.limit ? sorted.slice(0, q.limit) : sorted };
    });

    /** One task, with the message it came from (what he said and what the agent did). */
    app.get<{ Params: { personId: string; taskId: string } }>("/api/persons/:personId/tasks/:taskId", async (req, reply) => {
      const t = (await store.getTodo(req.params.taskId));
      if (!t || t.elder_id !== req.params.personId) return reply.code(404).send({ error: "task_not_found" });
      const task = (await taskItems(req.params.personId, t.id))[0];
      return { ...task, source: t.source_event_id ? await messageDetail(req.params.personId, t.source_event_id) : null };
    });

    const Who = z.object({ caregiver_id: z.string().min(1) });
    /** Applies one change to a task; unknown task, unknown caregiver or a finished task are refused. */
    async function change(personId: string, taskId: string, reply: { code: (n: number) => { send: (b: unknown) => unknown } }, patch: (now: string) => Partial<TodoRow>, caregiverId?: string) {
      const t = await store.getTodo(taskId);
      if (!t || t.elder_id !== personId) return reply.code(404).send({ error: "task_not_found" });
      if (t.done) return reply.code(409).send({ error: "task_already_done" });
      if (caregiverId && !(await directory.caregivers(personId)).some((c) => c.id === caregiverId)) return reply.code(400).send({ error: "unknown_caregiver" });
      await store.patchTodo(taskId, patch(deps.now().toISOString()));
      changed(deps, personId);
      return { ok: true, task: (await taskItems(personId, taskId))[0] };
    }

    /** "Eu cuido disso". */
    app.post<{ Params: { personId: string; taskId: string } }>("/api/persons/:personId/tasks/:taskId/claim", async (req, reply) => {
      const b = Who.parse(req.body);
      return change(req.params.personId, req.params.taskId, reply, (now) => ({ owner_kind: "person", owner_id: b.caregiver_id, owner_since: now, owner_via: "panel" }), b.caregiver_id);
    });
    /** "Pedir para alguém" (and "Passar para outra pessoa"). */
    app.post<{ Params: { personId: string; taskId: string } }>("/api/persons/:personId/tasks/:taskId/assign", async (req, reply) => {
      const b = Who.parse(req.body);
      return change(req.params.personId, req.params.taskId, reply, (now) => ({ owner_kind: "person", owner_id: b.caregiver_id, owner_since: now, owner_via: "assigned" }), b.caregiver_id);
    });
    /** "Perguntar no grupo". */
    app.post<{ Params: { personId: string; taskId: string } }>("/api/persons/:personId/tasks/:taskId/ask-group", async (req, reply) =>
      change(req.params.personId, req.params.taskId, reply, (now) => ({ owner_kind: "group", owner_id: null, owner_since: now, owner_via: null })));
    /** "Marcar como feito". */
    app.post<{ Params: { personId: string; taskId: string } }>("/api/persons/:personId/tasks/:taskId/done", async (req, reply) => {
      const b = Who.parse(req.body);
      return change(req.params.personId, req.params.taskId, reply, (now) => ({ done: true, done_by: b.caregiver_id, done_at: now }), b.caregiver_id);
    });

    // ---- insights of the week ----
    app.get<{ Params: { personId: string }; Querystring: { end?: string } }>("/api/persons/:personId/insights", async (req, reply) => {
      if (!(await known(req.params.personId))) return reply.code(404).send({ error: "person_not_found" });
      const end = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().parse(req.query.end);
      const s = await weeklySummary(store, req.params.personId, end, deps.now());
      const c = s.counts;
      const highlights = [
        ...Object.entries(c.symptoms).map(([label, count]) => ({ kind: "symptom", label, count })),
        ...Object.entries(c.pain_by_body_part).map(([label, count]) => ({ kind: "pain", label, count })),
        ...(c.by_type.medication_out ? [{ kind: "medication_out", label: "remédio acabando", count: c.by_type.medication_out }] : []),
        ...(c.by_type.medication_missed ? [{ kind: "medication_missed", label: "esqueceu o remédio", count: c.by_type.medication_missed }] : []),
        ...(c.by_type.appointment ? [{ kind: "appointment", label: "consulta registrada", count: c.by_type.appointment }] : []),
      ].sort((a, b) => b.count - a.count);
      const next = (await store.appointmentsFrom(req.params.personId, deps.now().toISOString())).find((a) => a.starts_at_utc > deps.now().toISOString());
      const next_appointment = next ? { id: next.id, starts_at: next.starts_at, label: weekdayHour(next.starts_at_utc), place: null, noted: (next.caregiver_notes ?? []).map((n) => n.label) } : null;
      return { from: s.from, to: s.to, text: s.text, counts: c, highlights, total: Object.values(c.by_type).reduce((n, v) => n + v, 0), next_appointment };
    });

    /** "Levar para a consulta": a caregiver brings one insight of the week to the next appointment. Once per label. */
    const AppointmentNote = z.object({ caregiver_id: z.string().min(1), label: z.string().trim().min(1).max(60), text: z.string().trim().min(1).max(300) });
    app.post<{ Params: { personId: string; appointmentId: string } }>("/api/persons/:personId/appointments/:appointmentId/notes", async (req, reply) => {
      const { personId, appointmentId } = req.params;
      if (!(await known(personId))) return reply.code(404).send({ error: "person_not_found" });
      const b = AppointmentNote.parse(req.body);
      const ap = await store.getAppointment(appointmentId);
      if (!ap || ap.elder_id !== personId) return reply.code(404).send({ error: "appointment_not_found" });
      if (!(await store.caregiverNames(personId)).has(b.caregiver_id)) return reply.code(400).send({ error: "unknown_caregiver" });
      if (await store.addAppointmentNote(appointmentId, { label: b.label, text: b.text, caregiver_id: b.caregiver_id, at: deps.now().toISOString() })) changed(deps, personId);
      return { ok: true, noted: ((await store.getAppointment(appointmentId))?.caregiver_notes ?? []).map((n) => n.label) };
    });

    // ---- who looks after what ----
    app.get<{ Params: { personId: string } }>("/api/persons/:personId/members", async (req, reply) => {
      if (!(await known(req.params.personId))) return reply.code(404).send({ error: "person_not_found" });
      const [people, tasks] = await Promise.all([directory.caregivers(req.params.personId), taskItems(req.params.personId)]);
      return {
        items: people.map((p) => ({
          caregiver_id: p.id, name: p.name, is_checker: p.is_checker,
          open_tasks: tasks.filter((t) => !t.done && t.owner.kind === "person" && t.owner.caregiver_id === p.id).map((t) => ({ id: t.id, title: t.title })),
        })),
        unassigned: tasks.filter((t) => !t.done && t.owner.kind === "none").length,
        asked_in_group: tasks.filter((t) => !t.done && t.owner.kind === "group").length,
      };
    });

    // ---- the home address of the person (the settings menu): used to look for pharmacies and shown in a fall report ----
    const addrText = (max: number) => z.string().transform((x) => x.replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim()).pipe(z.string().min(1).max(max));
    const HomeBody = z.object({
      address: addrText(140),                                   // street, number, neighbourhood
      city: addrText(80),
      state: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "UF com 2 letras").optional(),
      postal_code: z.string().trim().regex(/^\d{5}-?\d{3}$/, "CEP no formato 00000-000").optional(),
    });
    const fullAddress = (h: { address: string; city: string; state?: string | null; postal_code?: string | null }) =>
      `${h.address}, ${h.city}${h.state ? ` - ${h.state}` : ""}${h.postal_code ? `, CEP ${h.postal_code}` : ""}`;
    const readHome = async (personId: string) => {
      const e = await store.getElder(personId);
      return e ? { person_id: personId, name: e.name, address: e.address ?? "", city: e.city ?? "", state: e.state ?? "", postal_code: e.postal_code ?? "" } : undefined;
    };
    app.get<{ Params: { personId: string } }>("/api/persons/:personId/home", async (req, reply) => {
      const h = await readHome(req.params.personId);
      return h ?? reply.code(404).send({ error: "person_not_found" });
    });
    app.put<{ Params: { personId: string } }>("/api/persons/:personId/home", async (req, reply) => {
      const { personId } = req.params;
      if (!(await known(personId))) return reply.code(404).send({ error: "person_not_found" });
      const b = HomeBody.parse(req.body);
      const postal = b.postal_code ? b.postal_code.replace(/^(\d{5})-?(\d{3})$/, "$1-$2") : null;
      await store.updateElder(personId, { address: b.address, city: b.city, state: b.state ?? null, postal_code: postal });
      await directory.updateHomeAddress?.(personId, fullAddress({ ...b, postal_code: postal })); // one address for the fall report too
      changed(deps, personId);
      return { ok: true, home: await readHome(personId) };
    });

    // ---- the caregiver's own profile (the settings menu) ----
    const relation = (label: string, person: string) => (label ? `${label.charAt(0).toUpperCase()}${label.slice(1)} do ${person}` : `Cuida do ${person}`);
    const readProfile = async (personId: string, caregiverId: string) => {
      const [p, person, extra] = await Promise.all([directory.profile(personId, caregiverId), directory.person(personId), store.getProfileExtra(caregiverId)]);
      if (!p || !person) return null;
      return { caregiver_id: p.caregiver_id, name: p.name, email: extra.email, phone: p.phone, label: p.label, person: { id: person.id, name: person.name }, relation: relation(p.label, person.name) };
    };

    app.get<{ Params: { personId: string; caregiverId: string } }>("/api/persons/:personId/caregivers/:caregiverId/profile", async (req, reply) => {
      const p = await readProfile(req.params.personId, req.params.caregiverId);
      return p ?? reply.code(404).send({ error: "caregiver_not_found" });
    });

    /** The phone is where the family messages go, so it is checked; an empty e-mail removes it. */
    const ProfilePatch = z.object({
      name: z.string().trim().min(1).max(80).optional(),
      email: z.union([z.literal(""), z.string().trim().max(120).pipe(z.email())]).optional(),
      // Stored as E.164 ("+5581999990001"): the only format the fall alert can send to (providers/phone.ts).
      phone: PhoneField.optional(),
      label: z.string().trim().max(30).optional(),
    }).strict();

    app.put<{ Params: { personId: string; caregiverId: string } }>("/api/persons/:personId/caregivers/:caregiverId/profile", async (req, reply) => {
      const { personId, caregiverId } = req.params;
      const patch = ProfilePatch.parse(req.body);
      // Same rules as the family routes: one phone per family (with or without the mobile's extra 9), checked
      // and stored inside the person lock so two edits at once cannot both take it.
      const outcome = await withPersonLock(personId, async () => {
        if (patch.phone !== undefined) {
          const others = (await directory.caregivers(personId)).filter((c) => c.id !== caregiverId);
          if (others.some((c) => samePhone(c.phone, patch.phone!))) return "phone_in_use" as const;
          const refused = await o.phoneRules?.check(personId, caregiverId, patch.phone);
          if (refused) return refused;
        }
        return (await directory.updateProfile(personId, caregiverId, { name: patch.name, phone: patch.phone, label: patch.label })) ? "ok" as const : "caregiver_not_found" as const;
      });
      if (outcome === "phone_in_use" || outcome === "owner_phone_locked") return reply.code(409).send({ error: outcome });
      if (outcome === "caregiver_not_found") return reply.code(404).send({ error: "caregiver_not_found" });
      if (patch.email !== undefined) await store.saveProfileExtra(caregiverId, { email: patch.email === "" ? null : patch.email });
      changed(deps, personId);
      return { ok: true, profile: await readProfile(personId, caregiverId) };
    });

    // ---- medicines ----
    const medView = (m: MedRow) => ({ id: m.id, name: m.name, dose: m.dose, purpose: m.purpose ?? null, stock_status: m.stock_status });
    const MedCreate = z.object({ name: z.string().trim().min(1).max(60), dose: z.string().trim().max(30).optional(), purpose: z.string().trim().max(80).optional() });
    const MedPatch = z.object({ name: z.string().trim().min(1).max(60).optional(), dose: z.string().trim().max(30).optional(), purpose: z.string().trim().max(80).optional() }).strict();
    /** An empty dose or purpose is "none". */
    const orNull = (v: string | undefined) => (v === undefined || v === "" ? null : v);

    app.get<{ Params: { personId: string } }>("/api/persons/:personId/medications", async (req, reply) => {
      if (!(await known(req.params.personId))) return reply.code(404).send({ error: "person_not_found" });
      return { items: (await store.medsOf(req.params.personId)).map(medView) };
    });

    app.post<{ Params: { personId: string } }>("/api/persons/:personId/medications", async (req, reply) => {
      const { personId } = req.params;
      const b = MedCreate.parse(req.body);
      if (!(await known(personId))) return reply.code(404).send({ error: "person_not_found" });
      if ((await store.medsOf(personId)).some((m) => norm(m.name) === norm(b.name))) return reply.code(409).send({ error: "medication_exists" });
      const purpose = orNull(b.purpose);
      const row: MedRow = { id: newId("md"), elder_id: personId, alias: autoAlias(purpose, b.name), name: b.name, dose: orNull(b.dose), purpose, stock_status: "ok" };
      await store.insertMed(row);
      changed(deps, personId);
      return { ok: true, item: medView(row) };
    });

    app.put<{ Params: { personId: string; medId: string } }>("/api/persons/:personId/medications/:medId", async (req, reply) => {
      const { personId, medId } = req.params;
      const b = MedPatch.parse(req.body);
      if (!(await known(personId))) return reply.code(404).send({ error: "person_not_found" });
      if (b.name && (await store.medsOf(personId)).some((m) => m.id !== medId && norm(m.name) === norm(b.name!))) return reply.code(409).send({ error: "medication_exists" });
      const patch: Parameters<typeof store.updateMed>[2] = {};
      if (b.name !== undefined) patch.name = b.name;
      if (b.dose !== undefined) patch.dose = orNull(b.dose);
      if (b.purpose !== undefined) patch.purpose = orNull(b.purpose);
      const item = await store.updateMed(personId, medId, patch);
      if (!item) return reply.code(404).send({ error: "medication_not_found" });
      changed(deps, personId);
      return { ok: true, item: medView(item) };
    });

    app.delete<{ Params: { personId: string; medId: string } }>("/api/persons/:personId/medications/:medId", async (req, reply) => {
      const { personId, medId } = req.params;
      if (!(await known(personId))) return reply.code(404).send({ error: "person_not_found" });
      if (!(await store.deleteMed(personId, medId))) return reply.code(404).send({ error: "medication_not_found" });
      changed(deps, personId);
      return { ok: true };
    });

    // ---- doctors ----
    const Specialty = z.enum(SPECIALTIES);
    const DoctorCreate = z.object({ name: z.string().trim().min(1).max(80), specialty: Specialty.or(z.literal("")).optional(), phone: PhoneField });
    const DoctorPatch = z.object({ name: z.string().trim().min(1).max(80).optional(), specialty: Specialty.or(z.literal("")).optional(), phone: PhoneField.optional() }).strict();
    const docView = (d: { id: string; name: string; specialty: string | null; phone: string }) => ({ id: d.id, name: d.name, specialty: d.specialty ?? null, phone: d.phone });

    app.get<{ Params: { personId: string } }>("/api/persons/:personId/doctors", async (req, reply) => {
      const elder = await store.getElder(req.params.personId);
      if (!elder) return reply.code(404).send({ error: "person_not_found" });
      return { items: (elder.doctors ?? []).map(docView) };
    });

    app.post<{ Params: { personId: string } }>("/api/persons/:personId/doctors", async (req, reply) => {
      const { personId } = req.params;
      const b = DoctorCreate.parse(req.body);
      if (!(await known(personId))) return reply.code(404).send({ error: "person_not_found" });
      const d = { id: newId("doc"), name: b.name, specialty: b.specialty || null, phone: b.phone };
      await store.addDoctor(personId, d);
      changed(deps, personId);
      return { ok: true, item: docView(d) };
    });

    app.put<{ Params: { personId: string; doctorId: string } }>("/api/persons/:personId/doctors/:doctorId", async (req, reply) => {
      const { personId, doctorId } = req.params;
      const b = DoctorPatch.parse(req.body);
      if (!(await known(personId))) return reply.code(404).send({ error: "person_not_found" });
      const patch: Parameters<typeof store.updateDoctor>[2] = {};
      if (b.name !== undefined) patch.name = b.name;
      if (b.specialty !== undefined) patch.specialty = b.specialty || null;
      if (b.phone !== undefined) patch.phone = b.phone;
      const item = await store.updateDoctor(personId, doctorId, patch);
      if (!item) return reply.code(404).send({ error: "doctor_not_found" });
      changed(deps, personId);
      return { ok: true, item: docView(item) };
    });

    app.delete<{ Params: { personId: string; doctorId: string } }>("/api/persons/:personId/doctors/:doctorId", async (req, reply) => {
      const { personId, doctorId } = req.params;
      if (!(await known(personId))) return reply.code(404).send({ error: "person_not_found" });
      if (!(await store.removeDoctor(personId, doctorId))) return reply.code(404).send({ error: "doctor_not_found" });
      changed(deps, personId);
      return { ok: true };
    });

    void cfg;
  });
}
