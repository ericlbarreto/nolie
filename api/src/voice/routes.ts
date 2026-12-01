import type { FastifyInstance } from "fastify";
import { LAB_PREFIX, VOICE_PREFIX } from "./paths.js";
import { bearerAuthorizer } from "../routes/authorize.js";
import { z } from "zod";
import type { VoiceConfig as Config } from "./config.js";
import { IngestTextBody } from "./contract.js";
import { buildDeps } from "./deps.js";
import { MED_TYPES, medicationPatch } from "./check.js";
import { buildIcs } from "./ics.js";
import { makeIngest, runPendingAnalyses } from "./ingest.js";
import { SPEECH_VOCAB, normalizeTranscript } from "./text.js";
import { confirmEvent, describePendingSteps, rejectEvent, retryAction, type Deps } from "./engine.js";
import type { ExtractFn } from "./extract/index.js";
import { deepgramTranscriber, elevenlabsSpeaker, elevenlabsTranscriber, mockTranscriber, openaiTranscriber, type Notifier, type PharmacyProvider, type PriceProvider, type Speaker, type Transcriber } from "./providers.js";
import { newId, type Store } from "./store.js";
import { explainGoogleError, parseServiceAccount, testGoogleConnection, type ServiceAccount } from "./google.js";
import { resolveGoogle } from "./google-config.js";
import { challengeOf, newVerifier, type OAuthMode } from "./google-oauth.js";
import { randomBytes } from "node:crypto";
import { seal, unseal } from "./secrets.js";
import { appointmentChecklist, weeklySummary } from "./summary.js";

