import { afterAll, beforeAll,  expect, it } from "vitest";
import { loadVoiceConfig as loadConfig } from "../../src/voice/config.js";
import { DEMO_ELDER_ID } from "../../src/voice/store.js";
import { autoAlias } from "../../src/voice/text.js";
import { buildVoiceApp as buildApp, all, one, settle, useMongo, suite } from "./harness.js";
import { runDueActions, runDueReminders } from "../../src/voice/engine.js";
import { demoPrices, openaiTranscriber, type Notifier, type PriceProvider } from "../../src/voice/providers.js";

const ELDER = DEMO_ELDER_ID;
const h = useMongo();
beforeAll(() => h.start(), 180_000);
afterAll(() => h.stop());
let clock: Date;
const advance = (s: number) => { clock = new Date(clock.getTime() + s * 1000); };

async function setup(extra: Record<string, string> = {}, over: Partial<Parameters<typeof buildApp>[0]> = {}) {
  clock = new Date("2026-11-15T17:00:00Z"); // domingo 14:00 SP
  const db = await h.fresh();
  const sent: Array<{ to: string; text: string }> = [];
  const notifier: Notifier = { async send(to, text) { sent.push({ to: to.name, text }); return { ok: true, id: "t" }; } };
  const cfg = loadConfig({ DB_PATH: ":memory:", COMMIT_WINDOW_S: "10", BASE_URL: "http://x.test", OSM: "0", ...extra });
  const { app, deps } = buildApp({ cfg, store: db, now: () => clock, notifier, ...over });
  const post = (text: string, more: Record<string, unknown> = {}) =>
    app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: ELDER, text, ...more } }).then((r) => ({ status: r.statusCode, body: r.json() }));
  return { app, deps, db, sent, post };
}

