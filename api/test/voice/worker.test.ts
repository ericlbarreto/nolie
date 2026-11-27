import { afterAll, beforeAll,  expect, it } from "vitest";
import { loadVoiceConfig as loadConfig } from "../../src/voice/config.js";
import { buildDeps } from "../../src/voice/deps.js";
import { confirmEvent, runDueActions, type Deps } from "../../src/voice/engine.js";
import { remindStaleChecks, remindUpcomingAppointments } from "../../src/voice/policies.js";
import type { Notifier } from "../../src/voice/providers.js";
import { DEMO_ELDER_ID } from "../../src/voice/store.js";
import { startWorker } from "../../src/voice/worker.js";
import { buildVoiceApp as buildApp, all, one, useMongo, suite } from "./harness.js";

const h = useMongo();
beforeAll(() => h.start(), 180_000);
afterAll(() => h.stop());

const mkNotifier = () => {
  const sent: Array<{ to: string; text: string }> = [];
  const notifier: Notifier = { async send(to, text) { sent.push({ to: to.name, text }); return { ok: true, id: "t" }; } };
  return { sent, notifier };
};

async function setup(extra: Record<string, string> = {}) {
  let clock = new Date("2026-11-15T17:00:00Z"); // domingo 14:00 SP
  const store = await h.fresh();
  const { sent, notifier } = mkNotifier();
  const cfg = loadConfig({ OSM: "0", ...extra });
  const { app, deps } = buildApp({ cfg, store, now: () => clock, notifier });
  const say = (text: string, more: Record<string, unknown> = {}) => app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text, ...more } }).then((r) => r.json());
  return { store, sent, say, deps, app, adv: (s: number) => { clock = new Date(clock.getTime() + s * 1000); }, setClock: (iso: string) => { clock = new Date(iso); } };
}

suite("politica: conferencia sem resposta", () => {
  it("apos 30 min lembra os cuidadores (repetindo a pergunta), uma unica vez, e a acao continua retida", async () => {
    const { deps, sent, say, adv, store } = await setup();
    await say("Faltou o remédio.");
    await runDueActions(deps); // pergunta -> Maria e Pedro
    expect(sent.map((s) => s.to).sort()).toEqual(["Maria", "Pedro"]);
    adv(29 * 60);
    expect(await remindStaleChecks(deps)).toBe(0); // ainda dentro do prazo
    adv(2 * 60);
    expect(await remindStaleChecks(deps)).toBe(1);
    const lembretes = sent.slice(2);
    expect(lembretes.map((s) => s.to).sort()).toEqual(["Maria", "Pedro"]);
    expect(lembretes[0]!.text).toContain("ainda preciso da sua resposta");
    expect(lembretes[0]!.text).toContain("Qual remédio é?");
    expect(lembretes[0]!.text).toContain("/api/voice/c/chk_");
    expect(await remindStaleChecks(deps)).toBe(0); // nao repete
    expect(await store.count("actions", { status: "needs_confirmation" })).toBe(3); // continua retida
  });
  it("se o cuidador ja respondeu, nao incomoda", async () => {
    const { deps, sent, say, adv } = await setup();
    const r = await say("Minha consulta é na quinta."); // retida (sem hora); nao e de remedio
    await runDueActions(deps);
    await confirmEvent(deps, r.events[0].id, { fromChecker: true });
    const before = sent.length;
    adv(40 * 60);
    expect(await remindStaleChecks(deps)).toBe(0);
    expect(sent.length).toBe(before);
  });
});

