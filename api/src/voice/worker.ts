import type { Deps } from "./engine.js";
import { recoverStuckActions, runDueActions, runDueReminders } from "./engine.js";
import { recoverStuckAnalyses, runPendingAnalyses } from "./ingest.js";
import { runPolicies } from "./policies.js";

export interface WorkerHandle {
  /** Para os temporizadores e espera o que ja estava em andamento terminar. */
  stop(): Promise<void>;
}

/**
 * Worker: ANALISA as falas guardadas (extrai, decide, planeja), executa as acoes decididas a partir da escuta, envia lembretes e aplica as politicas de tempo.
 * Pode rodar embutido na API (padrao) ou como processo proprio (`npm run worker`, WORKER=external na API).
 * Seguro com varios processos ao mesmo tempo: todo estado disputado e reivindicado de forma atomica no Mongo.
 */
export async function startWorker(deps: Deps, o: { everyMs?: number; remindersEveryMs?: number; analysisEveryMs?: number; policiesEveryMs?: number; /** More periodic jobs (the proactive agent). */ extra?: { name: string; everyMs: number; run: () => Promise<unknown> }[]; log?: (m: string) => void } = {}): Promise<WorkerHandle> {
  const log = o.log ?? (() => {});
  const inflight = new Set<Promise<unknown>>();
  const track = (p: Promise<unknown>, what: string) => {
    const t = p.catch((e) => console.error(`worker(${what}):`, (e as Error).message)).finally(() => inflight.delete(t));
    inflight.add(t);
  };
  const recovered = (await recoverStuckActions(deps)) + (await recoverStuckAnalyses(deps));
  if (recovered) log(`worker: ${recovered} item(ns) preso(s) devolvido(s) a fila`);
  // analise das falas (extrair, decidir, planejar): rapida, para o ack chegar logo
  const analysis = setInterval(() => track(runPendingAnalyses(deps), "analises"), o.analysisEveryMs ?? 300);
  const fast = setInterval(() => {
    track(runDueActions(deps), "acoes");
  }, o.everyMs ?? 1000);
  const reminders = setInterval(() => track(runDueReminders(deps), "lembretes"), o.remindersEveryMs ?? 5000); // precisao de segundos nao importa
  const slow = setInterval(() => track(runPolicies(deps), "politicas"), o.policiesEveryMs ?? 30_000);
  const extras = (o.extra ?? []).map((x) => setInterval(() => track(x.run(), x.name), x.everyMs));
  return {
    async stop() {
      clearInterval(fast);
      clearInterval(analysis);
      clearInterval(reminders);
      clearInterval(slow);
      extras.forEach(clearInterval);
      await Promise.allSettled([...inflight]);
    },
  };
}
