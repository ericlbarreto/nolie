import { afterAll, beforeAll,  expect, it } from "vitest";
import { loadVoiceConfig as loadConfig } from "../../src/voice/config.js";
import { buildDeps } from "../../src/voice/deps.js";
import { confirmEvent, runDueActions } from "../../src/voice/engine.js";
import { recoverStuckAnalyses, runPendingAnalyses } from "../../src/voice/ingest.js";
import type { Notifier } from "../../src/voice/providers.js";
import { DEMO_ELDER_ID } from "../../src/voice/store.js";
import { buildVoiceApp as buildApp, all, one, settle, useMongo, suite } from "./harness.js";

const h = useMongo();
beforeAll(() => h.start(), 180_000);
afterAll(() => h.stop());

async function setup(extra: Record<string, string> = {}) {
  let clock = new Date("2026-11-15T17:00:00Z");
  const store = await h.fresh();
  const sent: Array<{ to: string; text: string }> = [];
  const notifier: Notifier = { async send(to, text) { sent.push({ to: to.name, text }); return { ok: true }; } };
  const { app, deps } = buildApp({ cfg: loadConfig({ OSM: "0", ...extra }), store, now: () => clock, notifier });
  const post = (text: string, q = "", more: Record<string, unknown> = {}) => app.inject({ method: "POST", url: `/api/voice/v1/ingest/text${q}`, payload: { elder_id: DEMO_ELDER_ID, text, ...more } });
  const get = (id: string) => app.inject({ method: "GET", url: `/api/voice/v1/utterances/${id}` }).then((r) => r.json());
  return { app, deps, store, sent, post, get, adv: (s: number) => { clock = new Date(clock.getTime() + s * 1000); } };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

suite("pipeline em duas fases: escutar (rapido) e analisar (a parte)", () => {
  it("mode=async responde 202 so com a frase guardada; a analise acontece depois, no worker embutido", async () => {
    const { post, get, store } = await setup();
    const r = await post("A Losartana tá acabando.", "?mode=async");
    expect(r.statusCode).toBe(202);
    const b = r.json();
    expect(b).toMatchObject({ transcript: "A Losartana tá acabando.", status: "pending" });
    expect(b.events).toBeUndefined(); // ainda nao analisou: nada de eventos/ack na resposta
    await wait(400); // o worker embutido e disparado em seguida
    const u = await get(b.utterance_id);
    expect(u.status).toBe("done");
    expect(u.result.ack.title).toBe("Anotei: Losartana acabou");
    expect(u.result.actions.map((a: any) => a.kind)).toEqual(["price_quote", "todo", "whatsapp"]);
    expect(await store.count("events")).toBe(1);
  });

  it("WORKER=external: a API NAO analisa; a fala fica pendente ate um worker rodar", async () => {
    const { post, get, deps, store } = await setup({ WORKER: "external" });
    const b = (await post("Tô com dor no joelho.", "?mode=async")).json();
    await wait(300);
    expect((await get(b.utterance_id)).status).toBe("pending"); // ninguem analisou
    expect(await store.count("events")).toBe(0);
    expect(await runPendingAnalyses(deps)).toBe(1); // o worker pega
    expect((await get(b.utterance_id)).status).toBe("done");
    expect(await store.count("events")).toBe(1);
  });

  it("dois workers disputando as mesmas falas: cada fala e analisada UMA vez", async () => {
    const { post, deps, store } = await setup({ WORKER: "external" });
    const store2 = await h.second(store);
    const { deps: deps2 } = buildDeps({ cfg: deps.cfg, store: store2, now: deps.now });
    for (let i = 0; i < 6; i++) await post("Tô com dor no joelho.", "?mode=async");
    const [a, b] = await Promise.all([runPendingAnalyses(deps, 6), runPendingAnalyses(deps2, 6)]);
    expect(a + b).toBe(6);
    expect(await store.count("events")).toBe(6); // 6 falas, 6 eventos, nunca 12
    expect(await store.count("utterances", { analysis_status: "done" })).toBe(6);
  });

  it("a fala que CORRIGE outra espera a analise da corrigida terminar", async () => {
    const { post, deps, store } = await setup({ WORKER: "external" });
    const a = (await post("A Losartana tá acabando.", "?mode=async")).json();
    const c = (await post("Esqueci de tomar o remédio da pressão.", "?mode=async", { corrects_utterance_id: a.utterance_id })).json();
    const first = (await store.claimNextAnalysis())!; // pega A e deixa "em andamento"
    expect(first.id).toBe(a.utterance_id);
    expect(await store.claimNextAnalysis()).toBeUndefined(); // C espera: A ainda esta rodando
    await store.finishAnalysis(a.utterance_id, "done", {});
    const second = (await store.claimNextAnalysis())!;
    expect(second.id).toBe(c.utterance_id);
    void deps;
  });

  it("analise presa em 'running' por queda do processo volta para a fila (sem roubar de worker vivo)", async () => {
    const { post, deps, store, adv } = await setup({ WORKER: "external" });
    const b = (await post("Tô com dor no joelho.", "?mode=async")).json();
    await store.claimNextAnalysis();
    await store.db.collection("voice_utterances").updateOne({ _id: b.utterance_id as never }, { $set: { analysis_started_at: new Date(deps.now().getTime() - 10_000).toISOString() } });
    expect(await recoverStuckAnalyses(deps)).toBe(0); // 10 s < 120 s
    adv(0);
    await store.db.collection("voice_utterances").updateOne({ _id: b.utterance_id as never }, { $set: { analysis_started_at: new Date(deps.now().getTime() - 600_000).toISOString() } });
    expect(await recoverStuckAnalyses(deps)).toBe(1);
    expect(await runPendingAnalyses(deps)).toBe(1);
  });

  it("frase vazia no async vira 'Nao entendi' sem eventos", async () => {
    const { post, get } = await setup();
    const b = (await post("   ", "?mode=async")).json();
    await wait(300);
    const u = await get(b.utterance_id);
    expect(u.status).toBe("done");
    expect(u.result.ack.title).toBe("Não entendi");
    expect(u.result.events).toEqual([]);
  });

  it("fala inexistente => 404", async () => {
    const { get } = await setup();
    expect((await get("utt_nao_existe")).error).toBe("utterance_not_found");
  });

  it("o modo sincrono continua igual (ack na mesma resposta)", async () => {
    const { post } = await setup();
    const r = await post("Tô com dor no joelho de novo.");
    expect(r.statusCode).toBe(200);
    expect(r.json().ack.title).toBe("Anotei: dor no joelho");
  });
});

suite("consulta para marcar (sem data)", () => {
  it('"eu esqueci de marcar meu médico" vira tarefa + lembrete, sem inventar data', async () => {
    const { post, deps, adv, store, sent } = await setup();
    const b = (await post("eu esqueci de marcar meu médico")).json();
    expect(b.events.map((e: any) => e.type)).toEqual(["appointment_to_schedule"]);
    expect(b.ack).toEqual({ title: "Anotei: marcar consulta", subtitle: "Vou lembrar Maria de marcar." });
    expect(b.actions.map((a: any) => a.kind)).toEqual(["todo", "reminder", "whatsapp"]); // sem medico configurado: so o aviso a familia
    adv(11); await runDueActions(deps);
    const todo = (await one(store, "todo_items"))!;
    expect(todo).toMatchObject({ text: "Marcar consulta médica", kind: "schedule_appointment" });
    expect((await one(store, "reminders"))!.text).toContain("Marcar consulta médica");
    expect(sent).toHaveLength(3); // aviso a familia: tarefa, lembrete e "sem medico configurado"
    expect(sent[0]!.text).toContain("Sem médico configurado: alguém da família precisa marcar.");
    expect(await store.count("appointments")).toBe(0); // nada na agenda sem data
  });
});

suite("falas ainda nao conferidas nao entram no resumo", () => {
  it("evento retido fica fora da contagem ate o cuidador confirmar", async () => {
    const { app, post, deps } = await setup();
    const held = (await post("Minha consulta é na quinta.")).json(); // sem hora: retida
    expect(held.needs_confirmation).toBe(true);
    await post("Tô com dor no joelho.");
    const week = () => app.inject({ method: "GET", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/weekly-summary?end=2026-11-15` }).then((r) => r.json());
    expect((await week()).text).toBe("Semana de 09/11 a 15/11: 1 relato de dor (joelho 1).");
    await confirmEvent(deps, held.events[0].id);
    expect((await week()).text).toContain("1 consulta registrada");
  });
  it("o painel ainda mostra a fala retida (com baixa confianca) para o cuidador conferir", async () => {
    const { app, post } = await setup();
    await post("Minha consulta é na quinta.");
    const d = (await app.inject({ method: "GET", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/dashboard` })).json();
    expect(d.events_today.length).toBe(1);
    expect(d.holds.length).toBe(1);
    expect((await all(await h.fresh(false), "events")).length).toBe(0);
  });
});

