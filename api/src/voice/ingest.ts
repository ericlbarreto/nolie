import type { EventType, IngestResponse } from "./contract.js";
import { newId, type MedRow, type UtteranceRow } from "./store.js";
import { resolveWhen, shortWhen } from "./datetime.js";
import { buildToolBase, changed, planActions, rejectEvent, type Deps } from "./engine.js";
import { friendlyAlias, medMatches, norm, purposeMatches, quoteInTranscript, suggestMedName } from "./text.js";

export interface IngestInput {
  elderId: string;
  source: string;
  trigger: string;
  recordedAt?: string;
  transcript: string;
  correctsUtteranceId?: string;
}

const PART_PHRASE: Record<string, string> = {
  joelho: "no joelho", cabeca: "na cabeça", costas: "nas costas", barriga: "na barriga", perna: "na perna",
  braco: "no braço", ombro: "no ombro", pescoco: "no pescoço", estomago: "no estômago", garganta: "na garganta",
  coluna: "na coluna", quadril: "no quadril", pe: "no pé", mao: "na mão", dente: "no dente", ouvido: "no ouvido", olho: "no olho",
};

const ACTION_TYPES: EventType[] = ["medication_out", "medication_missed", "exam_to_schedule", "appointment", "appointment_to_schedule"];
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/**
 * A registered medicine counts only when the person SAID its name ("acabou a losartana"). Only the transcript is
 * read: the extractor sees the registry and could write a name the person never said. 2 or more = ambiguous.
 */
function resolveMed(meds: MedRow[], transcript: string): { med: MedRow | null; ambiguous: boolean } {
  const hay = norm(transcript);
  const found = meds.filter((m) => hay.includes(norm(m.name)));
  return { med: found.length === 1 ? (found[0] ?? null) : null, ambiguous: found.length > 1 };
}

/**
 * "Acabou o remédio da pressão": the person described the medicine without naming it. The family registers what
 * each medicine is for, so the one registered medicine for that purpose (or alias) is filled in, and his own words
 * are kept next to it. Only the event's own quote and medication text (if he said it) are read, never the whole transcript: a purpose
 * word elsewhere ("acabou o remédio. A dor voltou") must not pick a medicine. Two medicines that fit ("o da pressão e
 * o da diabetes", or two registered for "pressão") are ambiguous: held for a caregiver.
 */
function describedMed(meds: MedRow[], quote: string, medText: string | null | undefined, transcript: string): { med: MedRow | null; source: "purpose" | "alias"; text: string | null; ambiguous: boolean } {
  // The quote is already checked against the transcript; the medication text is written by the extractor (the LLM sees
  // the registry), so it counts only when he actually said it.
  const said = medText && quoteInTranscript(medText, transcript) ? medText : null;
  const texts = [quote, said ?? ""].map(norm).filter(Boolean);
  const found = meds.filter((m) => texts.some((t) => medMatches(m, t)));
  const one = found.length === 1 ? found[0]! : null;
  if (!one) return { med: null, source: "alias", text: null, ambiguous: found.length > 1 };
  const spoken = said?.trim();
  return {
    med: one,
    source: texts.some((t) => purposeMatches(one, t)) ? "purpose" : "alias",
    text: friendlyAlias(spoken && /\b(d[aeo]s?|pra|pro|para)\b/.test(norm(spoken)) ? spoken : one.alias),
    ambiguous: false,
  };
}

export interface ReceiveResult { utterance_id: string; transcript: string; status: "pending" | "done" }

/**
 * Duas fases:
 *  1. receive(): "escutar" = validar, normalizar e GUARDAR a frase (rapido; devolve na hora).
 *  2. analyze(): "analisar" = extrair, decidir, planejar acoes e montar o ack (trabalho do worker).
 * ingest() junta as duas, de forma sincrona, para clientes que querem o ack na mesma resposta.
 */
