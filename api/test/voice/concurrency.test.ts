import { afterAll, beforeAll,  expect, it } from "vitest";
import { loadVoiceConfig as loadConfig } from "../../src/voice/config.js";
import { DEMO_ELDER_ID } from "../../src/voice/store.js";
import { buildVoiceApp as buildApp, useMongo, suite } from "./harness.js";
import { recoverStuckActions, runDueActions } from "../../src/voice/engine.js";
import type { Notifier, PriceProvider, PriceResult } from "../../src/voice/providers.js";

const h = useMongo();
beforeAll(() => h.start(), 180_000);
afterAll(() => h.stop());

async function setup(prices?: PriceProvider) {
  let clock = new Date("2026-11-15T17:00:00Z");
  const db = await h.fresh();
  const sent: string[] = [];
  const notifier: Notifier = { async send(_to, text) { sent.push(text); return { ok: true }; } };
  const { app, deps } = buildApp({ cfg: loadConfig({ OSM: "0" }), store: db, now: () => clock, notifier, prices });
  const say = (text: string) => app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text } });
  return { db, deps, sent, say, adv: (s: number) => { clock = new Date(clock.getTime() + s * 1000); } };
}
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

suite("concorrencia do motor de acoes", () => {
  it("busca de preco lenta de um relato NAO atrasa o WhatsApp de outro", async () => {
    let release!: (r: PriceResult) => void;
    const slow = new Promise<PriceResult>((res) => { release = res; });
    const { deps, sent, say, adv } = await setup({ search: () => slow });
    await say("O remédio da pressão tá acabando."); // price_quote (lento) -> whatsapp -> todo
    await say("Esqueci de tomar o remédio da pressão."); // so whatsapp
    adv(11);
    const running = runDueActions(deps);
    for (let i = 0; i < 150 && !sent.some((t) => t.includes("esqueceu de tomar")); i++) await tick(20); // espera a condicao (nao um tempo fixo)
    // enquanto o preco do 1o relato espera a rede, o aviso do 2o ja saiu
    expect(sent.some((t) => t.includes("esqueceu de tomar"))).toBe(true);
    expect(sent.some((t) => t.includes("remédio acabou"))).toBe(false);
    release({ offers: [{ store: "L", price_brl: 1, url: "https://l.com" }], source: "web", found_at: "2026-11-15T17:00:11Z" });
    await running;
    // dentro do mesmo relato a ordem foi respeitada: o WhatsApp saiu depois do preco, com a oferta
    const acabou = sent.filter((t) => t.includes("remédio acabou"));
    expect(acabou.length).toBe(3);
    expect(acabou[0]).toContain("Ofertas encontradas na web");
  });

  it("dois ticks ao mesmo tempo nao executam a mesma acao duas vezes", async () => {
    const { deps, sent, say, adv } = await setup();
    await say("O remédio da pressão tá acabando.");
    adv(11);
    await Promise.all([runDueActions(deps), runDueActions(deps), runDueActions(deps)]);
    expect(sent).toHaveLength(3); // 3 contatos, uma unica vez
  });

  it("acoes presas em 'running' por uma queda do processo voltam para a fila", async () => {
    const { db, deps, sent, say, adv } = await setup();
    await say("O remédio da pressão tá acabando.");
    adv(11);
    // simula o processo caindo no meio: acoes "running" desde as 16:00 (ha mais de 1 h)
    await db.db.collection("voice_actions").updateMany({}, { $set: { status: "running", running_since: "2026-11-15T16:00:00.000Z" } });
    expect(await runDueActions(deps)).toBe(0); // presas: nao rodam sozinhas
    expect(await recoverStuckActions(deps)).toBe(3);
    await runDueActions(deps);
    expect(sent).toHaveLength(3);
  });

  it("um worker novo NAO rouba acao que outro worker vivo acabou de comecar", async () => {
    const { db, deps, say, adv } = await setup();
    await say("O remédio da pressão tá acabando.");
    adv(11);
    const recent = new Date(deps.now().getTime() - 10_000).toISOString(); // comecou ha 10 s
    await db.db.collection("voice_actions").updateMany({}, { $set: { status: "running", running_since: recent } });
    expect(await recoverStuckActions(deps)).toBe(0); // dentro do prazo de 120 s: intocada
    expect(await db.count("actions", { status: "running" })).toBe(3);
  });
});