export interface VoiceRoutesOptions {
  cfg: Config;
  store: Store;
  now?: () => Date;
  notifier?: Notifier;
  prices?: PriceProvider;
  pharmacies?: PharmacyProvider;
  transcriber?: Transcriber;
  speaker?: Speaker | null;
  extractFn?: ExtractFn | null;
  planner?: import("./planner.js").Planner;
  google?: import("./google.js").GoogleCalendar | null;
  googleFactory?: (a: import("./google.js").ServiceAccount) => import("./google.js").GoogleCalendar;
  googleOAuth?: import("./google-oauth.js").GoogleOAuthApi | null;
  /** If set, protected routes need `Authorization: Bearer <token>` (the same DEMO_TOKEN as the incident routes). */
  demoToken?: string;
  /** Origins of the web app that may be sent back to after the Google sign-in (besides local paths). */
  returnOrigins?: string[];
  /** Called when something a caregiver can see changed for a person (the API publishes a live message). */
  notify?: (elderId: string) => void;
  /** Evaluator mode: signs the `.ics` links this module hands out (see `Deps.signLink`). */
  signLink?: (path: string, elderId: string, via?: "whatsapp") => string;
  /** Evaluator mode: the public `/health` answers only `{ ok: true, stt }` (the queue counts span every evaluator). */
  minimalHealth?: boolean;
  /** Evaluator mode: no server Google calendar for any elder, and the Google sign-in only in `app_calendar` mode (see `Deps.evaluatorMode`). */
  evaluatorMode?: boolean;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function registerVoiceRoutes(host: FastifyInstance, o: VoiceRoutesOptions): { deps: Deps; pipeline: ReturnType<typeof makeIngest> } {
  const { cfg, store } = o;
  const now = o.now ?? (() => new Date());
  const { deps, priceProviders, llm } = buildDeps({ cfg, store, now, notifier: o.notifier, prices: o.prices, pharmacies: o.pharmacies, extractFn: o.extractFn, planner: o.planner, google: o.google, googleFactory: o.googleFactory, googleOAuth: o.googleOAuth, notify: o.notify, signLink: o.signLink, evaluatorMode: o.evaluatorMode });
  const shadow: { name: string; t: Transcriber } | undefined =
    cfg.sttProvider === "deepgram" && cfg.elevenKey ? { name: "elevenlabs", t: elevenlabsTranscriber({ apiKey: cfg.elevenKey }) }
    : cfg.sttProvider === "elevenlabs" && cfg.deepgramKey ? { name: "deepgram", t: deepgramTranscriber({ apiKey: cfg.deepgramKey }) }
    : undefined;
  const transcriber: Transcriber =
    o.transcriber ??
    (cfg.sttProvider === "deepgram" && cfg.deepgramKey ? deepgramTranscriber({ apiKey: cfg.deepgramKey, model: cfg.sttModel })
      : cfg.sttProvider === "elevenlabs" && cfg.elevenKey ? elevenlabsTranscriber({ apiKey: cfg.elevenKey, model: cfg.sttModel })
      : cfg.sttProvider === "openai" && cfg.openaiKey ? openaiTranscriber({ apiKey: cfg.openaiKey, model: cfg.sttModel })
      : mockTranscriber);
  const speaker: Speaker | null = o.speaker !== undefined ? o.speaker : cfg.elevenKey && cfg.elevenVoiceId ? elevenlabsSpeaker({ apiKey: cfg.elevenKey, voiceId: cfg.elevenVoiceId }) : null;
  const pipeline = makeIngest(deps);
  /** Worker embutido: dispara a analise na hora (sem esperar o proximo tick). No modo external, quem analisa e o worker. */
  const kick = () => { if (cfg.workerMode === "embedded") setImmediate(() => runPendingAnalyses(deps).catch((e) => console.error("analise:", (e as Error).message))); };

  const authorized = bearerAuthorizer(o.demoToken);
  /** Reached without a token: the caregiver link pages and decisions (they carry their own one-time token), and the Google redirect (protected by `state`). */
  const isPublic = (path: string) => /^\/(c\/|v1\/check\/|oauth\/|health$)/.test(path);

  host.register(async (app) => {
  app.addHook("onRequest", async (req, reply) => {
    if (req.method === "OPTIONS") return;
    const path = (req.url.split("?")[0] ?? "").slice(VOICE_PREFIX.length);
    if (isPublic(path) || authorized(req)) return;
    return reply.code(401).send({ error: "unauthorized" });
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof z.ZodError) return reply.code(400).send({ error: "invalid_request", issues: err.issues });
    const code = err.statusCode ?? 500;
    if (code === 500) console.error("erro interno:", err.message);
    reply.code(code).send({ error: code === 500 ? "internal_error" : err.message });
  });

  // `stt` is only the provider's name, the same for everyone: the phone needs it to listen with the browser when it is "mock".
  app.get("/health", async () => o.minimalHealth ? { ok: true, stt: cfg.sttProvider } : ({
    ok: true,
    database: (await store.ping()) ? `mongodb (${cfg.mongoUri ? "URI configurada" : "local efêmero"})` : "mongodb INDISPONÍVEL",
    stt: cfg.sttProvider,
    extractor: llm ? "llm" : "rules",
    prices: priceProviders.length ? (cfg.priceSearch === "auto" ? "web (anthropic)" : cfg.priceSearch) : "demo",
    pharmacies: cfg.osm ? "openstreetmap" : "demo",
    tts: speaker ? "elevenlabs" : "off",
    worker: cfg.workerMode,
    queue: { analysis_pending: await store.count("utterances", { analysis_status: "pending" }), pending: await store.count("actions", { status: "pending" }), running: await store.count("actions", { status: "running" }), held: await store.count("actions", { status: "needs_confirmation" }) },
    commit_window_s: cfg.commitWindowS,
    dev_tools: cfg.devTools,
  }));

  // ---------- ingestao ----------
  // mode=sync (padrao): guarda, analisa e devolve o ack na mesma resposta.
  // mode=async: so guarda a frase (202) e o worker analisa e age; o cliente consulta GET /v1/utterances/:id.
  app.post<{ Querystring: { mode?: string } }>("/v1/ingest/text", async (req, reply) => {
    const b = IngestTextBody.parse(req.body);
    const input = { elderId: b.elder_id, source: b.source, trigger: b.trigger, recordedAt: b.recorded_at, transcript: b.text, correctsUtteranceId: b.corrects_utterance_id };
    if (req.query.mode === "async") { const r = await pipeline.ingestAsync(input); kick(); return reply.code(202).send(r); }
    return pipeline.ingest(input);
  });

  // The audio is the request body (Content-Type: audio/*), so the module needs no multipart plugin; the other fields go in the query string.
  app.addContentTypeParser(/^audio\//, { parseAs: "buffer", bodyLimit: 5 * 1024 * 1024 }, (_req, body, done) => done(null, body));
  app.post<{ Querystring: Record<string, string | undefined> }>("/v1/ingest/audio", async (req, reply) => {
    const fields = req.query;
    const audio = Buffer.isBuffer(req.body) ? req.body : null;
    const mime = String(req.headers["content-type"] ?? "audio/wav").split(";")[0]!.trim();
    if (!audio || audio.length === 0) return reply.code(400).send({ error: "audio_required" });
    const elderId = z.string().min(1).parse(fields.elder_id);
    if (!(await store.getElder(elderId))) return reply.code(404).send({ error: "elder_not_found" });
    // the days of the week come first: the recogniser only takes the first few terms
    const hints = [...SPEECH_VOCAB.slice(0, 7), ...(await store.medsOf(elderId)).flatMap((m) => [m.name, m.alias, ...(m.purpose ? m.purpose.split(",").map((p) => p.trim()).filter(Boolean) : [])]), ...SPEECH_VOCAB.slice(7)];
    let transcript: string;
    const t0 = performance.now();
    try {
      transcript = await transcriber.transcribe(audio, { hints, mime, mockText: cfg.sttProvider === "mock" ? fields.mock_transcript : undefined });
    } catch (e) {
      return reply.code(502).send({ error: "transcription_failed", detail: String((e as Error).message ?? e) });
    }
    transcript = normalizeTranscript(transcript);
    if (cfg.sttCompare && shadow) {
      // text only, in the background: what the other recogniser heard, to choose between them with real speech
      void shadow.t.transcribe(audio, { hints, mime }).then(
        (other) => console.log(`stt compare: ${cfg.sttProvider}="${transcript}" | ${shadow.name}="${normalizeTranscript(other)}"`),
        (e) => console.log(`stt compare: ${shadow.name} failed (${String((e as Error).message ?? e).slice(0, 60)})`),
      );
    }
    const sttMs = Math.round(performance.now() - t0);
    const input = {
      elderId, source: fields.source ?? "watch", trigger: fields.trigger === "fall_check" ? "fall_check" : "button",
      recordedAt: fields.recorded_at, transcript, correctsUtteranceId: fields.corrects_utterance_id,
    };
    const meta = { stt_ms: sttMs, stt_provider: cfg.sttProvider };
    if (req.query.mode === "async") { const r = await pipeline.ingestAsync(input); kick(); return reply.code(202).send({ ...r, meta }); }
    const res = await pipeline.ingest(input);
    return { ...res, meta: { ...res.meta, ...meta } };
  });

  /** Estado de uma fala: pending/running (analisando) -> done (com o resultado e o ack) | failed. */
  app.get<{ Params: { id: string } }>("/v1/utterances/:id", async (req, reply) => {
    const u = await store.getUtterance(req.params.id);
    if (!u) return reply.code(404).send({ error: "utterance_not_found" });
    return { id: u.id, status: u.analysis_status, transcript: u.transcript, result: u.result ?? null, error: u.error ?? null };
  });

  /** What was heard, newest first, including phrases that produced nothing (the lab page `/voice-lab/transcripts` polls this). */
  app.get<{ Params: { id: string }; Querystring: { limit?: string } }>("/v1/elders/:id/utterances", async (req) => {
    const limit = Math.min(Math.max(parseInt(req.query.limit ?? "30", 10) || 30, 1), 100);
    const rowsOf = await store.utterancesOf(req.params.id, limit);
    return rowsOf.map((u) => {
      const r = (u.result ?? null) as { ack?: { title?: string; subtitle?: string }; events?: unknown[] } | null;
      return { id: u.id, at: u.created_at, source: u.source, trigger: u.trigger, transcript: u.transcript, status: u.analysis_status, ack: r?.ack ?? null, events: Array.isArray(r?.events) ? r!.events!.length : 0, error: u.error ?? null };
    });
  });

  // ---------- eventos e acoes ----------
  const eventsWithActions = async (elderId: string, limit: number) => {
    const evs = await store.eventsOf(elderId, limit);
    const acts = await store.actionsOfEvents(evs.map((e) => e.id)); // 1 consulta para todos os eventos
    const byEvent = new Map<string, typeof acts>();
    for (const a of acts) (byEvent.get(a.event_id) ?? byEvent.set(a.event_id, []).get(a.event_id)!).push(a);
    return evs.map((r) => ({
      id: r.id, type: r.type, raw_quote: r.raw_quote, confidence: r.confidence, urgent: r.urgent, status: r.status,
      occurred_at: r.occurred_at, details: r.details, plan: r.plan ?? null,
      actions: (byEvent.get(r.id) ?? []).map((a) => ({
        id: a.id, kind: a.kind, status: a.status, execute_at: a.execute_at, error: a.error, result: a.result ?? null, reason: a.reason ?? null, needs_caregiver: !!a.needs_caregiver,
        check_url: a.check_token ? `${cfg.baseUrl}${VOICE_PREFIX}/c/${a.check_token}` : undefined,
      })),
    }));
  };

  app.get<{ Params: { id: string }; Querystring: { from?: string; to?: string; type?: string; urgent?: string } }>("/v1/elders/:id/events", async (req) => {
    const { from, to, type, urgent } = req.query;
    const evs = (await eventsWithActions(req.params.id, 300)).filter((r) => (!from || r.occurred_at >= from) && (!to || r.occurred_at <= to) && (!type || r.type === type) && (!urgent || r.urgent));
    return evs;
  });

  app.post<{ Params: { id: string } }>("/v1/events/:id/confirm", async (req, reply) => {
    if (!(await confirmEvent(deps, req.params.id, { wait: false }))) return reply.code(404).send({ error: "event_not_found" });
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/v1/events/:id/reject", async (req, reply) => {
    if (!(await rejectEvent(deps, req.params.id))) return reply.code(404).send({ error: "event_not_found" });
    return { ok: true };
  });

  // ?ids=a,b,c devolve so essas acoes (1 consulta); sem ids, as 200 mais recentes.
  app.get<{ Params: { id: string }; Querystring: { status?: string; ids?: string } }>("/v1/elders/:id/actions", async (req) => {
    const ids = req.query.ids ? req.query.ids.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 50) : null;
    const list = ids ? await store.actionsByIds(req.params.id, ids) : await store.actionsOfElder(req.params.id, 200);
    return list.filter((r) => !req.query.status || r.status === req.query.status).map((r) => ({ ...r, check_token: undefined, seq: undefined }));
  });
  app.post<{ Params: { id: string } }>("/v1/actions/:id/retry", async (req, reply) => {
    if (!(await retryAction(deps, req.params.id))) return reply.code(404).send({ error: "no_failed_action" });
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/v1/actions/:id/cancel", async (req, reply) =>
    (await store.cancelAction(req.params.id, ["pending", "needs_confirmation"])) ? { ok: true } : reply.code(404).send({ error: "not_cancellable" }));

  // ---------- cadastros ----------
  app.get<{ Params: { id: string } }>("/v1/elders/:id/medications", async (req) => store.medsOf(req.params.id));
  app.post<{ Params: { id: string } }>("/v1/elders/:id/medications", async (req) => {
    const b = z.object({ alias: z.string().min(1), name: z.string().min(1), dose: z.string().optional(), purpose: z.string().max(80).optional() }).parse(req.body);
    const id = newId("md");
    await store.insertMed({ id, elder_id: req.params.id, alias: b.alias, name: b.name, dose: b.dose ?? null, purpose: b.purpose ?? null, stock_status: "ok" });
    return { id, ...b };
  });
  app.get<{ Params: { id: string } }>("/v1/elders/:id/contacts", async (req) => store.contactsOf(req.params.id));
  app.post<{ Params: { id: string } }>("/v1/elders/:id/contacts", async (req) => {
    const b = z.object({ name: z.string().min(1), phone: z.string().min(5), role: z.enum(["dependent", "companion"]).default("dependent"), is_checker: z.boolean().default(false), checker_order: z.number().int().default(0) }).parse(req.body);
    const id = newId("ct");
    await store.insertContact({ id, elder_id: req.params.id, ...b });
    return { id, ...b };
  });
  app.get<{ Params: { id: string } }>("/v1/elders/:id/appointments", async (req) => store.appointmentsOf(req.params.id));
  app.get<{ Params: { id: string } }>("/v1/elders/:id/todos", async (req) => store.todosOf(req.params.id));
  app.get<{ Params: { id: string } }>("/v1/elders/:id/reminders", async (req) => store.remindersOf(req.params.id));
  /** Previa das mensagens de WhatsApp (o que foi enviado ou seria enviado). */
  app.get<{ Params: { id: string } }>("/v1/elders/:id/outbox", async (req) => store.outboxOf(req.params.id));

  app.get<{ Params: { id: string } }>("/v1/appointments/:id/checklist", async (req, reply) => (await appointmentChecklist(store, req.params.id)) ?? reply.code(404).send({ error: "not_found" }));
  app.get<{ Params: { file: string } }>("/v1/appointments/:file", async (req, reply) => {
    if (!req.params.file.endsWith(".ics")) return reply.code(404).send({ error: "not_found" });
    const ap = await store.getAppointment(req.params.file.slice(0, -4));
    if (!ap) return reply.code(404).send({ error: "not_found" });
    const elder = await store.getElder(ap.elder_id);
    reply.header("content-type", "text/calendar; charset=utf-8");
    return buildIcs({ uid: ap.id, title: `${ap.title} - ${elder?.name ?? ""}`.trim(), startIso: ap.starts_at, description: "Criado pela Nolie a partir do que foi dito.", now: now() });
  });

  app.get<{ Params: { id: string }; Querystring: { end?: string } }>("/v1/elders/:id/weekly-summary", async (req) => weeklySummary(store, req.params.id, req.query.end, now()));

  // ---------- conferencia por link (cuidador) ----------
  app.get<{ Params: { token: string } }>("/c/:token", async (req, reply) => {
    const a = await store.actionByToken(req.params.token);
    if (!a) return reply.code(404).type("text/html").send("<p>Link inválido ou expirado.</p>");
    const ev = (await store.getEvent(a.event_id))!;
    const t = esc(req.params.token);
    const needsMed = MED_TYPES.includes(ev.type) && !ev.details.medication_name;
    reply.type("text/html; charset=utf-8");
    const head = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Conferir</title>
<body style="font-family:system-ui;max-width:440px;margin:2rem auto;padding:0 1rem">`;
    const btn = (action: string, label: string) => `<form method=post action="${VOICE_PREFIX}/v1/check/${t}/${action}"><button style="font-size:1.1rem;width:100%;margin:.3rem 0;padding:.5rem">${label}</button></form>`;
    if (ev.status !== "pending") return `${head}<h2>Já respondido</h2><p>Situação: ${esc(ev.status)}.</p></body>`;
    if (needsMed) {
      const meds = await store.medsOf(ev.elder_id);
      const sug = ev.details.medication_suggested ? String(ev.details.medication_suggested) : "";
      return `${head}<h2>Qual remédio é?</h2><p>Ele disse:</p><blockquote>“${esc(ev.raw_quote)}”</blockquote>
<p>Entendi: <b>${ev.type === "medication_out" ? "o remédio acabou (ou precisa comprar)" : "esqueceu de tomar o remédio"}</b>.</p>${sug ? `<p>Ele falou “${esc(sug)}”.</p>` : ""}
<form id=f>
${meds.map((m) => `<label style="display:block;margin:.3rem 0"><input type=radio name=m value="${esc(m.id)}"> ${esc(m.alias)} — ${esc(m.name)} ${esc(m.dose ?? "")}</label>`).join("")}
<p style="margin:.8rem 0 .2rem"><b>ou digite o remédio:</b></p>
<input id=name maxlength=60 placeholder="Nome (ex.: Paracetamol)" value="${esc(sug)}" style="width:100%;padding:.5rem;margin:.2rem 0">
<input id=dose maxlength=30 placeholder="Dose (opcional, ex.: 500 mg)" style="width:100%;padding:.5rem;margin:.2rem 0">
<button style="font-size:1.1rem;width:100%;margin:.5rem 0;padding:.6rem;background:#4A2C82;color:#fff;border:0;border-radius:8px">Confirmar remédio</button></form>
<p id=out></p>${btn("reject", "Não é isso / Corrigir")}${btn("ignore", "Ignorar")}
<script>document.getElementById('f').onsubmit=async e=>{e.preventDefault();const m=document.querySelector('input[name=m]:checked');
const body={registry_id:m?m.value:undefined,name:document.getElementById('name').value||undefined,dose:document.getElementById('dose').value||undefined};
const r=await fetch('${VOICE_PREFIX}/v1/check/${t}/medication',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
document.getElementById('out').textContent=r.ok?'Pronto! Vou buscar os preços e avisar a família.':'Informe o remédio (escolha da lista ou digite).';};</script></body>`;
    }
    const elderRow = (await store.getElder(ev.elder_id))!;
    const steps = await describePendingSteps(deps, ev, elderRow);
    return `${head}<h2>Conferir o que foi dito</h2><p>Ele disse:</p><blockquote>“${esc(ev.raw_quote)}”</blockquote><p>Entendi: <b>${esc(ev.type)}</b></p>
${steps.length ? `<p><b>Se você confirmar, eu vou:</b></p><ul>${steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
<p>Situação: ${esc(ev.status)}</p>${btn("confirm", "Certo")}${btn("reject", "Corrigir / Não")}${btn("ignore", "Ignorar")}</body>`;
  });

  /** O cuidador diz qual e o remedio (da lista ou digitado) e confirma: so entao preco, WhatsApp e tarefa rodam. */
  app.post<{ Params: { token: string } }>("/v1/check/:token/medication", async (req, reply) => {
    const a = await store.actionByToken(req.params.token);
    if (!a) return reply.code(404).send({ error: "invalid_token" });
    const ev = await store.getEvent(a.event_id);
    if (!ev || ev.status !== "pending" || !MED_TYPES.includes(ev.type)) return reply.code(409).send({ error: "not_waiting_for_medication" });
    const b = z.object({ registry_id: z.string().optional(), name: z.string().max(60).optional(), dose: z.string().max(30).optional() }).parse(req.body);
    const patch = await medicationPatch(deps, ev, { medication_id: b.registry_id, medication_name: b.name, medication_dose: b.dose });
    if (!patch) return reply.code(400).send({ error: "medication_required" });
    // one winner, shared with the panel: the medicine is written only if the message is still pending
    if (!(await store.claimPendingEvent(ev.id, "confirmed", patch))) return reply.code(409).send({ error: "not_waiting" });
    try { await confirmEvent(deps, ev.id, { fromChecker: true, wait: false }); } catch (e) { await store.revertClaimedToPending(ev.id); throw e; }
    const done = (await store.getEvent(ev.id))!.details;
    return { ok: true, medication: done.medication_name, dose: done.medication_dose ?? null };
  });

  app.post<{ Params: { token: string; decision: string } }>("/v1/check/:token/:decision", async (req, reply) => {
    const a = await store.actionByToken(req.params.token);
    if (!a) return reply.code(404).send({ error: "invalid_token" });
    const d = req.params.decision;
    if (d !== "confirm" && d !== "reject" && d !== "ignore") return reply.code(400).send({ error: "invalid_decision" });
    reply.type("text/html; charset=utf-8");
    const lost = `<!doctype html><meta charset=utf-8><body style="font-family:system-ui;max-width:420px;margin:2rem auto"><h2>Já respondido</h2><p>Outra pessoa já respondeu a este recado.</p></body>`;
    const cur = await store.getEvent(a.event_id);
    // a medicine event with no medicine yet cannot be confirmed from here: confirmEvent leaves it waiting, as before
    const unnamed = d === "confirm" && !!cur && MED_TYPES.includes(cur.type) && !cur.details.medication_name && !cur.details.medication_suggested;
    if (unnamed) { await confirmEvent(deps, a.event_id, { fromChecker: true, wait: false }); return `<!doctype html><meta charset=utf-8><body style="font-family:system-ui;max-width:420px;margin:2rem auto"><h2>Pronto</h2><p>Resposta registrada: ${esc(d)}.</p></body>`; }
    if (!(await store.claimPendingEvent(a.event_id, d === "confirm" ? "confirmed" : "rejected"))) return lost;
    if (d === "confirm") { try { await confirmEvent(deps, a.event_id, { fromChecker: true, wait: false }); } catch (e) { await store.revertClaimedToPending(a.event_id); throw e; } }
    else await rejectEvent(deps, a.event_id);
    return `<!doctype html><meta charset=utf-8><body style="font-family:system-ui;max-width:420px;margin:2rem auto"><h2>Pronto</h2><p>Resposta registrada: ${esc(d)}.</p></body>`;
  });

  // ---------- configuracao do agente: o que ele PODE usar ----------
  app.get<{ Params: { id: string } }>("/v1/elders/:id/doctors", async (req) => (await store.getElder(req.params.id))?.doctors ?? []);
  app.post<{ Params: { id: string } }>("/v1/elders/:id/doctors", async (req, reply) => {
    if (!(await store.getElder(req.params.id))) return reply.code(404).send({ error: "elder_not_found" });
    const b = z.object({ name: z.string().min(1).max(80), specialty: z.string().max(40).optional(), phone: z.string().min(8).max(20) }).parse(req.body);
    const d = { id: newId("doc"), name: b.name.trim(), specialty: b.specialty?.trim() || null, phone: b.phone.replace(/[^\d+]/g, "") };
    await store.addDoctor(req.params.id, d);
    return d;
  });
  app.delete<{ Params: { id: string; doctorId: string } }>("/v1/elders/:id/doctors/:doctorId", async (req, reply) =>
    (await store.removeDoctor(req.params.id, req.params.doctorId)) ? { ok: true } : reply.code(404).send({ error: "doctor_not_found" }));
  /** autonomy.third_party=auto libera o envio automatico a medico/clinica (padrao: confirm). google_calendar_id escolhe a agenda do idoso. */
  app.put<{ Params: { id: string } }>("/v1/elders/:id/settings", async (req, reply) => {
    const elder = await store.getElder(req.params.id);
    if (!elder) return reply.code(404).send({ error: "elder_not_found" });
    const b = z.object({ autonomy: z.object({ family_messages: z.enum(["auto", "confirm"]).optional(), third_party: z.enum(["auto", "confirm"]).optional() }).optional(), google_calendar_id: z.string().max(200).nullable().optional() }).parse(req.body);
    const patch: Record<string, unknown> = {};
    if (b.autonomy) patch.autonomy = { family_messages: "auto", third_party: "confirm", ...(elder.autonomy ?? {}), ...b.autonomy };
    if (b.google_calendar_id !== undefined) patch.google_calendar_id = b.google_calendar_id;
    await store.updateElder(req.params.id, patch);
    return { ok: true };
  });

  // ---------- Google Agenda: configuracao pela tela ----------
  // A chave da conta de servico e enviada UMA vez, testada, e guardada CRIPTOGRAFADA (APP_SECRET). Nunca e devolvida.
  const GoogleBody = z.object({ service_account_json: z.string().max(20000).optional(), calendar_id: z.string().min(3).max(200).optional() });
  const googleStatus = async (elderId: string) => {
    const elder = await store.getElder(elderId);
    const rec = await store.getGoogleIntegration(elderId);
    const gr = elder ? await resolveGoogle(deps, elder) : null;
    return {
      configured: !!gr, source: gr?.source ?? null,
      calendar_id: gr?.calendarId ?? rec?.calendar_id ?? null,
      client_email: gr?.clientEmail ?? rec?.client_email ?? null,
      calendar_summary: rec?.calendar_summary ?? null, verified_at: rec?.verified_at ?? null,
      can_store: !!cfg.appSecret,
      saved_but_unreadable: !!rec && gr?.source !== "ui" && gr?.source !== "oauth", // salva no banco, mas sem APP_SECRET (ou com outro)
      // "Conectar com o Google" (OAuth)
      mode: gr?.source === "oauth" ? "oauth" : gr?.source === "ui" ? "service_account" : gr?.source === "env" ? "env" : rec?.mode === "oauth" && rec.needs_reconnect ? "oauth" : null,
      account_email: rec?.mode === "oauth" ? rec.account_email ?? null : null,
      oauth_mode: rec?.mode === "oauth" ? rec.oauth_mode ?? null : null,
      connected_at: rec?.mode === "oauth" ? rec.connected_at ?? null : null,
      needs_reconnect: rec?.mode === "oauth" && !!rec.needs_reconnect,
      oauth_available: !!deps.googleOAuth,
      redirect_uri: deps.googleOAuth?.redirectUri ?? `${cfg.baseUrl}${VOICE_PREFIX}/oauth/google/callback`,
    };
  };
  app.get<{ Params: { id: string } }>("/v1/elders/:id/integrations/google", async (req, reply) =>
    (await store.getElder(req.params.id)) ? googleStatus(req.params.id) : reply.code(404).send({ error: "elder_not_found" }));

  /** Testa a conexao (acha a agenda, cria e apaga um evento de teste). Sem salvar. Sem JSON, testa a credencial atual. */
  app.post<{ Params: { id: string } }>("/v1/elders/:id/integrations/google/test", async (req, reply) => {
    const elder = await store.getElder(req.params.id);
    if (!elder) return reply.code(404).send({ error: "elder_not_found" });
    const b = GoogleBody.parse(req.body ?? {});
    let account: ServiceAccount | null = null;
    let calendarId = b.calendar_id?.trim();
    let client;
    try {
      if (b.service_account_json) {
        account = parseServiceAccount(b.service_account_json);
        client = deps.googleFactory(account);
      } else {
        const gr = await resolveGoogle(deps, elder);
        if (!gr && (await store.getGoogleIntegration(elder.id))?.needs_reconnect) return reply.code(400).send({ ok: false, ...explainGoogleError({ code: "invalid_grant" }) });
        if (!gr) return reply.code(400).send({ ok: false, code: "not_configured", hint: "Cole a chave da conta de servico e o ID da agenda para testar." });
        client = gr.client;
        calendarId ??= gr.calendarId;
        account = { client_email: gr.clientEmail ?? "", private_key: "" };
      }
      if (!calendarId) return reply.code(400).send({ ok: false, code: "calendar_required", hint: "Informe o ID da agenda." });
      const r = await testGoogleConnection(client, calendarId, now);
      return { ok: true, ...r, client_email: account.client_email || null };
    } catch (e) {
      if ((e as { code?: string }).code === "invalid_grant") await store.markGoogleNeedsReconnect(elder.id, now().toISOString());
      return { ok: false, ...explainGoogleError(e, account?.client_email) };
    }
  });

  app.put<{ Params: { id: string } }>("/v1/elders/:id/integrations/google", async (req, reply) => {
    if (!(await store.getElder(req.params.id))) return reply.code(404).send({ error: "elder_not_found" });
    if (!cfg.appSecret) return reply.code(400).send({ ok: false, code: "app_secret_missing", hint: "Para guardar credenciais com seguranca, defina APP_SECRET no .env (gere com: openssl rand -base64 32) e reinicie. Ou configure GOOGLE_SERVICE_ACCOUNT_JSON e GOOGLE_CALENDAR_ID no .env." });
    const b = GoogleBody.parse(req.body ?? {});
    if (!b.service_account_json || !b.calendar_id) return reply.code(400).send({ ok: false, code: "fields_required", hint: "Informe a chave JSON da conta de servico e o ID da agenda." });
    let account: ServiceAccount;
    try { account = parseServiceAccount(b.service_account_json); } catch (e) { return reply.code(400).send({ ok: false, ...explainGoogleError(e) }); }
    const calendarId = b.calendar_id.trim();
    let tested;
    try { tested = await testGoogleConnection(deps.googleFactory(account), calendarId, now); } catch (e) { return reply.code(400).send({ ok: false, ...explainGoogleError(e, account.client_email) }); }
    const at = now().toISOString();
    await store.saveGoogleIntegration({ elder_id: req.params.id, sealed: seal(account, cfg.appSecret), calendar_id: calendarId, client_email: account.client_email, calendar_summary: tested.calendar_summary, verified_at: at, updated_at: at });
    deps.googleCache.delete(req.params.id);
    return { ok: true, ...(await googleStatus(req.params.id)) };
  });

  // ---------- "Conectar com o Google" (OAuth) ----------
  const DEFAULT_BACK = `${LAB_PREFIX}/conectar-google`;
  /** So caminhos locais (evita redirecionamento aberto). */
  const safeBack = (p?: string): string => {
    if (!p) return DEFAULT_BACK;
    if (/^\/[A-Za-z0-9\-_/]*$/.test(p) && !p.startsWith("//")) return p;
    try {
      const u = new URL(p);
      if (o.returnOrigins?.includes(u.origin)) return u.origin + u.pathname; // the web app
    } catch { /* not a URL */ }
    return DEFAULT_BACK;
  };

  /** Passo 1: o app gera o endereco de autorizacao do Google (com estado de uso unico e PKCE). A tela redireciona o usuario para ele. */
  app.post<{ Params: { id: string } }>("/v1/elders/:id/integrations/google/oauth/start", async (req, reply) => {
    if (!(await store.getElder(req.params.id))) return reply.code(404).send({ error: "elder_not_found" });
    if (!deps.googleOAuth) return reply.code(400).send({ ok: false, code: "oauth_not_configured", redirect_uri: `${cfg.baseUrl}${VOICE_PREFIX}/oauth/google/callback`, hint: "O app ainda não foi cadastrado no Google (uma vez, pelo desenvolvedor). Defina GOOGLE_OAUTH_CLIENT_ID e GOOGLE_OAUTH_CLIENT_SECRET no .env." });
    if (!cfg.appSecret) return reply.code(400).send({ ok: false, code: "app_secret_missing", hint: "Defina APP_SECRET no .env (npm run gen:secret) para guardar a autorização com segurança, e reinicie." });
    const b = z.object({ mode: z.enum(["app_calendar", "primary"]).default("app_calendar"), return_to: z.string().max(300).optional() }).parse(req.body ?? {});
    // Evaluator mode: a forwarded consent link must never give one evaluator write access to someone's main calendar.
    if (deps.evaluatorMode && b.mode !== "app_calendar") return reply.code(400).send({ ok: false, code: "mode_not_allowed", hint: "Neste modo de teste, a Nolie só cria uma agenda própria na sua conta Google." });
    const state = randomBytes(24).toString("base64url");
    const verifier = newVerifier();
    await store.saveOAuthState({ id: state, elder_id: req.params.id, verifier, mode: b.mode as OAuthMode, return_to: safeBack(b.return_to), created_at: now().toISOString() });
    return { ok: true, url: deps.googleOAuth.authUrl({ mode: b.mode as OAuthMode, state, challenge: challengeOf(verifier) }) };
  });

  /** Passo 2: o Google devolve o usuario aqui com um codigo. Trocamos por tokens, preparamos a agenda e voltamos para a tela. */
  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>("/oauth/google/callback", async (req, reply) => {
    const { code, state, error } = req.query;
    const st = state ? await store.consumeOAuthState(state, now().getTime()) : null; // uso unico + validade de 10 min
    if (!st || !deps.googleOAuth || !cfg.appSecret) return reply.code(400).type("text/html; charset=utf-8").send('<!doctype html><meta charset=utf-8><body style="font-family:system-ui;max-width:420px;margin:3rem auto"><h2>Link expirado ou inválido</h2><p>Volte ao Nolie e clique em “Conectar com o Google” de novo.</p><p><a href="' + LAB_PREFIX + '/conectar-google">Voltar</a></p></body>');
    const back = (q: string) => reply.redirect(`${st.return_to}?elder=${encodeURIComponent(st.elder_id)}&google=${q}`);
    if (error || !code) return back(error === "access_denied" ? "denied" : `error&code=${encodeURIComponent(error ?? "no_code")}`);
    try {
      const tokens = await deps.googleOAuth.exchange(code, st.verifier);
      if (!tokens.refresh_token) {
        console.error(`google oauth callback: no_refresh_token mode=${st.mode} granted="${tokens.scope ?? ""}"`);
        return back("error&code=no_refresh_token");
      }
      // o usuario pode desmarcar a permissao da agenda na tela do Google: confere o que ele REALMENTE concedeu
      const need = st.mode === "primary" ? "auth/calendar.events" : "auth/calendar.app.created";
      if (tokens.scope !== undefined && !tokens.scope.split(" ").some((s) => s.endsWith(need))) {
        console.error(`google oauth callback: missing_permission mode=${st.mode} need=${need} granted="${tokens.scope}" has_refresh=${!!tokens.refresh_token}`);
        return back("error&code=missing_permission");
      }
      const client = deps.googleOAuth.clientFor(tokens.refresh_token);
      let calendarId = "primary";
      let summary = "Agenda principal";
      if (st.mode === "app_calendar") {
        // reaproveita a agenda "Nolie" se esta mesma conta ja tinha uma (evita agendas duplicadas)
        const prev = await store.getGoogleIntegration(st.elder_id);
        let reused = false;
        if (prev?.mode === "oauth" && prev.oauth_mode === "app_calendar" && prev.account_email && prev.account_email === tokens.email) {
          try { summary = (await client.getCalendar(prev.calendar_id)).summary; calendarId = prev.calendar_id; reused = true; } catch { /* a agenda foi apagada: cria outra */ }
        }
        if (!reused) {
          if (!client.createCalendar) throw new Error("create_calendar_unsupported");
          const c = await client.createCalendar(`Nolie – ${(await store.getElder(st.elder_id))?.name ?? "Família"}`);
          calendarId = c.id; summary = c.summary;
        }
      } else {
        summary = (await client.getCalendar("primary")).summary;
      }
      await testGoogleConnection(client, calendarId, now); // cria e apaga um evento de teste: confirma que vai funcionar
      const at = now().toISOString();
      await store.saveGoogleIntegration({ elder_id: st.elder_id, sealed: seal({ refresh_token: tokens.refresh_token }, cfg.appSecret), calendar_id: calendarId, client_email: "", calendar_summary: summary, verified_at: at, updated_at: at, mode: "oauth", account_email: tokens.email ?? null, oauth_mode: st.mode, connected_at: at });
      deps.googleCache.delete(st.elder_id);
      return back("connected");
    } catch (e) {
      const m = String((e as Error).message ?? e);
      const code2 = (e as { code?: string }).code === "invalid_grant" ? "reauthorize" : explainGoogleError(e).code;
      console.error("google oauth callback:", m.slice(0, 120));
      return back(`error&code=${encodeURIComponent(code2)}`);
    }
  });

  app.delete<{ Params: { id: string } }>("/v1/elders/:id/integrations/google", async (req, reply) => {
    const rec = await store.getGoogleIntegration(req.params.id);
    if (rec?.mode === "oauth" && cfg.appSecret && deps.googleOAuth) {
      try { await deps.googleOAuth.revoke(unseal<{ refresh_token: string }>(rec.sealed, cfg.appSecret).refresh_token); } catch { /* ja inutilizavel */ } // revoga no Google tambem
    }
    const removed = await store.deleteGoogleIntegration(req.params.id);
    deps.googleCache.delete(req.params.id);
    return removed ? { ok: true } : reply.code(404).send({ error: "not_configured_here" });
  });

  // ---------- painel (agregado para a UI) ----------
  // Cache curto (1 s) por idoso: varios paineis abertos ou consultas seguidas dividem a mesma leitura.
  // Qualquer escrita feita por esta API invalida; escritas do worker aparecem em ate 1 s.
  const dashCache = new Map<string, { at: number; value: Promise<unknown> }>();
  const invalidate = (elderId?: string) => { if (elderId) dashCache.delete(elderId); else dashCache.clear(); };
  app.addHook("onResponse", async (req) => { if (req.method !== "GET" && req.url.startsWith(`${VOICE_PREFIX}/v1`)) invalidate(); });

  app.get<{ Params: { id: string } }>("/v1/elders/:id/dashboard", async (req, reply) => {
    const hit = dashCache.get(req.params.id);
    if (hit && Date.now() - hit.at < 1000) return hit.value;
    const value = buildDashboard(req.params.id);
    dashCache.set(req.params.id, { at: Date.now(), value });
    value.catch(() => dashCache.delete(req.params.id));
    const out = await value;
    if (!out) { dashCache.delete(req.params.id); return reply.code(404).send({ error: "elder_not_found" }); }
    return out;
  });

  async function buildDashboard(elderId: string) {
    const elder = await store.getElder(elderId);
    if (!elder) return null;
    const nowD = now();
    const spDay = (iso: string) => new Date(new Date(iso).getTime() - 3 * 3600_000).toISOString().slice(0, 10);
    const todaySp = spDay(nowD.toISOString());
    const evs = await eventsWithActions(elder.id, 80);
    const appts = await store.appointmentsFrom(elder.id, new Date(nowD.getTime() - 86400_000).toISOString());
    const gcal = await resolveGoogle(deps, elder);
    const [contacts, week, todos, outbox, checklist, reminders, meds] = await Promise.all([
      store.contactsOf(elder.id),
      weeklySummary(store, elder.id, undefined, nowD),
      store.todosOf(elder.id, 30),
      store.outboxOf(elder.id, 12),
      appts[0] ? appointmentChecklist(store, appts[0].id) : Promise.resolve(null),
      store.remindersOf(elder.id),
      store.medsOf(elder.id),
    ]);
    return {
      now: nowD.toISOString(),
      today: todaySp,
      elder: { id: elder.id, name: elder.name, age: elder.age ?? null, address: elder.address, city: elder.city },
      contacts: contacts.map((c) => ({ id: c.id, name: c.name, role: c.role, is_checker: c.is_checker })),
      events_today: evs.filter((e) => spDay(e.occurred_at) === todaySp),
      events_recent: evs,
      week,
      todos,
      outbox: outbox.map((m) => ({ id: m.id, to_name: m.to_name, text: m.text, status: m.status, created_at: m.created_at })),
      appointments: appts,
      next_checklist: checklist,
      reminders,
      medications: meds.map((m) => ({ alias: m.alias, name: m.name, dose: m.dose, stock_status: m.stock_status })),
      holds: evs.filter((e) => e.actions.some((a) => a.status === "needs_confirmation")),
      capabilities: {
        planner: cfg.planner === "agent" && cfg.anthropicKey ? "agent" : "rules",
        google_calendar: !!gcal, google_source: gcal?.source ?? null,
        doctors: (elder.doctors ?? []).map((d) => ({ id: d.id, name: d.name, specialty: d.specialty })),
        autonomy: elder.autonomy ?? { family_messages: "auto", third_party: "confirm" },
      },
    };
  }

  app.put<{ Params: { id: string } }>("/v1/elders/:id", async (req, reply) => {
    const b = z.object({ name: z.string().min(1).optional(), address: z.string().optional(), city: z.string().optional() }).parse(req.body);
    if (!(await store.getElder(req.params.id))) return reply.code(404).send({ error: "elder_not_found" });
    await store.updateElder(req.params.id, b);
    return { ok: true };
  });

  /** So em desenvolvimento: limpa os relatos do idoso para repetir a demo. */
  app.post("/v1/dev/reset", async (req, reply) => {
    if (!cfg.devTools) return reply.code(403).send({ error: "dev_tools_disabled" });
    const b = z.object({ elder_id: z.string() }).parse(req.body);
    await store.deleteElderData(b.elder_id);
    return { ok: true };
  });

  /** Voz sintetica (ElevenLabs): o simulador pode "falar" o ack. O Plus2 nao tem alto-falante. */
  app.post("/v1/tts", async (req, reply) => {
    if (!speaker) return reply.code(501).send({ error: "tts_not_configured" });
    const b = z.object({ text: z.string().min(1).max(300) }).parse(req.body);
    try {
      return reply.type("audio/mpeg").send(await speaker.speak(b.text, "mp3"));
    } catch (e) {
      return reply.code(502).send({ error: "tts_failed", detail: String((e as Error).message ?? e) });
    }
  });

  }, { prefix: VOICE_PREFIX });

  return { deps, pipeline };
}
