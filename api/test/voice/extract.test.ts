import {  expect, it } from "vitest";
import { suite } from "./harness.js";
import { extractWithRules } from "../../src/voice/extract/rules.js";
import { makeExtractor } from "../../src/voice/extract/index.js";
import { makeLlmExtractor } from "../../src/voice/extract/llm.js";
import { Extraction } from "../../src/voice/contract.js";

const ctx = { medications: [{ alias: "o da pressão", name: "Losartana" }] };
const types = (t: string) => extractWithRules(t, ctx).map((e) => e.type);

suite("golden set pt-BR (extrator por regras)", () => {
  const cases: Array<[string, string[]]> = [
    ["O remédio da pressão tá acabando.", ["medication_out"]],
    ["Acabou meu remédio da pressão", ["medication_out"]],
    ["Esqueci de tomar o remédio de manhã.", ["medication_missed"]],
    ["O doutor pediu exame de sangue.", ["exam_to_schedule"]],
    ["Minha consulta ficou pra quinta às três.", ["appointment"]],
    ["Minha consulta ficou para 5º às 3 da tarde.", ["appointment"]],
    ["Tô com dor no joelho de novo.", ["pain"]],
    ["Minha cabeça está doendo muito.", ["pain"]],
    ["Tô meio tonto hoje.", ["symptom"]],
    ["Tô tossindo muito à noite.", ["cough"]],
    ["Preciso perguntar pro médico sobre o remédio.", ["question_for_doctor"]],
    ["O almoço tá bom hoje.", []],
    ["Acabou a novela.", []],
    ["Socorro, caí no banheiro e não consigo levantar.", ["urgent"]],
    ["Estou com dor no peito.", ["urgent"]],
    ["Fiquei tonto quando levantei do sofá. Dói o joelho também.", ["symptom", "pain"]],
  ];
  for (const [text, expected] of cases) {
    it(`"${text}" => [${expected.join(", ")}]`, () => {
      expect(types(text)).toEqual(expected);
    });
  }

  it("faltou o remedio e ambiguo: confianca baixa", () => {
    const [e] = extractWithRules("Faltou o remédio.", ctx);
    if (!e) throw new Error("no event");
    expect(e.type).toBe("medication_out");
    expect(e.confidence).toBeLessThan(0.7);
  });
  it("dor: so registra parte do corpo e intensidade dita", () => {
    const [e] = extractWithRules("Minha cabeça está doendo muito.", ctx);
    expect(e).toMatchObject({ body_part: "cabeca", severity_label: "strong" });
  });
  it("contexto so quando o idoso disse", () => {
    const [a] = extractWithRules("Fiquei tonto quando levantei do sofá.", ctx);
    const [b] = extractWithRules("Tô meio tonto hoje.", ctx);
    if (!a || !b) throw new Error("no event");
    expect(a.context).toBeTruthy();
    expect(b.context).toBeFalsy();
  });
  it("nenhum evento carrega campo de causa ou diagnostico", () => {
    for (const e of extractWithRules("Tô com dor no joelho. Tô tonto. Tô tossindo.", ctx)) {
      expect(Object.keys(e).join(",")).not.toMatch(/cause|causa|diagnos/i);
    }
    expect(Object.keys(Extraction.shape.events.element.shape).join(",")).not.toMatch(/cause|causa|diagnos/i);
  });
});

suite("extrator: validacao e fallback", () => {
  const T = "Tô com dor no joelho.";
  it("descarta evento cuja citacao nao esta na transcricao (alucinacao)", async () => {
    const ex = makeExtractor(async () => [
      { type: "pain", raw_quote: "dor no joelho", confidence: 0.9, urgent: false },
      { type: "symptom", raw_quote: "ele esta com febre alta", confidence: 0.9, urgent: false, symptom: "febre" },
    ]);
    const r = await ex(T, ctx);
    expect(r.events.map((e) => e.type)).toEqual(["pain"]);
  });
  it("se o LLM falhar, cai nas regras", async () => {
    const ex = makeExtractor(async () => { throw new Error("boom"); });
    const r = await ex(T, ctx);
    expect(r.engine).toBe("llm_fallback_rules");
    expect(r.events.map((e) => e.type)).toEqual(["pain"]);
  });
  it("urgencia nunca depende do LLM", async () => {
    const ex = makeExtractor(async () => []);
    const r = await ex("Socorro, caí no banheiro.", ctx);
    expect(r.events.map((e) => e.type)).toEqual(["urgent"]);
  });
});