suite("remedio acabando (alta confianca)", () => {
  it("salva, espera a janela de 10 s e so entao busca precos, manda WhatsApp e cria tarefa", async () => {
    const { deps, sent, post, db } = await setup();
    const { body } = await post("A Losartana tá acabando.");
    expect(body.events.map((e: any) => e.type)).toEqual(["medication_out"]);
    expect(body.actions.map((a: any) => a.kind)).toEqual(["price_quote", "todo", "whatsapp"]);
    expect(body.actions.every((a: any) => a.status === "pending")).toBe(true);
    expect(body.commit_in_seconds).toBe(10);
    expect(body.needs_confirmation).toBe(false);
    expect(body.ack.title).toBe("Anotei: Losartana acabou");
    expect(body.ack.subtitle).toBe("Vou avisar Maria.");

    advance(5);
    expect(await runDueActions(deps)).toBe(0); // dentro da janela: nada roda
    expect(sent).toHaveLength(0);

    advance(6);
    expect(await runDueActions(deps)).toBe(3);
    expect(sent.map((s) => s.to).sort()).toEqual(["Ana", "Maria", "Pedro"]); // dependentes e acompanhantes
    const msg = sent[0]!.text;
    expect(msg).toContain("avisou que o remédio acabou");
    expect(msg).not.toContain("Ele disse")  // a mensagem diz o que foi entendido, nao repete a fala
    expect(msg).toContain("EXEMPLO"); // preco de demonstracao rotulado
    expect(msg).toContain("Losartana 50 mg");
    expect(msg).toContain("Nada foi comprado");
    expect((await one(db, "todo_items"))!.text).toBe("Comprar remédio da pressão (Losartana 50 mg)");

    // idempotencia: rodar de novo nao reenvia
    advance(60);
    await runDueActions(deps);
    expect(sent).toHaveLength(3);
  });

  it("dizer duas vezes que o remedio acabou nao cria duas tarefas de compra", async () => {
    const { deps, post, db } = await setup();
    await post("A Losartana tá acabando.");
    advance(11);
    await runDueActions(deps);
    await post("A Losartana acabou de vez.");
    advance(11);
    await runDueActions(deps);
    const todos = await db.todosOf(ELDER, 50);
    expect(todos.filter((t) => t.text === "Comprar remédio da pressão (Losartana 50 mg)")).toHaveLength(1);
  });

  it("'remedio da pressao' sem dizer o nome: a tarefa e o aviso trazem as palavras dele e o remedio do cadastro", async () => {
    const { deps, post, db, sent } = await setup();
    await post("Meu remédio da pressão acabou, alguém precisa comprar.");
    advance(11);
    await runDueActions(deps);
    const todos = await db.todosOf(ELDER, 50);
    expect(todos.map((t) => t.text)).toEqual(["Comprar remédio da pressão (Losartana 50 mg)"]);
    expect(sent.length).toBeGreaterThan(0);
    for (const m of sent) expect(m.text).toContain("remédio da pressão (Losartana 50 mg)");
  });

  it("a busca de preco recebe so remedio, dose e cidade (nunca o nome do idoso)", async () => {
    const queries: unknown[] = [];
    const prices: PriceProvider = { async search(q) { queries.push(q); return demoPrices(() => clock).search(q); } };
    const { deps, post } = await setup({}, { prices });
    await post("A Losartana tá acabando.");
    advance(11);
    await runDueActions(deps);
    expect(queries).toEqual([{ drug: "Losartana", dose: "50 mg", city: "São Paulo" }]);
    expect(JSON.stringify(queries)).not.toMatch(/Jos[eé]|Maria|Pedro/);
  });

  it("Corrigir (reject) dentro da janela cancela tudo", async () => {
    const { app, deps, sent, post, db } = await setup();
    const { body } = await post("A Losartana tá acabando.");
    const r = await app.inject({ method: "POST", url: `/api/voice/v1/events/${body.events[0].id}/reject` });
    expect(r.statusCode).toBe(200);
    advance(11);
    await runDueActions(deps);
    expect(sent).toHaveLength(0);
    expect(await db.db.collection("voice_actions").distinct("status")).toEqual(["cancelled"]);
  });

  it("Certo (confirm) executa na hora, sem esperar a janela", async () => {
    const { app, sent, post, db } = await setup();
    const { body } = await post("A Losartana tá acabando.");
    const r = await app.inject({ method: "POST", url: `/api/voice/v1/events/${body.events[0].id}/confirm` });
    expect(r.statusCode).toBe(200); // responde na hora; o worker executa em seguida
    await settle(db);
    expect(sent).toHaveLength(3);
  });

  it("nova fala com corrects_utterance_id invalida a anterior", async () => {
    const { deps, sent, post, db } = await setup();
    const a = await post("A Losartana tá acabando.");
    const b = await post("Esqueci de tomar o remédio da pressão.", { corrects_utterance_id: a.body.utterance_id });
    advance(11);
    await runDueActions(deps);
    const evs = (await all(db, "events")).map((e) => ({ type: e.type, status: e.status }));
    expect(evs).toEqual([{ type: "medication_out", status: "rejected" }, { type: "medication_missed", status: "pending" }]);
    expect(b.body.events[0].type).toBe("medication_missed");
    expect(sent).toHaveLength(3); // so a mensagem do esquecimento
    expect(sent[0]!.text).toContain("esqueceu de tomar");
    expect(sent[0]!.text).toContain("não orienta dose");
  });
});