export function makeIngest(deps: Deps) {
  const { store, now } = deps;

  async function receive(input: IngestInput, status: "pending" | "running"): Promise<{ id: string; recordedAt: string }> {
    const elder = await store.getElder(input.elderId);
    if (!elder) throw Object.assign(new Error("elder_not_found"), { statusCode: 404 });
    const nowD = now();
    const parsed = input.recordedAt ? new Date(input.recordedAt) : null;
    const recordedAt = parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : nowD.toISOString(); // sempre ISO em UTC
    const id = newId("utt");
    await store.insertUtterance({
      id, elder_id: elder.id, source: input.source, trigger: input.trigger, recorded_at: recordedAt, transcript: input.transcript,
      corrects_utterance_id: input.correctsUtteranceId ?? null, created_at: nowD.toISOString(), analysis_status: status,
    });
    return { id, recordedAt };
  }

  /** Fase 2: analisa uma fala ja guardada. Idempotente por fala (o claim garante um unico executor). */
  async function analyze(u: UtteranceRow): Promise<IngestResponse> {
    const { cfg } = deps;
    const elder = (await store.getElder(u.elder_id))!;
    const nowD = now();
    const recordedAt = u.recorded_at;
    const base = { utterance_id: u.id, transcript: u.transcript, commit_in_seconds: cfg.commitWindowS };

    // Corrigir: invalida o que a fala anterior gerou
    if (u.corrects_utterance_id) {
      for (const p of await store.eventsOfUtterance(u.corrects_utterance_id)) await rejectEvent(deps, p.id);
    }
    if (!u.transcript.trim()) {
      return { ...base, events: [], actions: [], urgent: false, needs_confirmation: false, ack: { title: "Não entendi", subtitle: "Tente falar de novo." } };
    }

    const meds = await store.medsOf(elder.id);
    const t0 = performance.now();
    const { events: extracted, engine } = await deps.extract(u.transcript, { medications: meds.map((m) => ({ alias: m.alias, name: m.name, purpose: m.purpose ?? null })) });
    const extractMs = Math.round(performance.now() - t0);
    const checker = (await store.checkersOf(elder.id))[0]?.name ?? "a família";
    const toolBase = await buildToolBase(deps, elder); // o que o agente pode usar para este idoso

    const resEvents: IngestResponse["events"] = [];
    const resActions: IngestResponse["actions"] = [];
    let needsConfirmation = false;
    const acks: Array<{ title: string; subtitle: string }> = [];

    for (const e of extracted) {
      const details: Record<string, unknown> = {};
      for (const k of ["body_part", "severity_label", "symptom", "medication_text", "exam_text", "when_text", "specialty", "context"] as const) {
        if (e[k]) details[k] = e[k];
      }
      let hold = false;
      let ack = { title: "Anotei", subtitle: "Vai para o resumo da semana." };

      if (e.type === "medication_out" || e.type === "medication_missed") {
        const { med, ambiguous: twoNames } = resolveMed(meds, u.transcript);
        if (med) Object.assign(details, { medication_id: med.id, alias: med.alias, medication_name: med.name, medication_dose: med.dose });
        const byDesc = med ? null : describedMed(meds, e.raw_quote, e.medication_text, u.transcript);
        const described = byDesc?.text ?? null;
        const twoAliases = byDesc?.ambiguous ?? false;
        if (described) details.medication_spoken = described;
        if (byDesc?.med) {
          const m = byDesc.med;
          Object.assign(details, { medication_id: m.id, alias: m.alias, medication_name: m.name, medication_dose: m.dose, medication_source: byDesc.source });
        }
        const sug = med || described ? null : suggestMedName(e.medication_text);
        if (sug) details.medication_suggested = sug; // o que ele falou e nao esta no cadastro: o cuidador confirma pelo link
        // A clearly spoken name that is not in the registry is searched on the web as spoken (the caregiver can still correct it).
        // Held only when there is no name and no description, the medicine is ambiguous or the extraction is unsure.
        const ambiguous = twoNames || twoAliases;
        const spokenName = !med && !ambiguous && sug && e.confidence >= cfg.minConfidence ? sug : null;
        if (spokenName) Object.assign(details, { medication_name: spokenName, medication_source: "spoken" });
        hold = (!med && !described && !spokenName) || ambiguous || e.confidence < cfg.minConfidence;
        const label = med ? med.name : described ?? spokenName ?? "remédio";
        ack = e.type === "medication_out"
          ? hold ? (med ? { title: "Entendi: remédio acabou?", subtitle: "Não tenho certeza. Vou pedir para conferir." }
                        : sug ? { title: clip(`Entendi: ${sug}?`, 40), subtitle: `Vou perguntar para ${checker}.` }
                              : { title: "Entendi: remédio acabou?", subtitle: `Qual remédio? Vou perguntar para ${checker}.` })
                 : { title: clip(`Anotei: ${label} acabou`, 40), subtitle: `Vou avisar ${checker}.` }
          : hold ? { title: "Entendi: esqueceu a dose?", subtitle: med ? "Vou pedir para conferir." : `Qual remédio? Vou perguntar para ${checker}.` }
                 : { title: "Anotei: esqueceu o remédio", subtitle: `Vou avisar ${checker}.` };
      } else if (e.type === "exam_to_schedule") {
        hold = e.confidence < cfg.minConfidence;
        // "exame amanhã às 9h": with a day AND an hour the exam goes to the agenda; without them it stays a task and a reminder.
        const w = e.when_text ? resolveWhen(e.when_text, nowD) : { iso: null, assumed: false };
        const at = w.iso ? w : resolveWhen(u.transcript, nowD);
        if (at.iso) Object.assign(details, { when_iso: at.iso, when_assumed: at.assumed });
        ack = at.iso
          ? { title: clip(`Anotei: ${e.exam_text ?? "exame"} ${shortWhen(at.iso)}`, 40), subtitle: "Coloquei na agenda." }
          : { title: clip(`Anotei: ${e.exam_text ?? "exame"}`, 40), subtitle: `Vou lembrar ${checker} de marcar.` };
      } else if (e.type === "appointment_to_schedule") {
        hold = e.confidence < cfg.minConfidence;
        ack = hold ? { title: "Entendi: marcar consulta?", subtitle: "Vou pedir para conferir." } : { title: "Anotei: marcar consulta", subtitle: `Vou lembrar ${checker} de marcar.` };
      } else if (e.type === "appointment") {
        const w = resolveWhen(e.when_text ?? u.transcript, nowD);
        if (w.iso) Object.assign(details, { when_iso: w.iso, when_assumed: w.assumed });
        hold = !w.iso || e.confidence < cfg.minConfidence;
        ack = w.iso ? { title: `Anotei: consulta ${shortWhen(w.iso)}`, subtitle: "Coloquei na agenda." } : { title: "Entendi: consulta?", subtitle: "Qual dia e hora? Vou pedir para conferir." };
      } else if (e.type === "pain") {
        const part = e.body_part ? PART_PHRASE[norm(e.body_part)] ?? `em ${e.body_part}` : "";
        ack = { title: clip(`Anotei: dor ${part}`.trim(), 40), subtitle: "Vai para o resumo da semana." };
      } else if (e.type === "symptom") {
        ack = { title: clip(`Anotei: ${e.symptom ?? "sintoma"}`, 40), subtitle: "Vai para o resumo da semana." };
      } else if (e.type === "cough") {
        ack = { title: "Anotei: tosse", subtitle: "Vai para o resumo da semana." };
      } else if (e.type === "question_for_doctor") {
        ack = { title: "Anotei: pergunta ao médico", subtitle: "Vou guardar para a consulta." };
      } else if (e.type === "urgent") {
        ack = { title: "Parece urgente", subtitle: "Ligue 192 se precisar de ajuda." };
      }

      const evId = newId("evt");
      const isAction = ACTION_TYPES.includes(e.type);
      await store.insertEvent({
        id: evId, utterance_id: u.id, elder_id: elder.id, type: e.type, raw_quote: e.raw_quote, confidence: e.confidence,
        urgent: e.type === "urgent" || e.urgent, details, status: "pending", occurred_at: recordedAt, held: isAction && hold,
      });
      resEvents.push({ id: evId, type: e.type, raw_quote: e.raw_quote, confidence: e.confidence, urgent: e.type === "urgent" || e.urgent, status: "pending", details });

      // emergencia: nenhuma acao desta feature (so marca urgent para quem cuida da queda)
      if (isAction) {
        // O AGENTE decide os passos entre as ferramentas disponiveis; o codigo valida e aplica a politica de seguranca.
        // No price search only for a description with no registered medicine behind it. A held message with no medicine
        // keeps it: the caregiver names the medicine before it runs.
        const medicationNamed = !!details.medication_name || !details.medication_spoken;
        const plan = await deps.planner({ type: e.type, quote: e.raw_quote, confidence: e.confidence, hold, ctx: { ...toolBase, dateResolved: !!details.when_iso, medicationNamed } });
        await store.setEventPlan(evId, plan);
        const planned = await planActions(deps, { id: evId, elder_id: elder.id, type: e.type }, plan, hold, toolBase.autonomy);
        resActions.push(...planned.map((p) => ({ id: p.id, kind: p.kind, status: p.status as IngestResponse["actions"][number]["status"], execute_at: p.execute_at })));
        if (hold) needsConfirmation = true;
      }
      acks.push(ack);
    }

    const urgent = resEvents.some((e) => e.urgent);
    let ack = acks.find((_, i) => resEvents[i]?.urgent) ?? acks[0] ?? { title: "Ouvi, mas não vi o que anotar", subtitle: "Pode repetir?" };
    if (!urgent && acks.length > 1) ack = { ...ack, subtitle: clip(`${ack.subtitle} (+${acks.length - 1})`, 60) };
    return { ...base, events: resEvents, actions: resActions, urgent, needs_confirmation: needsConfirmation && !urgent, ack, meta: { engine, extract_ms: extractMs } };
  }

  /** Executa a analise de uma fala ja reivindicada e grava o resultado nela (done/failed). */
  async function analyzeAndStore(u: UtteranceRow): Promise<IngestResponse | null> {
    try {
      const res = await analyze(u);
      await store.finishAnalysis(u.id, "done", { result: res });
      changed(deps, u.elder_id);
      return res;
    } catch (e) {
      await store.finishAnalysis(u.id, "failed", { error: String((e as Error).message ?? e) });
      changed(deps, u.elder_id);
      return null;
    }
  }

  return {
    /** Sincrono: guarda e analisa na hora (compat). Devolve o ack na mesma resposta. */
    async ingest(input: IngestInput): Promise<IngestResponse> {
      const { id } = await receive(input, "running");
      const u = (await store.getUtterance(id))!;
      const res = await analyzeAndStore(u);
      if (!res) throw Object.assign(new Error("analysis_failed"), { statusCode: 500 });
      return res;
    },
    /** Assincrono: so guarda a frase. A analise e as acoes ficam por conta do worker. */
    async ingestAsync(input: IngestInput): Promise<ReceiveResult> {
      const { id } = await receive(input, "pending");
      changed(deps, input.elderId);
      return { utterance_id: id, transcript: input.transcript, status: "pending" };
    },
    analyzeAndStore,
  };
}

/**
 * Worker de analise: pega falas pendentes (atomico) e roda a analise, em paralelo (ate `max`).
 * Seguro com varios processos: cada fala tem um unico executor.
 */
export async function runPendingAnalyses(deps: Deps, max = 6): Promise<number> {
  const { analyzeAndStore } = makeIngest(deps);
  const jobs: Array<Promise<unknown>> = [];
  for (let i = 0; i < max; i++) {
    const u = await deps.store.claimNextAnalysis();
    if (!u) break;
    jobs.push(analyzeAndStore(u));
  }
  await Promise.all(jobs);
  return jobs.length;
}

export function recoverStuckAnalyses(deps: Deps, graceS = deps.cfg.stuckAfterS): Promise<number> {
  return deps.store.recoverStuckAnalyses(new Date(deps.now().getTime() - graceS * 1000).toISOString());
}