suite("remedio: o apelido casa pelas palavras-chave (caso real: 'remedio DE pressao' x apelido 'o DA pressao')", () => {
  it('"o remédio de pressão tá acabando" NAO fica retido e vira a Losartana do cadastro, com as palavras dele', async () => {
    const { post } = await setup();
    const b = (await post("o remédio de pressão tá acabando")).json();
    expect(b.needs_confirmation).toBe(false);
    expect(b.events[0].details.medication_name).toBe("Losartana");
    expect(b.events[0].details.medication_source).toBe("purpose");
    expect(b.events[0].details.medication_spoken).toBe("remédio da pressão");
    // com o remedio do cadastro ha o que buscar preco
    expect(b.actions.map((a: any) => a.kind)).toEqual(["price_quote", "todo", "whatsapp"]);
    expect(b.ack.title).toBe("Anotei: remédio da pressão acabou");
  });
  it("outras formas de dizer", async () => {
    const { post } = await setup();
    for (const t of ["acabou meu remédio pra pressão", "o remédio da diabetes acabou", "a Losartana tá acabando"]) {
      const b = (await post(t)).json();
      expect(b.needs_confirmation, t).toBe(false);
    }
  });
  it("sem dizer qual (generico) ou remedio fora do cadastro => retem para conferir", async () => {
    const { post } = await setup();
    expect((await post("o remédio tá acabando")).json().needs_confirmation).toBe(true);
    expect((await post("acabou o remédio do coração")).json().needs_confirmation).toBe(true);
    expect((await post("tu esqueceu de tomar o remédio hoje pai")).json().needs_confirmation).toBe(true);
  });
  it("dois remedios na mesma fala => ambiguo => retem", async () => {
    const { post } = await setup();
    expect((await post("acabou o remédio da pressão e o da diabetes")).json().needs_confirmation).toBe(true);
  });
});