suite("politica: aviso antes da consulta", () => {
  it("24 h antes manda a familia o que ele contou, com as frases dele, uma unica vez", async () => {
    const { deps, sent, say, adv, setClock } = await setup();
    await say("Tô com dor no joelho de novo.");
    await say("Preciso perguntar pro médico sobre o joelho.");
    await say("Minha consulta ficou pra quinta às três."); // quinta 19/11 15:00 SP = 18:00Z
    adv(11);
    await runDueActions(deps);
    const before = sent.length;
    expect(await remindUpcomingAppointments(deps)).toBe(0); // domingo: faltam mais de 24 h
    setClock("2026-11-18T19:00:00Z"); // quarta 16:00 SP: faltam 23 h
    expect(await remindUpcomingAppointments(deps)).toBe(1);
    const msgs = sent.slice(before);
    expect(msgs.map((m) => m.to).sort()).toEqual(["Ana", "Maria", "Pedro"]);
    expect(msgs[0]!.text).toMatch(/quinta-feira, \d\d\/\d\d às 15h/);
    expect(msgs[0]!.text).toContain('"Tô com dor no joelho de novo."');
    expect(msgs[0]!.text).toContain("Não é orientação médica");
    expect(msgs[0]!.text).not.toMatch(/causa|diagn|provável|normal/i);
    expect(await remindUpcomingAppointments(deps)).toBe(0);
  });
  it("consulta passada nao gera aviso", async () => {
    const { deps, say, adv, setClock } = await setup();
    await say("Minha consulta ficou pra quinta às três.");
    adv(11); await runDueActions(deps);
    setClock("2026-11-20T12:00:00Z");
    expect(await remindUpcomingAppointments(deps)).toBe(0);
  });
});

suite("worker: dois processos no mesmo banco", () => {
  it("API + worker disputando as mesmas acoes executam cada uma UMA vez", async () => {
    const clock = new Date("2026-11-15T17:00:00Z");
    const store1 = await h.fresh();
    const store2 = await h.second(store1);
    const a = mkNotifier(); const b = mkNotifier();
    const cfg = loadConfig({ OSM: "0" });
    const { app, deps: d1 } = buildApp({ cfg, store: store1, now: () => clock, notifier: a.notifier });
    const { deps: d2 } = buildDeps({ cfg, store: store2, now: () => clock, notifier: b.notifier });
    for (let i = 0; i < 5; i++) await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "Esqueci de tomar o remédio da pressão." } });
    d1.now = () => new Date(clock.getTime() + 11_000);
    d2.now = d1.now;
    const [x, y] = await Promise.all([runDueActions(d1), runDueActions(d2)]);
    expect(x + y).toBe(5); // 5 eventos, cada acao executada por um so processo
    expect(a.sent.length + b.sent.length).toBe(15); // 5 relatos x 3 contatos, nunca 30
    expect(await store1.count("actions", { status: "done" })).toBe(5);
  });

  it("startWorker executa sozinho e para limpo", async () => {
    const store = await h.fresh();
    const { sent, notifier } = mkNotifier();
    const cfg = loadConfig({ OSM: "0", COMMIT_WINDOW_S: "0" });
    const { app, deps } = buildApp({ cfg, store, notifier }); // relogio real
    const w = await startWorker(deps, { everyMs: 25, policiesEveryMs: 60_000 });
    await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: DEMO_ELDER_ID, text: "O doutor pediu exame de sangue." } });
    await new Promise((r) => setTimeout(r, 400));
    await w.stop();
    expect((await one(store, "todo_items"))!.text).toBe("Marcar exame de sangue");
    expect(await store.count("actions", { status: "done" })).toBe(3);
    expect(sent).toHaveLength(3); // exame: tarefa + lembrete (amanha) + aviso a familia
  });
});

suite("datas e fuso", () => {
  it("recorded_at com offset e normalizado para UTC e a consulta nao entra em conflito de fuso", async () => {
    const { say, store } = await setup();
    await say("Tô com dor no joelho.", { recorded_at: "2026-11-15T14:00:00-03:00" });
    expect((await one(store, "events"))!.occurred_at).toBe("2026-11-15T17:00:00.000Z");
    expect((await all(store, "events")).length).toBe(1);
  });
  it("starts_at_utc fica coerente com o horario de Sao Paulo", async () => {
    const { say, deps, adv, store } = await setup();
    await say("Minha consulta ficou pra quinta às três.");
    adv(11); await runDueActions(deps);
    const ap = (await one(store, "appointments"))!;
    expect(ap.starts_at).toBe("2026-11-19T15:00:00-03:00");
    expect(ap.starts_at_utc).toBe("2026-11-19T18:00:00.000Z");
  });
});