suite("a finalidade do remedio diz qual remedio do cadastro ele quis dizer", () => {
  it("o remedio da pressao acabou preenche a Losartana", async () => {
    const { post } = await setup();
    const { body } = await post("O remédio da pressão acabou.");
    expect(body.events.map((e: any) => e.type)).toEqual(["medication_out"]);
    expect(body.events[0].details).toMatchObject({
      medication_id: "md_pressao", medication_name: "Losartana", medication_dose: "50 mg", medication_source: "purpose", medication_spoken: "remédio da pressão",
    });
    expect(body.needs_confirmation).toBe(false);
    expect(body.actions.map((a: any) => a.kind)).toContain("price_quote");
  });
  it("dois remedios para pressao ficam para conferencia", async () => {
    const { post, db } = await setup();
    await db.insertMed({ id: "md_anlo", elder_id: ELDER, alias: "o de pressão", name: "Anlodipino", dose: "5 mg", purpose: "pressão", stock_status: "ok" });
    const { body } = await post("O remédio da pressão acabou.");
    expect(body.needs_confirmation).toBe(true);
    expect(body.events[0].details.medication_name).toBeUndefined();
    expect(body.events[0].details.medication_id).toBeUndefined();
  });
  it("a pressao acabou de subir nao vira compra", async () => {
    const { post } = await setup();
    const { body } = await post("A pressão acabou de subir.");
    expect(body.events.map((e: any) => e.type)).not.toContain("medication_out");
    expect(body.actions.map((a: any) => a.kind)).not.toContain("price_quote");
  });
  for (const medication_text of ["o remédio do colesterol", "colesterol"]) {
    it(`remedio cadastrado pelo app (finalidade colesterol), evento do LLM com medication_text "${medication_text}": preenche a Sinvastatina`, async () => {
      const extractFn = async () => [{ type: "medication_out" as const, raw_quote: "acabou o remédio do colesterol", confidence: 0.95, urgent: false, medication_text }];
      const { post, db } = await setup({}, { extractFn });
      // the alias the medicines route stores: autoAlias("colesterol", "Sinvastatina")
      await db.insertMed({ id: "md_sinva", elder_id: ELDER, alias: autoAlias("colesterol", "Sinvastatina"), name: "Sinvastatina", dose: "20 mg", purpose: "colesterol", stock_status: "ok" });
      const { body } = await post("acabou o remédio do colesterol");
      expect(body.events[0].details).toMatchObject({ medication_id: "md_sinva", medication_name: "Sinvastatina", medication_dose: "20 mg", medication_source: "purpose" });
      expect(body.needs_confirmation).toBe(false);
      expect(body.actions.map((a: any) => a.kind)).toContain("price_quote");
    });
  }
  it("o medication_text do LLM que ele nao falou nao escolhe remedio do cadastro", async () => {
    const extractFn = async () => [{ type: "medication_out" as const, raw_quote: "Acabou meu remédio.", confidence: 0.95, urgent: false, medication_text: "remédio da pressão" }];
    const { post } = await setup({}, { extractFn });
    const { body } = await post("Acabou meu remédio.");
    const med = body.events.find((e: any) => e.type === "medication_out");
    expect(med.details.medication_id).toBeUndefined();
    expect(med.details.medication_name).toBeUndefined();
    // no price search runs on its own: a held one waits for the caregiver to name the medicine
    expect(body.actions.filter((a: any) => a.kind === "price_quote" && a.status !== "needs_confirmation")).toEqual([]);
    expect(body.needs_confirmation).toBe(true);
  });
  it("acabou o remedio. A dor voltou nao preenche remedio de dor", async () => {
    const { post, db } = await setup();
    await db.insertMed({ id: "md_dipirona", elder_id: ELDER, alias: "o de dor", name: "Dipirona", dose: "500 mg", purpose: "dor", stock_status: "ok" });
    const { body } = await post("Acabou o remédio. A dor voltou.");
    const med = body.events.find((e: any) => e.type === "medication_out");
    expect(med).toBeDefined();
    expect(med.details.medication_name).toBeUndefined();
    expect(med.details.medication_id).toBeUndefined();
    expect(body.needs_confirmation).toBe(true);
  });
});

