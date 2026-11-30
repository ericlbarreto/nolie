import type { ActionKind, EventType } from "./contract.js";
import type { VoiceConfig as Config } from "./config.js";
import { newId, newToken, type ActionRow, type ElderRow, type EventRow, type Store } from "./store.js";
import { longWhen, resolveWhen, shortWhen } from "./datetime.js";
import { blocks, bold, bullet, italic, plain, quote } from "./wa-text.js";
import { friendlyAlias } from "./text.js";
import { VOICE_PREFIX } from "./paths.js";
import type { Notifier, PharmacyProvider, PriceProvider, PriceResult } from "./providers.js";
import type { ExtractedEvent } from "./contract.js";
import type { ExtractCtx } from "./extract/rules.js";
import type { GoogleCalendar, ServiceAccount } from "./google.js";
import type { GoogleOAuthApi } from "./google-oauth.js";
import { resolveGoogle } from "./google-config.js";
import type { Plan, Planner } from "./planner.js";
import { TOOLS, type Autonomy, type Doctor, type ToolContext } from "./tools.js";

export interface Deps {
  store: Store;
  cfg: Config;
  notifier: Notifier;
  prices: PriceProvider;
  pharmacies: PharmacyProvider;
  now: () => Date;
  /** Extrator de eventos (LLM com regras como reserva). Usado na fase de analise. */
  extract: (transcript: string, ctx: ExtractCtx) => Promise<{ events: ExtractedEvent[]; engine: string }>;
  /** Agente que decide os passos entre as ferramentas permitidas (regras como reserva). */
  planner: Planner;
  /** Google Agenda, se configurado (conta de servico). */
  google: GoogleCalendar | null;
  /** Cria o cliente do Google a partir de uma conta de servico (credencial guardada pela tela). */
  googleFactory: (a: ServiceAccount) => GoogleCalendar;
  googleCache: Map<string, { stamp: string; client: GoogleCalendar }>;
  /** "Conectar com o Google" (OAuth). null se o cliente OAuth nao esta configurado. */
  googleOAuth: GoogleOAuthApi | null;
  /** Called after something a caregiver can see changed for this person (a phrase analysed, an action finished, an event confirmed). The API turns it into a live message. */
  notify?: (elderId: string) => void;
  /**
   * Evaluator mode: a link to a download of this elder (an `.ics`) that opens without the access code, for a while.
   * `via: "whatsapp"`: the link goes inside a WhatsApp message, which the family may open days later (longer validity).
   */
  signLink?: (path: string, elderId: string, via?: "whatsapp") => string;
  /** Evaluator mode: every elder is an evaluator's demo Seu José, so the server's own Google calendar (.env) is never used and the Google sign-in creates the app's own calendar only. */
  evaluatorMode?: boolean;
}

/** Never lets a failing listener break the pipeline. */
const SPECIALTY_SHOWN: Record<string, string> = { "clinico geral": "clínico geral", otorrino: "otorrino", otorrinolaringologista: "otorrinolaringologista" };
/** " com cardiologista" when the person said the kind of doctor, otherwise nothing. */
const withDoctor = (d: Record<string, unknown>): string => {
  const sp = plain(d.specialty).toLowerCase();
  return sp ? ` com ${SPECIALTY_SHOWN[sp] ?? sp}` : "";
};

/** A link to this machine only opens here: it is left out of a message that goes to a phone. */
const isLocalUrl = (u: string) => /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(u);

export function changed(deps: Deps, elderId: string): void {
  try { deps.notify?.(elderId); } catch { /* a live-update failure must not affect the work */ }
}

const iso = (d: Date) => d.toISOString();

/** O que o agente pode usar para este idoso agora (ferramentas configuradas). */
export async function buildToolBase(deps: Deps, elder: ElderRow): Promise<Omit<ToolContext, "dateResolved">> {
  const contacts = await deps.store.contactsOf(elder.id);
  return {
    googleCalendar: !!(await resolveGoogle(deps, elder)),
    doctors: elder.doctors ?? [],
    autonomy: elder.autonomy ?? { family_messages: "auto", third_party: "confirm" },
    hasContacts: contacts.length > 0,
  };
}

