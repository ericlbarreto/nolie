import { registerLab } from "../../src/voice/lab.js";
import { afterAll, beforeAll,  expect, it } from "vitest";
import { loadVoiceConfig as loadConfig } from "../../src/voice/config.js";
import { DEMO_ELDER_ID } from "../../src/voice/store.js";
import { buildVoiceApp as buildApp, one, useMongo, suite } from "./harness.js";
import { runDueActions } from "../../src/voice/engine.js";
import { pcm16ToWav } from "../../src/voice/wav.js";
import { haversineM, osmPharmacies, parseOverpass } from "../../src/voice/osm.js";
import { anthropicWebPrices, firstWorking, geminiWebPrices, parseOffersJson, verifyOffers } from "../../src/voice/prices-web.js";
import { deepgramTranscriber, elevenlabsSpeaker, elevenlabsTranscriber, type Notifier, type PharmacyProvider, type PriceProvider } from "../../src/voice/providers.js";

const h = useMongo();
beforeAll(() => h.start(), 180_000);
afterAll(() => h.stop());

const J = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });

suite("Deepgram (fetch simulado; API real NAO testada)", () => {
  it("pt-BR, modelo nova-3, termos-chave do cadastro e o content-type do audio", async () => {
    let url = ""; let headers: any = {};
    const f = (async (u: string, init: any) => { url = u; headers = init.headers; return J({ results: { channels: [{ alternatives: [{ transcript: " Acabou o remédio. " }] }] } }); }) as unknown as typeof fetch;
    const t = deepgramTranscriber({ apiKey: "K", fetchImpl: f });
    expect(await t.transcribe(Buffer.from("x"), { hints: ["Losartana"], mime: "audio/webm" })).toBe("Acabou o remédio.");
    const q = new URL(url).searchParams;
    expect(q.get("model")).toBe("nova-3"); expect(q.get("language")).toBe("pt-BR"); expect(q.get("smart_format")).toBeNull(); expect(q.getAll("keyterm")).toEqual(["Losartana"]);
    expect(headers["content-type"]).toBe("audio/webm");
    expect(headers.authorization).toBe("Token K");
  });
  it("se a API recusar os termos-chave (400), repete sem eles", async () => {
    const urls: string[] = [];
    const f = (async (u: string) => { urls.push(u); return urls.length === 1 ? J({ err: "x" }, 400) : J({ results: { channels: [{ alternatives: [{ transcript: "ok" }] }] } }); }) as unknown as typeof fetch;
    const t = deepgramTranscriber({ apiKey: "K", fetchImpl: f });
    expect(await t.transcribe(Buffer.from("x"), { hints: ["Losartana"] })).toBe("ok");
    expect(urls[0]).toContain("keyterm"); expect(urls[1]).not.toContain("keyterm");
  });
  it("erro HTTP vira excecao", async () => {
    const t = deepgramTranscriber({ apiKey: "K", fetchImpl: (async () => J({}, 401)) as unknown as typeof fetch });
    await expect(t.transcribe(Buffer.from("x"), { hints: [] })).rejects.toThrow("stt_deepgram_http_401");
  });
});

suite("ElevenLabs (fetch simulado; API real NAO testada)", () => {
  it("Scribe: idioma por, sem tags de evento, chave no cabecalho", async () => {
    let fd: FormData | undefined; let h: any;
    const f = (async (_u: string, init: any) => { fd = init.body; h = init.headers; return J({ text: "oi" }); }) as unknown as typeof fetch;
    expect(await elevenlabsTranscriber({ apiKey: "K", fetchImpl: f }).transcribe(Buffer.from("x"), { hints: [] })).toBe("oi");
    expect(fd!.get("language_code")).toBe("por"); expect(fd!.get("tag_audio_events")).toBe("false"); expect(h["xi-api-key"]).toBe("K");
  });
  it("TTS: voz e formato pedidos", async () => {
    let url = "";
    const f = (async (u: string) => { url = u; return new Response(new Uint8Array([1, 2, 3])); }) as unknown as typeof fetch;
    const b = await elevenlabsSpeaker({ apiKey: "K", voiceId: "VOZ", fetchImpl: f }).speak("oi", "pcm16k");
    expect(b.length).toBe(3); expect(url).toContain("/text-to-speech/VOZ"); expect(url).toContain("pcm_16000");
  });
});