import { normalizeTranscript, suggestMedName } from "../../src/voice/text.js";
import { runDueActions as runActions } from "../../src/voice/engine.js";
import type { PriceProvider } from "../../src/voice/providers.js";

suite("normalizeTranscript: dias da semana como o transcritor os junta", () => {
  it("quartafeira / quarta feira / Quarta - feira => quarta-feira", () => {
    expect(normalizeTranscript("na quartafeira às três")).toBe("na quarta-feira às três");
    expect(normalizeTranscript("na quarta feira às três")).toBe("na quarta-feira às três");
    expect(normalizeTranscript("Quarta - feira de manhã")).toBe("Quarta-feira de manhã");
    expect(normalizeTranscript("sextafeira, quintafeira e terçafeira")).toBe("sexta-feira, quinta-feira e terça-feira");
    expect(normalizeTranscript("nas segundas-feiras")).toBe("nas segundas-feiras");
  });
  it("nao mexe no resto: 'quarta' sozinha, sabado, domingo, numeros", () => {
    expect(normalizeTranscript("quarta às 15h, sábado e domingo")).toBe("quarta às 15h, sábado e domingo");
    expect(normalizeTranscript("")).toBe("");
  });
});

suite("cenario do Mateus: 'Acabei esquecendo de comprar o paracetamol para vovo tomar a noite'", () => {
  const FRASE = "Acabei esquecendo de comprar o paracetamol para vovô tomar a noite";
  it("suggestMedName: so nome de remedio, nao descricao", () => {
    expect(suggestMedName("paracetamol")).toBe("Paracetamol");
    expect(suggestMedName("o Paracetamol")).toBe("Paracetamol");
    expect(suggestMedName("o remédio do coração")).toBeNull(); // descricao
    expect(suggestMedName("remédio")).toBeNull();
    expect(suggestMedName("o remédio branco")).toBeNull(); // cor/forma: descreve, nao nomeia
    expect(suggestMedName("remédio pequeno")).toBeNull();
    expect(suggestMedName("Novalgina")).toBe("Novalgina");
    expect(suggestMedName(null)).toBeNull();
  });
  it("fora do cadastro e com confianca boa: NAO retem; busca o preco pelo nome falado na web", async () => {
    const queries: unknown[] = [];
    const prices: PriceProvider = { async search(q) { queries.push(q); return { offers: [{ store: "Loja X", price_brl: 7.9, url: "https://x.test/p" }], source: "web", found_at: "2026-11-15T17:00:00Z" }; } };
    const store = await h.fresh();
    const { app, deps } = buildApp({
      cfg: loadConfig({ OSM: "0", COMMIT_WINDOW_S: "0" }), store, now: () => new Date("2026-11-15T17:00:00Z"), notifier: { async send() { return { ok: true }; } }, prices,
      extractFn: async () => [{ type: "medication_out", raw_quote: "Preciso comprar Novalgina", confidence: 0.95, urgent: false, medication_text: "Novalgina" }],
    });
    const b = (await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "Preciso comprar Novalgina" } })).json();
    expect(b.needs_confirmation).toBe(false);
    expect(b.ack.title).toBe("Anotei: Novalgina acabou");
    expect(b.events[0].details).toMatchObject({ medication_name: "Novalgina", medication_source: "spoken" });
    await runActions(deps);
    await settle(store);
    expect(queries).toEqual([{ drug: "Novalgina", dose: null, city: "São Paulo" }]);
  });
  it("descricao sem nome ('o remedio branco') continua retida mesmo com confianca boa", async () => {
    const store = await h.fresh();
    const { app } = buildApp({
      cfg: loadConfig({ OSM: "0" }), store, now: () => new Date("2026-11-15T17:00:00Z"), notifier: { async send() { return { ok: true }; } },
      extractFn: async () => [{ type: "medication_out", raw_quote: "Acabou o remédio branco", confidence: 0.95, urgent: false, medication_text: "remédio branco" }],
    });
    const b = (await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "Acabou o remédio branco" } })).json();
    expect(b.needs_confirmation).toBe(true);
    expect(b.events[0].details.medication_name).toBeUndefined();
  });
  it("o extrator por regras tambem trata como FALTA de remedio (nao 'esqueceu de tomar')", async () => {
    const { post } = await setup();
    const b = (await post(FRASE)).json();
    expect(b.events.map((e: any) => e.type)).toEqual(["medication_out"]);
    expect(b.needs_confirmation).toBe(true); // extrator por regras (sem o modelo): nao entrega nome com confianca, entao o cuidador confirma
  });
  it("fora do cadastro e com BAIXA confianca: pergunta no WhatsApp 'e esse remedio?'; o cuidador confirma e o preco do PARACETAMOL e buscado", async () => {
    const queries: unknown[] = [];
    const prices: PriceProvider = { async search(q) { queries.push(q); return { offers: [{ store: "Loja X", price_brl: 7.9, url: "https://x.test/p" }], source: "web", found_at: "2026-11-15T17:00:00Z" }; } };
    let clock = new Date("2026-11-15T17:00:00Z");
    const store = await h.fresh();
    const sent: Array<{ to: string; text: string }> = [];
    const notifier: Notifier = { async send(to, text) { sent.push({ to: to.name, text }); return { ok: true }; } };
    const { app, deps } = buildApp({
      cfg: loadConfig({ OSM: "0" }), store, now: () => clock, notifier, prices,
      extractFn: async () => [{ type: "medication_out", raw_quote: FRASE, confidence: 0.6, urgent: false, medication_text: "paracetamol" }], // o que o Claude devolve
    });
    const b = (await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: FRASE } })).json();
    expect(b.needs_confirmation).toBe(true);
    expect(b.ack).toEqual({ title: "Entendi: Paracetamol?", subtitle: "Vou perguntar para Maria." });
    expect(b.events[0].details.medication_suggested).toBe("Paracetamol");

    await runActions(deps);
    expect(sent.map((s) => s.to).sort()).toEqual(["Maria", "Pedro"]);
    expect(sent[0]!.text).toContain('Ele falou *Paracetamol*. É esse remédio?');
    expect(queries).toHaveLength(0); // nada de busca antes da resposta
    const token = sent[0]!.text.match(/\/c\/(chk_[a-f0-9]+)/)![1]!;

    // o "Certo" do RELOGIO nao adota o chute: a duvida e do cuidador
    await app.inject({ method: "POST", url: `/api/voice/v1/events/${b.events[0].id}/confirm` });
    expect(queries).toHaveLength(0);

    // o cuidador confirma "e esse mesmo" (Certo): adota o que o idoso falou
    const t0 = Date.now();
    const conf = await app.inject({ method: "POST", url: `/api/voice/v1/check/${token}/confirm` });
    expect(conf.statusCode).toBe(200);
    expect(Date.now() - t0).toBeLessThan(1500); // responde na hora, sem esperar a busca de preco
    await settle(store);
    expect(queries).toEqual([{ drug: "Paracetamol", dose: null, city: "São Paulo" }]);
    const familia = sent.slice(2);
    expect(familia.map((s) => s.to).sort()).toEqual(["Ana", "Maria", "Pedro"]);
    expect(familia[0]!.text).toContain("o remédio acabou: *Paracetamol*");
    expect(familia[0]!.text).toContain("Loja X — *R$ 7,90*");
    expect(familia[0]!.text).toContain("Dose não informada: confira a dose certa antes de comprar.");
    expect(familia[0]!.text).toContain("Nada foi comprado");
    clock = new Date(clock.getTime() + 1);
  });
});