/**
 * Transforma o PLANO do agente em acoes. A POLITICA (codigo, nao o agente) define o status de cada passo:
 *  - relato retido (baixa confianca, remedio sem nome): tudo aguarda conferencia;
 *  - mensagem a terceiro (medico) aguarda o cuidador, salvo se a familia liberou envio automatico;
 *  - mensagem a familia aguarda se a familia pediu confirmacao.
 */
export async function planActions(deps: Deps, ev: { id: string; elder_id: string; type: EventType }, plan: Plan, hold: boolean, autonomy: Autonomy): Promise<Array<{ id: string; kind: ActionKind; status: string; execute_at: string | null }>> {
  const { store, cfg, now } = deps;
  const out: Array<{ id: string; kind: ActionKind; status: string; execute_at: string | null }> = [];
  const executeAt = iso(new Date(now().getTime() + cfg.commitWindowS * 1000));
  const base = { event_id: ev.id, elder_id: ev.elder_id, payload: {}, created_at: iso(now()), check_token: null as string | null };
  let gated = false;
  for (const step of plan.steps) {
    const risk = TOOLS[step.tool].risk;
    const needsCaregiver = (risk === "third_party" && autonomy.third_party !== "auto") || (risk === "family" && autonomy.family_messages === "confirm");
    const status = hold || needsCaregiver ? "needs_confirmation" : "pending";
    if (status === "needs_confirmation") gated = true;
    const id = newId("act");
    const inserted = await store.insertAction({
      ...base, id, kind: step.tool, status, execute_at: status === "pending" ? executeAt : null, idempotency_key: `${ev.id}:${step.tool}`,
      reason: step.reason, stop_on_failure: step.stop_on_failure, needs_caregiver: needsCaregiver, params: (step.params as Record<string, unknown>) ?? null,
    });
    if (inserted) out.push({ id, kind: step.tool, status, execute_at: status === "pending" ? executeAt : null });
  }
  if (gated) {
    // pedido de conferencia ao(s) cuidador(es): sai agora, com link
    const id = newId("act");
    const when = iso(now());
    if (await store.insertAction({ ...base, id, kind: "checker_request", status: "pending", execute_at: when, check_token: newToken("chk"), idempotency_key: `${ev.id}:checker_request` })) {
      out.push({ id, kind: "checker_request", status: "pending", execute_at: when });
    }
  }
  return out;
}

// ---------- mensagens (texto neutro: so o que foi dito) ----------
const TYPE_LABEL: Record<string, string> = {
  medication_out: "remédio acabando",
  medication_missed: "esqueceu de tomar o remédio",
  exam_to_schedule: "exame para marcar",
  appointment: "consulta",
  appointment_to_schedule: "consulta para marcar",
};

/** "remédio da pressão (Losartana 50 mg)": how a medicine is named in a task or a message, from an event's details. */
export function medLabel(d: Record<string, unknown>): string {
  const alias = d.alias ? friendlyAlias(String(d.alias)) : null;
  const name = d.medication_name ? String(d.medication_name) : null;
  const dose = d.medication_dose ? ` ${d.medication_dose}` : "";
  if (alias && name) return `${alias} (${name}${dose})`;
  if (name) return `${name}${dose}`;
  return d.medication_spoken ? String(d.medication_spoken) : "remédio";
}