suite("preco por pesquisa na web", () => {
  const now = () => new Date("2026-11-21T15:00:00Z");
  it("parseOffersJson ignora lixo e precos absurdos", () => {
    const r = parseOffersJson('Achei:\n```json\n{"offers":[{"store":"A","price_brl":18.9,"url":"https://a.com/p"},{"store":"B","price_brl":-1,"url":"https://b.com"},{"store":"","price_brl":5,"url":"https://c.com"}]}\n```');
    expect(r).toEqual([{ store: "A", price_brl: 18.9, url: "https://a.com/p" }]);
    expect(parseOffersJson("sem json")).toEqual([]);
  });
  it("so aceita oferta cujo link veio da busca (anti-alucinacao)", () => {
    const offers = [{ store: "A", price_brl: 10, url: "https://www.a.com/prod/1" }, { store: "Inventada", price_brl: 1, url: "https://falsa.com/x" }];
    expect(verifyOffers(offers, ["https://a.com/prod/1?utm=1"]).map((o) => o.store)).toEqual(["A"]);
  });
  it("Anthropic: usa web_search, envia so remedio/dose/cidade e devolve as 3 mais baratas verificadas", async () => {
    let body: any;
    const f = (async (_u: string, init: any) => {
      body = JSON.parse(init.body);
      return J({ content: [
        { type: "web_search_tool_result", content: [{ url: "https://a.com/1" }, { url: "https://b.com/2" }, { url: "https://c.com/3" }, { url: "https://d.com/4" }] },
        { type: "text", text: '{"offers":[{"store":"D","price_brl":30,"url":"https://d.com/4"},{"store":"A","price_brl":18.9,"url":"https://a.com/1"},{"store":"B","price_brl":21,"url":"https://b.com/2"},{"store":"C","price_brl":25,"url":"https://c.com/3"},{"store":"Fake","price_brl":2,"url":"https://fake.com"}]}' },
      ] });
    }) as unknown as typeof fetch;
    const r = await anthropicWebPrices({ apiKey: "K", model: "m", now, fetchImpl: f }).search({ drug: "Losartana", dose: "50 mg", city: "São Paulo" });
    expect(r.source).toBe("web"); expect(r.offers.map((o) => o.store)).toEqual(["A", "B", "C"]);
    expect(body.tools[0].type).toBe("web_search_20250305");
    const sent = JSON.stringify(body);
    expect(sent).toContain("Losartana"); expect(sent).not.toMatch(/Jos[eé]|Maria|Rua das/);
  });
  it("sem nenhuma oferta verificada => erro explicito (nunca preco inventado)", async () => {
    const f = (async () => J({ content: [{ type: "text", text: '{"offers":[{"store":"Fake","price_brl":2,"url":"https://fake.com"}]}' }] })) as unknown as typeof fetch;
    await expect(anthropicWebPrices({ apiKey: "K", model: "m", now, fetchImpl: f }).search({ drug: "X", city: "Y" })).rejects.toThrow("no_verified_offers");
  });
  it("Gemini: valida o dominio contra as fontes do grounding", async () => {
    const f = (async () => J({ candidates: [{ content: { parts: [{ text: '{"offers":[{"store":"A","price_brl":20,"url":"https://www.a.com.br/p"},{"store":"Z","price_brl":1,"url":"https://z.com/p"}]}' }] }, groundingMetadata: { groundingChunks: [{ web: { uri: "https://vertex/redirect", title: "a.com.br" } }] } }] })) as unknown as typeof fetch;
    const r = await geminiWebPrices({ apiKey: "K", model: "g", now, fetchImpl: f }).search({ drug: "X", city: "Y" });
    expect(r.offers.map((o) => o.store)).toEqual(["A"]);
  });
  it("firstWorking cai para o proximo provedor", async () => {
    const bad: PriceProvider = { async search() { throw new Error("x"); } };
    const good: PriceProvider = { async search() { return { offers: [], source: "web", found_at: "t" }; } };
    expect((await firstWorking([bad, good]).search({ drug: "a", city: "b" })).source).toBe("web");
    await expect(firstWorking([bad]).search({ drug: "a", city: "b" })).rejects.toThrow("x");
  });
});