suite("baixa confianca: acao retida e conferencia pelo cuidador", () => {
  it("'Faltou o remedio': a duvida VAI para o WhatsApp dos cuidadores perguntando qual remedio e; so a resposta libera", async () => {
    const { app, deps, sent, post, db } = await setup();
    const { body } = await post("Faltou o remédio.");
    expect(body.needs_confirmation).toBe(true);
    expect(body.actions.filter((a: any) => a.status === "needs_confirmation").map((a: any) => a.kind)).toEqual(["price_quote", "todo", "whatsapp"]);
    expect(body.ack).toEqual({ title: "Entendi: remédio acabou?", subtitle: "Qual remédio? Vou perguntar para Maria." });

    await runDueActions(deps); // sai a pergunta (nao a mensagem normal)
    expect(sent.map((s) => s.to).sort()).toEqual(["Maria", "Pedro"]); // todos os cuidadores
    expect(sent[0]!.text).toContain("Qual remédio é?");
    expect(sent[0]!.text).toContain("Responda aqui");
    expect(sent[0]!.text).toContain("não avisei os demais nem busquei preços");
    const token = sent[0]!.text.match(/\/c\/(chk_[a-f0-9]+)/)![1]!;

    const page = await app.inject({ method: "GET", url: `/api/voice/c/${token}` });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Qual remédio é?");
    expect(page.body).toContain("o da pressão"); // lista do cadastro
    expect(page.body).toContain("Faltou o remédio.");

    advance(3600); // sem resposta: continua retida, nunca roda sozinha
    await runDueActions(deps);
    expect(sent).toHaveLength(2);

    // "Certo" sem dizer qual remedio NAO libera nada
    await app.inject({ method: "POST", url: `/api/voice/v1/check/${token}/confirm` });
    expect((await all(db, "actions", { kind: { $ne: "checker_request" } })).every((a) => a.status === "needs_confirmation")).toBe(true);
    expect((await app.inject({ method: "POST", url: `/api/voice/v1/check/${token}/medication`, payload: {} })).statusCode).toBe(400);

    // o cuidador diz qual e o remedio (digitado, fora do cadastro): agora preco, familia e tarefa rodam
    const ok = await app.inject({ method: "POST", url: `/api/voice/v1/check/${token}/medication`, payload: { name: "Paracetamol", dose: "500 mg" } });
    expect(ok.json()).toEqual({ ok: true, medication: "Paracetamol", dose: "500 mg" });
    await settle(db);
    const st = (await all(db, "actions", { kind: { $ne: "checker_request" } })).map((a) => ({ kind: a.kind, status: a.status }));
    expect(st).toEqual([{ kind: "price_quote", status: "done" }, { kind: "todo", status: "done" }, { kind: "whatsapp", status: "done" }]);
    expect(sent.slice(2).map((s) => s.to).sort()).toEqual(["Ana", "Maria", "Pedro"]); // agora a familia toda
    expect(sent[2]!.text).toContain("Paracetamol 500 mg");
    expect((await one(db, "todo_items"))!.text).toBe("Comprar Paracetamol 500 mg");
    // link usado: segunda resposta nao faz nada
    expect((await app.inject({ method: "POST", url: `/api/voice/v1/check/${token}/medication`, payload: { name: "Outro" } })).statusCode).toBe(409);
  });

  it("o cuidador pode escolher o remedio da lista (registry_id)", async () => {
    const { app, deps, sent, post, db } = await setup();
    await post("Faltou o remédio.");
    await runDueActions(deps);
    const token = sent[0]!.text.match(/\/c\/(chk_[a-f0-9]+)/)![1]!;
    const r = await app.inject({ method: "POST", url: `/api/voice/v1/check/${token}/medication`, payload: { registry_id: "md_pressao" } });
    expect(r.json()).toMatchObject({ ok: true, medication: "Losartana" });
    await settle(db);
    expect((await one(db, "todo_items"))!.text).toBe("Comprar remédio da pressão (Losartana 50 mg)");
  });

  it("Ignorar cancela e nada alem da pergunta e enviado", async () => {
    const { app, deps, sent, post, db } = await setup();
    await post("Faltou o remédio.");
    await runDueActions(deps);
    const token = sent[0]!.text.match(/\/c\/(chk_[a-f0-9]+)/)![1]!;
    await app.inject({ method: "POST", url: `/api/voice/v1/check/${token}/ignore` });
    advance(3600);
    await runDueActions(deps);
    expect(sent).toHaveLength(2);
    expect((await one(db, "events"))!.status).toBe("rejected");
  });

  it("falas retidas que NAO sao de remedio (consulta sem hora) mantem Certo/Corrigir/Ignorar", async () => {
    const { app, deps, sent, post } = await setup();
    await post("Minha consulta é na quinta.");
    await runDueActions(deps);
    const token = sent[0]!.text.match(/\/c\/(chk_[a-f0-9]+)/)![1]!;
    expect(sent[0]!.text).toContain("Não tenho certeza do que *Seu José* disse");
    expect((await app.inject({ method: "GET", url: `/api/voice/c/${token}` })).body).toContain("Certo");
  });

  it("token invalido da 404", async () => {
    const { app } = await setup();
    expect((await app.inject({ method: "GET", url: "/api/voice/c/chk_nao_existe" })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/api/voice/v1/check/chk_nao_existe/confirm" })).statusCode).toBe(404);
  });
});

suite("emergencia", () => {
  it("salva com urgent=true e NAO dispara nenhuma acao desta feature", async () => {
    const { deps, sent, post, db } = await setup();
    const { body } = await post("Socorro, caí no banheiro e não consigo levantar.");
    expect(body.urgent).toBe(true);
    expect(body.events.map((e: any) => e.type)).toEqual(["urgent"]);
    expect(body.actions).toEqual([]);
    expect(body.ack.title).toBe("Parece urgente");
    advance(60);
    await runDueActions(deps);
    expect(sent).toHaveLength(0);
    expect((await one(db, "events"))!.urgent).toBe(true);
  });
});

suite("exame, consulta, resumo e checklist", () => {
  it("exame vira tarefa + lembrete (amanha 9h) enviado ao cuidador", async () => {
    const { deps, sent, post, db } = await setup();
    await post("O doutor pediu exame de sangue.");
    advance(11);
    await runDueActions(deps);
    expect((await one(db, "todo_items"))!.text).toBe("Marcar exame de sangue");
    const rem = (await one(db, "reminders"))!;
    expect(rem.remind_at).toBe("2026-11-16T12:00:00.000Z"); // 09:00 em Sao Paulo
    expect(rem.text).toContain("O doutor pediu exame de sangue.");
    advance(24 * 3600);
    expect(await runDueReminders(deps)).toBe(1);
    expect(sent.at(-1)!.to).toBe("Maria");
    expect(sent.at(-1)!.text).toContain("Lembrete Nolie");
  });

  it("exame com DIA e HORA ('amanhã às nove horas') vai para a agenda, sem tarefa de marcar nem lembrete", async () => {
    const { deps, sent, post, db } = await setup();
    const { body } = await post("Eu preciso marcar um exame de sangue amanhã às nove horas.");
    expect(body.events[0].type).toBe("exam_to_schedule");
    expect(body.ack).toEqual({ title: "Anotei: exame de sangue Seg 9h", subtitle: "Coloquei na agenda." });
    expect(body.actions.map((a: any) => a.kind)).toEqual(["calendar", "whatsapp"]);
    advance(11);
    await runDueActions(deps);
    const ap = (await one(db, "appointments"))!;
    expect(ap).toMatchObject({ title: "Exame", starts_at: "2026-11-16T09:00:00-03:00" });
    expect(await one(db, "todo_items")).toBeNull();
    expect(await one(db, "reminders")).toBeNull();
    expect(sent[0]!.text).toContain("tem *exame de sangue* *segunda-feira, 16/11 às 9h*");
    expect(sent[0]!.text).toContain("Na agenda do Nolie");
    expect(sent[0]!.text).not.toContain("precisa marcar");
    const ics = (await (await import("./harness.js")).buildVoiceApp({ cfg: loadConfig({ OSM: "0" }), store: db, now: () => clock }).app.inject({ method: "GET", url: `/api/voice/v1/appointments/${ap.id}.ics` })).body;
    expect(ics).toContain("Exame - Seu José");
  });

  it("exame SEM hora ('amanhã' só) continua tarefa + lembrete: ninguém inventa um horário", async () => {
    const { deps, post, db } = await setup();
    const { body } = await post("O doutor pediu para marcar um exame amanhã.");
    expect(body.actions.map((a: any) => a.kind)).toEqual(["todo", "reminder", "whatsapp"]);
    expect(body.ack.subtitle).toMatch(/Vou lembrar/);
    advance(11);
    await runDueActions(deps);
    expect(await one(db, "appointments")).toBeNull();
    expect((await one(db, "todo_items"))!.text).toBe("Marcar exame");
  });

  it("consulta: ack 'Qui 15h', evento na agenda e arquivo .ics", async () => {
    const { app, deps, post, db } = await setup();
    const { body } = await post("Minha consulta ficou pra quinta às três.");
    expect(body.ack).toEqual({ title: "Anotei: consulta Qui 15h", subtitle: "Coloquei na agenda." });
    advance(11);
    await runDueActions(deps);
    const ap = (await one(db, "appointments"))!;
    expect(ap.starts_at).toBe("2026-11-19T15:00:00-03:00");
    const ics = await app.inject({ method: "GET", url: `/api/voice/v1/appointments/${ap.id}.ics` });
    expect(ics.headers["content-type"]).toContain("text/calendar");
    expect(ics.body).toContain("DTSTART:20261119T180000Z");
    expect(ics.body).toContain("BEGIN:VEVENT");
  });

  it("consulta sem hora fica retida (nao inventa horario)", async () => {
    const { post } = await setup();
    const { body } = await post("Minha consulta é na quinta.");
    expect(body.needs_confirmation).toBe(true);
    expect(body.ack.title).toBe("Entendi: consulta?");
  });

  it("resumo semanal e checklist: so contagens, datas e frases dele", async () => {
    const { app, deps, post, db } = await setup();
    await post("Tô com dor no joelho.");
    advance(3600);
    await post("De novo, o joelho tá doendo muito.");
    await post("Tô meio tonto hoje.");
    await post("Preciso perguntar pro médico sobre o joelho.");
    await post("Minha consulta ficou pra quinta às três.");
    advance(11);
    await runDueActions(deps);

    const s = (await app.inject({ method: "GET", url: `/api/voice/v1/elders/${ELDER}/weekly-summary?end=2026-11-15` })).json();
    expect(s.text).toBe("Semana de 09/11 a 15/11: 2 relatos de dor (joelho 2); 1 relato de tontura; 1 consulta registrada; 1 pergunta para o médico.");
    expect(s.text).not.toMatch(/causa|diagn|normal|prov[aá]vel|vale ficar de olho|parece|devido/i);

    const ap = (await one(db, "appointments"))!;
    const c = (await app.inject({ method: "GET", url: `/api/voice/v1/appointments/${ap.id}/checklist` })).json();
    expect(c.items.map((i: any) => i.type)).toEqual(["pain", "pain", "symptom", "question_for_doctor"]);
    expect(c.items[0].text).toBe('Dor (joelho) - 15/11: "Tô com dor no joelho."');
    expect(c.note).toMatch(/Não é orientação médica/);
  });

  it("semana sem relatos nao inventa nada", async () => {
    const { app } = await setup();
    const s = (await app.inject({ method: "GET", url: `/api/voice/v1/elders/${ELDER}/weekly-summary?end=2026-11-15` })).json();
    expect(s.text).toBe("Semana de 09/11 a 15/11: nenhum relato registrado.");
  });
});

suite("audio, auth e erros", () => {
  it("POST /v1/ingest/audio (corpo cru audio/*, campos na query, como o simulador) com STT simulado", async () => {
    const { app, post } = await setup();
    void post;
    const q = new URLSearchParams({ elder_id: ELDER, source: "watch", trigger: "button", recorded_at: clock.toISOString(), mock_transcript: "Tô com dor no joelho." });
    const r = await app.inject({ method: "POST", url: `/api/voice/v1/ingest/audio?${q}`, headers: { "content-type": "audio/wav" }, payload: Buffer.from(new Uint8Array(64)) });
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.transcript).toBe("Tô com dor no joelho.");
    expect(b.events[0].type).toBe("pain");
    expect(b.ack.title).toBe("Anotei: dor no joelho");
    expect(typeof b.utterance_id).toBe("string");
  });

  it("audio vazio ou transcricao vazia => 'Nao entendi' sem eventos", async () => {
    const { post } = await setup();
    const { body } = await post("   ");
    expect(body.events).toEqual([]);
    expect(body.ack.title).toBe("Não entendi");
  });

  it("fala neutra nao gera evento nem acao", async () => {
    const { post } = await setup();
    const { body } = await post("O almoço tá bom hoje.");
    expect(body.events).toEqual([]);
    expect(body.actions).toEqual([]);
  });

  it("DEMO_TOKEN: 401 sem token, ok com Bearer; /c/, /v1/check e /oauth publicos (token de uso unico / state)", async () => {
    const { app } = await setup({}, { demoToken: "segredo-demo" });
    expect((await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: ELDER, text: "oi" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", headers: { authorization: "Bearer errado" }, payload: { elder_id: ELDER, text: "oi" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", headers: { authorization: "Bearer segredo-demo" }, payload: { elder_id: ELDER, text: "oi" } })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/voice/c/chk_x" })).statusCode).toBe(404); // chega no handler, nao 401
    expect((await app.inject({ method: "POST", url: "/api/voice/v1/check/chk_x/confirm" })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/voice/oauth/google/callback?state=x" })).statusCode).toBe(400);
  });

  it("validacao: 400 sem elder_id, 404 idoso inexistente", async () => {
    const { app } = await setup();
    expect((await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { text: "oi" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: "nao_existe", text: "oi" } })).statusCode).toBe(404);
  });

  it("falha no envio marca a acao como failed e permite retry", async () => {
    let fail = true;
    const notifier: Notifier = { async send() { return fail ? { ok: false, error: "down" } : { ok: true, id: "ok" }; } };
    const { app, deps, post, db } = await setup({}, { notifier });
    await post("Esqueci de tomar o remédio da pressão.");
    advance(11);
    await runDueActions(deps);
    const a = (await one(db, "actions", { kind: "whatsapp" }))!;
    expect(a.status).toBe("failed");
    fail = false;
    expect((await app.inject({ method: "POST", url: `/api/voice/v1/actions/${a.id}/retry` })).statusCode).toBe(200);
    expect((await one(db, "actions", { _id: a.id as never }))!.status).toBe("done");
  });
});

suite("adaptador OpenAI STT (fetch simulado; API real NAO testada)", () => {
  it("envia modelo, idioma e vocabulario do cadastro", async () => {
    let seen: FormData | undefined;
    let url = "";
    const f = (async (u: string, init: any) => { url = u; seen = init.body; return new Response(JSON.stringify({ text: " Acabou o remédio. " }), { status: 200 }); }) as unknown as typeof fetch;
    const t = openaiTranscriber({ apiKey: "k", model: "gpt-4o-transcribe", fetchImpl: f });
    expect(await t.transcribe(Buffer.from("x"), { hints: ["Losartana", "o da pressão"] })).toBe("Acabou o remédio.");
    expect(url).toBe("https://api.openai.com/v1/audio/transcriptions");
    expect(seen!.get("language")).toBe("pt");
    expect(String(seen!.get("prompt"))).toContain("Losartana");
  });
});