function fmtDateTime(isoStr: string): string {
  const d = new Date(new Date(isoStr).getTime() - 3 * 3600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

type PharmLine = { name: string; address?: string; distance_m: number; route_url?: string };

/**
 * Mensagem a familia: resume o que ele disse e o que JA foi feito (resultado dos passos anteriores do mesmo relato).
 * Layout for WhatsApp (see wa-text.ts): header, what he said, what the agent found, what was done; blank line between blocks.
 */
export function buildFamilyMessage(elder: ElderRow, ev: EventRow, details: Record<string, unknown>, sibs: ActionRow[], baseUrl: string, link: (path: string) => string = (path) => path): string {
  const done = (kind: string) => sibs.find((x) => x.kind === kind && x.status === "done");
  const sib = (kind: string) => sibs.find((x) => x.kind === kind);
  const todo = done("todo")?.result as { text?: string } | undefined;
  const rem = done("reminder")?.result as { remind_at?: string } | undefined;
  const who = bold(elder.name);
  const whenOf = (cal?: { label?: string }) => (details.when_iso ? longWhen(String(details.when_iso)) : (cal?.label ?? ""));
  const assumed = details.when_assumed ? "\n" + italic("Horário assumido: confiram.") : "";
  const agenda = (cal: { ics?: string } | undefined, g: { link?: string } | undefined): Array<string | false | undefined> => [
    cal && `✅ Na agenda do Nolie${cal.ics && !isLocalUrl(baseUrl) ? `\n${baseUrl}${link(cal.ics)}` : ""}`,
    g ? `📅 Google Agenda: criado${g.link ? `\n${g.link}` : ""}` : !!sib("google_calendar") && "⚠️ Google Agenda: não consegui criar o evento.",
  ];

  if (ev.type === "medication_out") {
    const pq = done("price_quote")?.result as (PriceResult & { pharmacies?: PharmLine[] }) | undefined;
    const offers = pq?.offers && pq.offers.length > 0
      ? [
          pq.source === "demo_recorded"
            ? `${bold("Ofertas de EXEMPLO")} (demonstração, não são preços reais)`
            : `${bold("Preços encontrados na web")}\n${italic(`${fmtDateTime(pq.found_at)} · podem mudar, confira antes`)}`,
          ...pq.offers.map((o, i) => `${i + 1}. ${plain(o.store)} — ${bold(`R$ ${o.price_brl.toFixed(2).replace(".", ",")}`)}\n${o.url}`),
        ]
      : sib("price_quote") ? ["⚠️ Não consegui buscar ofertas de preço agora."] : [];
    const pharmacies = pq?.pharmacies?.length
      ? [bold("Farmácias perto"), pq.pharmacies.map((p) => `${bullet(`${plain(p.name)}${p.address ? ` — ${plain(p.address)}` : ""} (${p.distance_m} m)`)}${p.route_url ? `\nRota: ${p.route_url}` : ""}`).join("\n\n")]
      : [];
    return blocks(
      `💊 ${bold("Nolie · remédio acabando")}`,
      `${who} avisou que o remédio acabou: ${bold(medLabel(details))}.`,
      offers.length ? offers.join("\n\n") : "",
      pharmacies.length ? pharmacies.join("\n") : "",
      [todo?.text && `✅ ${bold("Tarefa criada:")} ${plain(todo.text)}`, !details.medication_dose && "⚠️ Dose não informada: confira a dose certa antes de comprar."],
      italic("Nada foi comprado. A compra é com vocês."),
    );
  }
  if (ev.type === "medication_missed") {
    return blocks(
      `💊 ${bold("Nolie · remédio")}`,
      `${who} esqueceu de tomar o remédio${details.alias || details.medication_spoken ? ` ${bold(plain(details.alias ?? details.medication_spoken))}` : ""}${details.when_text ? ` (${plain(details.when_text)})` : ""}.`,
      italic("Nolie não orienta dose. Se tiver dúvida, falem com o médico."),
    );
  }
  if (ev.type === "exam_to_schedule") {
    const cal = done("calendar")?.result as { label?: string; ics?: string } | undefined;
    const g = done("google_calendar")?.result as { link?: string } | undefined;
    const exam = plain(details.exam_text ?? "um exame");
    if (details.when_iso) {
      // the exam has a day and hour: it went to the agenda
      return blocks(`🗓️ ${bold("Nolie · exame")}`, `${who} tem ${bold(exam)} ${bold(whenOf(cal))}.${assumed}`, agenda(cal, g));
    }
    return blocks(
      `🗓️ ${bold("Nolie · exame")}`,
      `${who} precisa marcar ${bold(exam)}.`,
      [todo?.text && `✅ ${bold("Tarefa criada:")} ${plain(todo.text)}`, rem?.remind_at && `⏰ Lembrete agendado para ${fmtDateTime(rem.remind_at)}.`],
    );
  }
  if (ev.type === "appointment") {
    const cal = done("calendar")?.result as { label?: string; ics?: string } | undefined;
    const g = done("google_calendar")?.result as { link?: string } | undefined;
    return blocks(`🗓️ ${bold("Nolie · consulta")}`, `${who} tem consulta${withDoctor(details)} ${bold(whenOf(cal))}.${assumed}`, agenda(cal, g));
  }
  if (ev.type === "appointment_to_schedule") {
    const md = sibs.find((x) => x.kind === "message_doctor");
    return blocks(
      `🗓️ ${bold("Nolie · consulta para marcar")}`,
      `${who} precisa marcar consulta${withDoctor(details) || " médica"}${details.when_text ? ` (${plain(details.when_text)})` : ""}.`,
      [todo?.text && `✅ ${bold("Tarefa criada:")} ${plain(todo.text)}`, rem?.remind_at && `⏰ Lembrete agendado para ${fmtDateTime(rem.remind_at)}.`],
      md?.status === "done" ? `📨 Enviei mensagem a ${plain((md.result as { doctor?: string })?.doctor ?? "o médico")} pedindo horários.`
        : md?.status === "needs_confirmation" ? "⏳ Mensagem ao médico: aguardando a confirmação do cuidador."
        : md?.status === "failed" ? "⚠️ Não consegui enviar a mensagem ao médico."
        : "Sem médico configurado: alguém da família precisa marcar.",
    );
  }
  return blocks(`${bold("Nolie")}`, `${who} contou algo que o agente registrou.`);
}

/** Mensagem ao medico/clinica: pede horarios e NAO leva dado de saude. */
export function buildDoctorMessage(elder: ElderRow, d: Doctor): string {
  return `Olá${d.name ? `, ${d.name}` : ""}! Aqui é o assistente Nolie, falando em nome da família de ${elder.name}. Gostaríamos de marcar uma consulta${d.specialty ? ` de ${d.specialty}` : ""}. Quais horários estão disponíveis? Pode responder a esta mensagem. Obrigado!`;
}

/** O que sera feito se o cuidador confirmar (usado na mensagem de conferencia e na pagina do link). */
export async function describePendingSteps(deps: Deps, ev: EventRow, elder: ElderRow): Promise<string[]> {
  const acts = (await deps.store.actionsOfEvent(ev.id)).filter((a) => a.status === "needs_confirmation" && a.kind !== "checker_request");
  return acts.map((a) => {
    if (a.kind === "message_doctor") {
      const d = (elder.doctors ?? []).find((x) => x.id === (a.params as { doctor_id?: string } | null)?.doctor_id);
      return d ? `enviar WhatsApp para ${d.name}: "${buildDoctorMessage(elder, d)}"` : "enviar mensagem ao médico";
    }
    return TOOLS[a.kind as keyof typeof TOOLS]?.label ?? a.kind;
  });
}

export async function sendToContacts(deps: Deps, elder: ElderRow, actionId: string, contacts: Array<{ name: string; phone: string }>, text: string): Promise<Array<{ name: string; status: string }>> {
  const res: Array<{ name: string; status: string }> = [];
  for (const c of contacts) {
    const oid = newId("msg");
    await deps.store.insertOutbox({ id: oid, elder_id: elder.id, action_id: actionId, to_name: c.name, to_phone: c.phone, text, status: "queued", created_at: iso(deps.now()) });
    let r: { ok: boolean; id?: string; error?: string };
    try {
      r = await deps.notifier.send({ name: c.name, phone: c.phone }, text, { elderId: elder.id });
    } catch (e) {
      r = { ok: false, error: String((e as Error).message ?? e) };
    }
    await deps.store.updateOutbox(oid, r.ok ? "sent" : "failed", r.id ?? null);
    res.push({ name: c.name, status: r.ok ? "sent" : "failed" });
  }
  return res;
}

// ---------- execucao ----------
/**
 * Mensagem de DUVIDA ao(s) cuidador(es). Remedio sem identificar: pergunta qual e (e leva o link para responder).
 * Exportada para o lembrete reaproveitar o mesmo texto.
 */
export function buildCheckerText(elderName: string, ev: EventRow, details: Record<string, unknown>, link: string, reminder = false, steps: string[] = []): string {
  const isMed = ev.type === "medication_out" || ev.type === "medication_missed";
  const who = bold(elderName);
  const says = `Ele disse: ${quote(ev.raw_quote)}`;
  if (isMed && !details.medication_name && !details.medication_spoken) {
    const what = ev.type === "medication_out" ? "o remédio acabou (ou precisa comprar)" : "esqueceu de tomar o remédio";
    const sug = details.medication_suggested ? plain(details.medication_suggested) : null;
    return blocks(
      reminder ? `⏳ ${bold("Nolie · ainda preciso da sua resposta")}` : `❓ ${bold("Nolie · qual remédio?")}`,
      reminder ? says : `${who} falou de remédio, mas não tenho certeza de qual.\n${says}`,
      `Entendi: ${what}.\n${sug ? `Ele falou ${bold(sug)}. É esse remédio?` : "Qual remédio é?"}`,
      `👉 ${bold("Responda aqui")} (escolha da lista ou digite o remédio):\n${link}`,
      italic("Enquanto você não responde, não avisei os demais nem busquei preços."),
    );
  }
  const label = TYPE_LABEL[ev.type] ?? ev.type;
  return blocks(
    reminder ? `⏳ ${bold("Nolie · ainda preciso da sua resposta")}`
      : ev.held ? `❓ ${bold("Nolie · preciso da sua conferência")}` : `❓ ${bold("Nolie · preciso da sua confirmação")}`,
    reminder ? says : `${ev.held ? `Não tenho certeza do que ${who} disse.` : `Há uma ação a fazer a partir do que ${who} disse.`}\n${says}`,
    `Entendi: ${bold(label)}${details.alias ? ` (${plain(details.alias)})` : ""}.`,
    steps.length ? [bold("Se você confirmar, eu vou:"), ...steps.map((x) => bullet(x))] : "",
    reminder ? italic("Nada foi enviado até alguém conferir.") : "",
    `👉 ${bold("Conferir aqui:")}\n${link}`,
  );
}

async function execute(deps: Deps, a: ActionRow): Promise<unknown> {
  const { store, now } = deps;
  const ev = (await store.getEvent(a.event_id)) as EventRow;
  const details = ev.details;
  const elder = (await store.getElder(a.elder_id))!;

  // A day and hour that could not be read when the phrase arrived (or a reader that has improved since) are read again from the
  // phrase now: this is what makes "Tentar de novo" worth pressing on a "Não consegui entender o dia e a hora" failure.
  let rereadWhen = false;
  if ((a.kind === "calendar" || a.kind === "google_calendar") && !details.when_iso) {
    const u = await store.getUtterance(ev.utterance_id);
    const w = resolveWhen(String(details.when_text ?? u?.transcript ?? ev.raw_quote), new Date(ev.occurred_at));
    if (w.iso) {
      Object.assign(details, { when_iso: w.iso, when_assumed: w.assumed });
      await store.setEventDetails(ev.id, { when_iso: w.iso, when_assumed: w.assumed });
      rereadWhen = true;
    }
  }

  switch (a.kind) {
    case "price_quote": {
      const drug = String(details.medication_name ?? "");
      if (!drug) throw new Error("medication_unknown"); // sem remedio identificado no cadastro, nao busca
      // precos e farmacias sao independentes: se um falha, o outro ainda vale
      // each search is timed on its own: the panel shows them as two lanes that finish at different moments
      const timed = async <T,>(p: Promise<T>): Promise<{ v: T; ms: number }> => { const t0 = Date.now(); const v = await p; return { v, ms: Date.now() - t0 }; };
      const t0 = Date.now();
      const [prT, phT] = await Promise.allSettled([
        timed(deps.prices.search({ drug, dose: (details.medication_dose as string | undefined) ?? null, city: elder.city ?? "" })),
        timed(deps.pharmacies.nearby({ address: elder.address ?? "", city: elder.city ?? "" })),
      ]);
      const pr = prT.status === "fulfilled" ? { status: "fulfilled" as const, value: prT.value.v } : prT;
      const ph = phT.status === "fulfilled" ? { status: "fulfilled" as const, value: phT.value.v } : phT;
      const msOf = (r: PromiseSettledResult<{ ms: number }>) => (r.status === "fulfilled" ? r.value.ms : Date.now() - t0);
      if (pr.status === "rejected" && ph.status === "rejected") throw new Error(`price_and_pharmacy_failed: ${String(pr.reason?.message ?? pr.reason)}`);
      return {
        ...(pr.status === "fulfilled" ? pr.value : { offers: [], price_error: String(pr.reason?.message ?? pr.reason) }),
        pharmacies: ph.status === "fulfilled" ? ph.value.pharmacies : [],
        pharmacies_source: ph.status === "fulfilled" ? ph.value.source : null,
        pharmacies_home: ph.status === "fulfilled" ? (ph.value.home ?? null) : null,
        ...(ph.status === "rejected" ? { pharmacies_error: String(ph.reason?.message ?? ph.reason) } : {}),
        prices_ms: msOf(prT), pharmacies_ms: msOf(phT),
      };
    }
    case "whatsapp": {
      const text = buildFamilyMessage(elder, ev, details, await store.actionsOfEvent(a.event_id), deps.cfg.baseUrl, (path) => deps.signLink?.(path, elder.id, "whatsapp") ?? path);
      const sent = await sendToContacts(deps, elder, a.id, await store.contactsOf(elder.id), text);
      if (sent.length === 0) throw new Error("no_contacts");
      if (sent.every((s) => s.status === "failed")) throw new Error("all_sends_failed");
      return { recipients: sent };
    }
    case "todo": {
      const toSchedule = ev.type === "appointment_to_schedule";
      const text = ev.type === "medication_out" ? `Comprar ${medLabel(details)}` : toSchedule ? "Marcar consulta médica" : `Marcar ${String(details.exam_text ?? "exame")}`;
      const kind = ev.type === "medication_out" ? "buy_medication" : toSchedule ? "schedule_appointment" : "schedule_exam";
      // "Acabou o da pressão" said twice is one purchase: an open task for the same thing is reused, not doubled.
      const open = (await store.todosOf(elder.id, 200)).find((t) => !t.done && t.kind === kind && t.text === text);
      if (open) return { todo_id: open.id, text, reused: true };
      const id = newId("todo");
      await store.insertTodo({ id, elder_id: elder.id, text, kind, source_event_id: ev.id, created_at: iso(now()) });
      return { todo_id: id, text };
    }
    case "reminder": {
      // amanha 09:00 (Sao Paulo)
      const sp = new Date(now().getTime() - 3 * 3600_000);
      const at = new Date(Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate() + 1, 9 + 3, 0, 0));
      const id = newId("rem");
      const what = ev.type === "appointment_to_schedule" ? "consulta médica" : String(details.exam_text ?? "exame");
      const text = `Marcar ${what} (${elder.name} comentou: "${ev.raw_quote}")`;
      await store.insertReminder({ id, elder_id: elder.id, text, remind_at: at.toISOString(), source_event_id: ev.id });
      return { reminder_id: id, remind_at: at.toISOString() };
    }
    case "calendar": {
      const when = String(details.when_iso ?? "");
      if (!when) throw new Error("no_datetime");
      const id = newId("appt");
      await store.insertAppointment({ id, elder_id: elder.id, title: ev.type === "exam_to_schedule" ? "Exame" : "Consulta", starts_at: when, source_event_id: ev.id, created_at: iso(now()) });
      // The plan had no Google step because the date was unknown then: now that it is known, add it (the worker runs it next).
      if (rereadWhen && (await resolveGoogle(deps, elder))) {
        await store.insertAction({ id: newId("act"), event_id: ev.id, elder_id: elder.id, kind: "google_calendar", status: "pending", payload: {}, execute_at: iso(now()), check_token: null, created_at: iso(now()), idempotency_key: `${ev.id}:google_calendar`, reason: "Dia e hora lidos de novo: criar também no Google Agenda.", stop_on_failure: false });
      }
      return { appointment_id: id, starts_at: when, label: shortWhen(when), ics: `${VOICE_PREFIX}/v1/appointments/${id}.ics` };
    }
    case "google_calendar": {
      const gr = await resolveGoogle(deps, elder);
      if (!gr) throw new Error("google_not_configured");
      const when = String(details.when_iso ?? "");
      if (!when) throw new Error("no_datetime");
      // Só título e horário: nada de sintoma, remédio ou citação vai para a agenda do Google.
      try {
        const g = await gr.client.createEvent({ calendarId: gr.calendarId, summary: `${ev.type === "exam_to_schedule" ? "Exame" : "Consulta"} - ${elder.name}`, startIso: when, description: "Criado pelo Nolie." });
        return { event_id: g.id, link: g.htmlLink };
      } catch (e) {
        if (gr.source === "oauth" && (e as { code?: string }).code === "invalid_grant") { // expirou/revogado: marca para reconectar, em vez de falhar em silencio toda vez
          await deps.store.markGoogleNeedsReconnect(elder.id, iso(now()));
          deps.googleCache.delete(elder.id);
          throw new Error("google_reconnect_needed");
        }
        throw e;
      }
    }
    case "message_doctor": {
      const d = (elder.doctors ?? []).find((x) => x.id === (a.params as { doctor_id?: string } | null)?.doctor_id);
      if (!d) throw new Error("doctor_not_found");
      const sent = await sendToContacts(deps, elder, a.id, [{ name: d.name, phone: d.phone }], buildDoctorMessage(elder, d));
      if (sent.every((s) => s.status === "failed")) throw new Error("send_failed");
      return { doctor: d.name, doctor_id: d.id };
    }
    case "checker_request": {
      const checkers = await store.checkersOf(elder.id); // todos os cuidadores recebem; o primeiro a responder vale
      if (!checkers.length) throw new Error("no_checker");
      const text = buildCheckerText(elder.name, ev, details, `${deps.cfg.baseUrl}${VOICE_PREFIX}/c/${a.check_token}`, false, await describePendingSteps(deps, ev, elder));
      const sent = await sendToContacts(deps, elder, a.id, checkers, text);
      if (sent.every((s) => s.status === "failed")) throw new Error("send_failed");
      return { sent_to: checkers.map((c) => c.name) };
    }
    default:
      throw new Error(`unknown_action_kind:${a.kind}`);
  }
}

async function runOne(deps: Deps, a: ActionRow): Promise<"ok" | "stop"> {
  await deps.store.bumpAttempts(a.id);
  await deps.store.markStarted(a.id);
  try {
    const result = await execute(deps, a);
    await deps.store.finishAction(a.id, "done", { result: result ?? {} });
    changed(deps, a.elder_id);
    return "ok";
  } catch (e) {
    await deps.store.finishAction(a.id, "failed", { error: String((e as Error).message ?? e) });
    changed(deps, a.elder_id);
    // passo marcado pelo agente como "se falhar, pare": cancela os seguintes do mesmo relato
    if (a.stop_on_failure) { await deps.store.cancelLaterActions(a.event_id, a.seq); return "stop"; }
    return "ok";
  }
}

/**
 * Executa as acoes vencidas. Concorrencia: cada EVENTO e um grupo; os grupos rodam em paralelo
 * (uma busca de preco lenta nao atrasa o WhatsApp de outro relato), e dentro do grupo a ordem e
 * mantida (preco antes do WhatsApp). Cada acao e "reivindicada" (pending -> running) de forma atomica
 * no banco antes de rodar: ticks simultaneos e ate varios processos (API + workers) nunca executam a
 * mesma acao duas vezes.
 */
/** Steps that tell people: they wait for the rest of the report and run in their order. */
const LAST_STEPS = new Set(["whatsapp", "message_doctor", "checker_request"]);

export async function runDueActions(deps: Deps): Promise<number> {
  const { store } = deps;
  const due = await store.findDueActions(iso(deps.now()));
  const groups = new Map<string, ActionRow[]>();
  for (const a of due) {
    if (!(await store.claimAction(a.id))) continue; // outro processo pegou
    (groups.get(a.event_id) ?? groups.set(a.event_id, []).get(a.event_id)!).push(a);
  }
  await Promise.all([...groups.values()].map(async (g) => {
    // The work of one report runs side by side (prices, pharmacies, task, agenda); what tells people runs last, with every
    // result in hand. A step the agent marked "stop if it fails" still cancels the messages.
    const work = g.filter((a) => !LAST_STEPS.has(a.kind));
    const last = g.filter((a) => LAST_STEPS.has(a.kind));
    const outcomes = await Promise.all(work.map((a) => runOne(deps, a)));
    if (outcomes.includes("stop")) { await store.cancelClaimed(last.map((x) => x.id)); return; }
    for (let i = 0; i < last.length; i++) {
      if ((await runOne(deps, last[i]!)) === "stop") { await store.cancelClaimed(last.slice(i + 1).map((x) => x.id)); break; } // o agente mandou parar
    }
  }));
  return [...groups.values()].reduce((n, g) => n + g.length, 0);
}

/** Na subida: acoes que ficaram "running" por uma queda do processo voltam para a fila. */
export function recoverStuckActions(deps: Deps, graceS = deps.cfg.stuckAfterS): Promise<number> {
  return deps.store.recoverStuckActions(new Date(deps.now().getTime() - graceS * 1000).toISOString());
}

/** Envia lembretes vencidos para o cuidador principal. */
export async function runDueReminders(deps: Deps): Promise<number> {
  const due = await deps.store.dueReminders(iso(deps.now()));
  let n = 0;
  for (const r of due) {
    if (!(await deps.store.claimReminder(r.id))) continue; // outro tick/processo ja pegou
    const elder = await deps.store.getElder(r.elder_id);
    if (!elder) continue;
    n++;
    await sendToContacts(deps, elder, r.id, (await deps.store.checkersOf(elder.id)).slice(0, 1), `Lembrete Nolie: ${r.text}`);
  }
  return n;
}

export async function retryAction(deps: Deps, id: string): Promise<boolean> {
  const a = await deps.store.failedAction(id);
  if (!a) return false;
  if (!(await deps.store.claimFailedAction(id))) return false;
  await runOne(deps, a);
  return true;
}

// ---------- confirmar / rejeitar ----------
/**
 * Certo (A no relogio, ou o cuidador pelo link): libera e executa as acoes agora.
 * Remedio ainda sem nome: so o CUIDADOR identifica (aceitando o que o idoso falou ou escolhendo/digitando);
 * o "Certo" do relogio nao libera, a duvida continua com o cuidador.
 */
export async function confirmEvent(deps: Deps, eventId: string, opts: { fromChecker?: boolean; wait?: boolean } = {}): Promise<boolean> {
  const { store } = deps;
  const ev = await store.getEvent(eventId);
  if (!ev || ev.status === "rejected") return false;
  if ((ev.type === "medication_out" || ev.type === "medication_missed") && !ev.details.medication_name && !ev.details.medication_spoken) {
    const sug = ev.details.medication_suggested;
    if (!opts.fromChecker || !sug) return true; // aguardando o cuidador dizer qual e o remedio
    await store.setEventDetails(eventId, { medication_name: String(sug), medication_source: "suggested" });
  }
  // "Certo" do idoso nao conclui o relato se ainda ha passo que so o CUIDADOR pode liberar (ex.: mensagem a medico)
  const waitingCaregiver = !opts.fromChecker && (await store.count("actions", { event_id: eventId, needs_caregiver: true, status: "needs_confirmation" })) > 0;
  if (!waitingCaregiver) {
    await store.setEventStatus(eventId, "confirmed", true);
    await store.cancelCheckerRequests(eventId);
  }
  await store.releaseEventActions(eventId, iso(deps.now()), !!opts.fromChecker);
  // wait=false (rotas HTTP): responde na hora; as acoes (busca de preco leva segundos) ficam por conta do worker.
  // Embutido: dispara em segundo plano agora. Externo: o worker pega no proximo ciclo (~1 s).
  if (opts.wait === false) {
    if (deps.cfg.workerMode === "embedded") setImmediate(() => runDueActions(deps).catch((e) => console.error("acoes:", (e as Error).message)));
  } else await runDueActions(deps);
  changed(deps, ev.elder_id);
  return true;
}

/** Corrigir / Nao / Ignorar: cancela as acoes ainda nao executadas. */
export async function rejectEvent(deps: Deps, eventId: string): Promise<boolean> {
  const { store } = deps;
  if (!(await store.setEventStatus(eventId, "rejected"))) return false;
  await store.cancelActionsOfEvent(eventId, ["pending", "needs_confirmation"]);
  const ev = await store.getEvent(eventId);
  if (ev) changed(deps, ev.elder_id);
  return true;
}