suite("OpenStreetMap", () => {
  it("haversine: ~111 km por grau de latitude", () => {
    expect(haversineM({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBeGreaterThan(110000);
    expect(haversineM({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBeLessThan(112000);
  });
  it("parseOverpass ordena por distancia, usa center e limita a 3", () => {
    const o = { lat: -23.56, lon: -46.65 };
    const els = [
      { lat: -23.561, lon: -46.65, tags: { name: "Longe", "addr:street": "Rua A" } },
      { center: { lat: -23.5601, lon: -46.65 }, tags: { name: "Perto", "addr:street": "Av. B", "addr:housenumber": "10", phone: "+55 11 1111" } },
      { lat: -23.5605, lon: -46.65, tags: { brand: "Marca" } },
      { lat: -23.57, lon: -46.65, tags: {} },
      { tags: { name: "Sem coordenada" } },
    ];
    const r = parseOverpass(els as unknown as Parameters<typeof parseOverpass>[0], o, 3);
    expect(r.map((p) => p.name)).toEqual(["Perto", "Marca", "Longe"]);
    expect(r[0]).toMatchObject({ address: "Av. B, 10", phone: "+55 11 1111" });
    expect(r[0]!.route_url).toContain("destination=");
    expect(r[0]).toMatchObject({ lat: -23.5601, lon: -46.65 }); // the map pins it
  });
  it("geocodifica com cache, tenta outro espelho do Overpass e identifica o app (User-Agent)", async () => {
    const db = await h.fresh(false);
    const calls: string[] = []; let uaOk = true;
    const f = (async (u: string, init: any) => {
      calls.push(u);
      if (!String(init?.headers?.["user-agent"] ?? "").includes("nolie")) uaOk = false;
      if (u.includes("nominatim")) return J([{ lat: "-23.56", lon: "-46.65" }]);
      if (u.includes("mirror-ruim")) return J({}, 504);
      return J({ elements: [{ lat: -23.5601, lon: -46.65, tags: { name: "Drogaria Teste" } }] });
    }) as unknown as typeof fetch;
    const p = osmPharmacies({ store: db, now: () => new Date(), fetchImpl: f, mirrors: ["https://mirror-ruim/x", "https://mirror-bom/x"] });
    const a = await p.nearby({ address: "Rua X, 1", city: "São Paulo" });
    expect(a.source).toBe("osm"); expect(a.pharmacies[0]!.name).toBe("Drogaria Teste");
    expect(a.home).toEqual({ lat: -23.56, lon: -46.65 });
    await p.nearby({ address: "Rua X, 1", city: "São Paulo" });
    expect(calls.filter((c) => c.includes("nominatim"))).toHaveLength(1); // 2a chamada usa o cache
    expect(calls.some((c) => c.includes("mirror-ruim"))).toBe(true);
    expect(uaOk).toBe(true);
    expect(calls.join(" ")).not.toMatch(/Jos[eé]/);
  });
});

suite("integracao: preco falha mas farmacias vem (e vice-versa)", () => {
  async function setup(prices: PriceProvider, pharmacies: PharmacyProvider) {
    let clock = new Date("2026-11-15T17:00:00Z");
    const db = await h.fresh();
    const sent: string[] = [];
    const notifier: Notifier = { async send(_to, text) { sent.push(text); return { ok: true }; } };
    const cfg = loadConfig({ OSM: "0" });
    const { app, deps } = buildApp({ cfg, store: db, now: () => clock, notifier, prices, pharmacies });
    return { app, deps, sent, adv: (s: number) => { clock = new Date(clock.getTime() + s * 1000); } };
  }
  const ph: PharmacyProvider = { async nearby() { return { source: "osm", pharmacies: [{ name: "Drogasil", address: "Av. Paulista, 995", distance_m: 63, route_url: "https://maps/x" }] }; } };
  const failing: PriceProvider = { async search() { throw new Error("no_verified_offers"); } };
  const okPrice: PriceProvider = { async search() { return { offers: [{ store: "Loja", price_brl: 10, url: "https://l.com" }], source: "web", found_at: "2026-11-15T17:00:00Z" }; } };

  it("sem preco: avisa que nao achou, mas lista farmacias reais com rota", async () => {
    const { app, deps, sent, adv } = await setup(failing, ph);
    await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "A Losartana tá acabando." } });
    adv(11); await runDueActions(deps);
    expect(sent[0]).toContain("Não consegui buscar ofertas de preço agora.");
    expect(sent[0]).toContain("• Drogasil — Av. Paulista, 995 (63 m)\nRota: https://maps/x");
    expect(sent[0]).not.toContain("EXEMPLO");
  });
  it("preco real e rotulado como 'encontradas na web... podem mudar'", async () => {
    const { app, deps, sent, adv } = await setup(okPrice, ph);
    await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "A Losartana tá acabando." } });
    adv(11); await runDueActions(deps);
    expect(sent[0]).toContain("Preços encontrados na web");
    expect(sent[0]).toContain("podem mudar");
    expect(sent[0]).toContain("Loja — *R$ 10,00*");
  });
  it("os dois falham => acao failed (e da pra tentar de novo)", async () => {
    const bad: PharmacyProvider = { async nearby() { throw new Error("overpass_unavailable"); } };
    const { app, deps } = await setup(failing, bad);
    await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "A Losartana tá acabando." } });
    deps.now = () => new Date("2026-11-15T17:01:00Z"); await runDueActions(deps);
    const acts = (await app.inject({ method: "GET", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/actions` })).json();
    expect(acts.find((a: any) => a.kind === "price_quote").status).toBe("failed");
  });
});

suite("painel e interface", () => {
  it("dashboard agrega eventos de hoje, resumo, tarefas, mensagens", async () => {
    let clock = new Date("2026-11-15T17:00:00Z");
    const db = await h.fresh();
    const cfg = loadConfig({ OSM: "0" });
    const { app, deps } = buildApp({ cfg, store: db, now: () => clock });
    await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "Tô com dor no joelho." } });
    await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "A Losartana tá acabando." } });
    clock = new Date(clock.getTime() + 11000); await runDueActions(deps);
    const d = (await app.inject({ method: "GET", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/dashboard` })).json();
    expect(d.elder.name).toBe("Seu José");
    expect(d.events_today.map((e: any) => e.type).sort()).toEqual(["medication_out", "pain"]);
    expect(d.todos).toHaveLength(1); expect(d.outbox.length).toBe(3);
    expect(d.week.text).toContain("1 relato de dor (joelho 1)");
    expect((await app.inject({ method: "GET", url: "/api/voice/v1/elders/nao_existe/dashboard" })).statusCode).toBe(404);
  });
  it("laboratorio em /voice-lab (aponta para as rotas desta API); reset e TTS ficam protegidos", async () => {
    const db = await h.fresh();
    const { app } = buildApp({ cfg: loadConfig({ OSM: "0", DEV_TOOLS: "0" }), store: db });
    registerLab(app, { personId: "person_seu_jose" });
    for (const [u, needle] of [["/voice-lab/", "Nolie"], ["/voice-lab/watch", "Relógio simulado"], ["/voice-lab/demo", "Demo ponta a ponta"], ["/voice-lab/real", "Relógio simulado + UI real"], ["/voice-lab/painel", "Painel"], ["/voice-lab/ui/nolie.css", "--purple"]] as const) {
      const r = await app.inject({ method: "GET", url: u });
      expect(r.statusCode).toBe(200); expect(r.body).toContain(needle);
    }
    // the pages call the routes of this API and the person of the demo, not the stand-alone service
    const watch = (await app.inject({ method: "GET", url: "/voice-lab/watch" })).body;
    expect(watch).toContain("/api/voice/v1/");
    expect(watch).not.toMatch(/['"`]\/v1\//);
    expect(watch).not.toContain("elder_jose");
    expect(watch).toContain("person_seu_jose");
    // the page with the REAL web app next to the simulated wristband points at the configured web origin
    const real = (await app.inject({ method: "GET", url: "/voice-lab/real" })).body;
    expect(real).toContain("http://localhost:5173/agente");
    expect(real).not.toContain("__WEB_URL__");
    expect(real).not.toContain("elder_jose");
    const custom = buildApp({ cfg: loadConfig({ OSM: "0" }), store: db });
    registerLab(custom.app, { personId: "person_seu_jose", webUrl: "https://nolie.example/" });
    expect((await custom.app.inject({ method: "GET", url: "/voice-lab/real" })).body).toContain('src="https://nolie.example/agente"');
    expect((await app.inject({ method: "GET", url: "/voice-lab/ui/..%2Fpackage.json" })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/api/voice/v1/dev/reset", payload: { elder_id: DEMO_ELDER_ID } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/voice/v1/tts", payload: { text: "oi" } })).statusCode).toBe(501);
  });
  it("reset limpa so os relatos do idoso e PUT atualiza endereco", async () => {
    const db = await h.fresh();
    const { app } = buildApp({ cfg: loadConfig({ OSM: "0" }), store: db });
    await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "Tô com dor no joelho." } });
    await app.inject({ method: "PUT", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}`, payload: { address: "Av. Paulista, 1000", city: "São Paulo" } });
    await app.inject({ method: "POST", url: "/api/voice/v1/dev/reset", payload: { elder_id: DEMO_ELDER_ID } });
    expect(await db.count("events")).toBe(0);
    expect((await one(db, "elders"))!.address).toBe("Av. Paulista, 1000");
    expect(await db.count("contacts")).toBe(3);
  });
});

suite("verificador ao vivo", () => {
  it("monta cabecalho WAV 16 kHz mono 16 bits correto", async () => {
    const w = pcm16ToWav(Buffer.alloc(100));
    expect(w.length).toBe(144);
    expect(w.toString("ascii", 0, 4)).toBe("RIFF");
    expect(w.readUInt32LE(24)).toBe(16000);
    expect(w.readUInt16LE(34)).toBe(16);
    expect(w.readUInt32LE(40)).toBe(100);
  });
});
