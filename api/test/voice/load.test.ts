import { afterAll, beforeAll,  expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { loadVoiceConfig as loadConfig } from "../../src/voice/config.js";
import { DEMO_ELDER_ID, seedDemo, Store } from "../../src/voice/store.js";
import { buildVoiceApp as buildApp, useMongo, suite } from "./harness.js";

const h = useMongo();
beforeAll(() => h.start(), 180_000);
afterAll(() => h.stop());

async function monitored() {
  const counts: string[] = [];
  const store = await Store.connect(h.uri(), "t_" + randomBytes(4).toString("hex"), { onCommand: (n) => counts.push(n) });
  await seedDemo(store);
  const { app } = buildApp({ cfg: loadConfig({ OSM: "0", WORKER: "external" }), store });
  const say = (text: string) => app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text } });
  const measure = async (url: string) => { counts.length = 0; await app.inject({ method: "GET", url }); return counts.filter((c) => !["hello", "isMaster", "ping", "endSessions"].includes(c)).length; };
  return { app, store, say, measure };
}

suite("carga: consultas ao banco por requisicao do painel", () => {
  it("o dashboard faz poucas consultas e NAO cresce com a quantidade de relatos (sem N+1)", async () => {
    const { say, measure } = await monitored();
    for (let i = 0; i < 3; i++) await say("Tô com dor no joelho.");
    const few = await measure(`/api/voice/v1/elders/${DEMO_ELDER_ID}/dashboard`);
    for (let i = 0; i < 40; i++) await say("Tô com dor no joelho.");
    const many = await measure(`/api/voice/v1/elders/${DEMO_ELDER_ID}/dashboard`);
    expect(many).toBeLessThanOrEqual(20); // antes: ~1 por relato (mais de 80)
    expect(many - few).toBeLessThanOrEqual(2); // constante, nao proporcional aos relatos
  });
  it("o status de acoes por ids faz 1 consulta e nao devolve o historico inteiro", async () => {
    const { say, measure, app } = await monitored();
    const r = (await say("O remédio da pressão tá acabando.")).json();
    const ids = r.actions.map((a: any) => a.id).join(",");
    for (let i = 0; i < 20; i++) await say("O remédio da pressão tá acabando.");
    expect(await measure(`/api/voice/v1/elders/${DEMO_ELDER_ID}/actions?ids=${ids}`)).toBeLessThanOrEqual(2);
    const body = (await app.inject({ method: "GET", url: `/api/voice/v1/elders/${DEMO_ELDER_ID}/actions?ids=${ids}` })).json();
    expect(body).toHaveLength(r.actions.length);
  });
  it("duas leituras seguidas do dashboard dentro de 1 s reaproveitam o resultado (coalescencia)", async () => {
    const { measure } = await monitored();
    const first = await measure(`/api/voice/v1/elders/${DEMO_ELDER_ID}/dashboard`);
    const second = await measure(`/api/voice/v1/elders/${DEMO_ELDER_ID}/dashboard`);
    expect(first).toBeGreaterThan(0);
    expect(second).toBe(0);
  });
});