suite("adaptador LLM (fetch simulado; API real NAO testada)", () => {
  it("le o tool_use e valida pelo schema", async () => {
    let body: any;
    const fakeFetch = (async (_url: string, init: any) => {
      body = JSON.parse(init.body);
      return new Response(JSON.stringify({ content: [{ type: "tool_use", input: { events: [{ type: "pain", raw_quote: "dor no joelho", confidence: 0.9, body_part: "joelho" }] } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const run = makeLlmExtractor({ apiKey: "k", model: "claude-haiku-5-5", fetchImpl: fakeFetch });
    const ev = await run("Tô com dor no joelho.", ctx);
    expect(ev[0]!.type).toBe("pain");
    expect(body.tool_choice).toEqual({ type: "tool", name: "report_events" });
    expect(body.system).toMatch(/Nao infira causa/);
  });
  it("saida invalida do LLM vira erro (o orquestrador cai nas regras)", async () => {
    const fakeFetch = (async () => new Response(JSON.stringify({ content: [{ type: "tool_use", input: { events: [{ type: "diagnosis", raw_quote: "x", confidence: 2 }] } }] }), { status: 200 })) as unknown as typeof fetch;
    const run = makeLlmExtractor({ apiKey: "k", model: "m", fetchImpl: fakeFetch });
    await expect(run("x", ctx)).rejects.toThrow();
  });
});

suite("emergencia: um unico evento por trecho (caso real: dor no peito virava 'urgent' E 'pain')", () => {
  const T = "Estou com uma dor no peito muito grande sabe? Me incomodando bastante essa dor.";
  it("regra + LLM descrevendo o mesmo trecho => so o evento de emergencia", async () => {
    const ex = makeExtractor(async () => [{ type: "pain", raw_quote: T, confidence: 0.9, urgent: true, body_part: "peito" }]);
    const r = await ex(T, ctx);
    expect(r.events.map((e) => e.type)).toEqual(["urgent"]);
  });
  it("LLM que ja devolve 'urgent' + a regra => ainda um so", async () => {
    const ex = makeExtractor(async () => [{ type: "urgent", raw_quote: T, confidence: 0.95, urgent: true }]);
    const r = await ex(T, ctx);
    expect(r.events.filter((e) => e.type === "urgent")).toHaveLength(1);
    expect(r.events).toHaveLength(1);
  });
  it("dor comum em outra frase continua sendo evento proprio", async () => {
    const ex = makeExtractor(async () => [{ type: "pain", raw_quote: "tô com dor no joelho", confidence: 0.9, urgent: false, body_part: "joelho" }]);
    const r = await ex("Socorro, dor no peito. Também tô com dor no joelho.", ctx);
    expect(r.events.map((e) => e.type).sort()).toEqual(["pain", "urgent"]);
  });
});

suite("especialidade do medico: so quando foi dita", () => {
  const ctx = { medications: [] };
  it("consulta com cardiologista / dentista guarda a especialidade; sem especialidade nao inventa", () => {
    const a = extractWithRules("Tenho consulta com o cardiologista na quarta-feira às três da tarde.", ctx);
    expect(a.find((e) => e.type === "appointment")?.specialty).toBe("cardiologista");
    const b = extractWithRules("Preciso marcar o dentista na semana que vem.", ctx);
    expect(b.find((e) => e.type === "appointment_to_schedule")?.specialty).toBe("dentista");
    const c = extractWithRules("Minha consulta ficou pra quinta às três.", ctx);
    expect(c.find((e) => e.type === "appointment")?.specialty ?? null).toBeNull();
  });
});
