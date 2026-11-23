import type { Recado, Task } from "./data";
import { taskStatus, type TaskStatus } from "./state";

/** How many items each card on the home shows. The rest is one click away on the list page. */
export const HOME_LIMIT = 3;

const TASK_WEIGHT: Record<TaskStatus, number> = { open: 3, group: 2, owned: 1, done: 0 };

/**
 * Most important first: nobody has it, then asked in the family group, then someone is on it. Done comes last.
 * Inside the same level the order of the list stays (the server sends the newest first).
 */
export function rankTasks(tasks: Task[]): Task[] {
  return tasks
    .map((t, i) => ({ t, i }))
    .sort((a, b) => TASK_WEIGHT[taskStatus(b.t)] - TASK_WEIGHT[taskStatus(a.t)] || a.i - b.i)
    .map((x) => x.t);
}

/** 3 = emergency, 2 = waits for a caregiver or failed, 0 = ordinary. Read from the text the server already sends. */
export function recadoWeight(r: Recado): number {
  if (r.importance !== undefined) return r.importance; // decided by the server; the text below is only for the demo data
  if (/emerg/i.test(r.action)) return 3;
  if (/aguardando|falhou/i.test(r.status ?? "") || /confer[eê]ncia|falhou/i.test(r.action)) return 2;
  return 0;
}

/** What needs a person first, then the newest. Stable: the list arrives newest first. */
export function rankRecados(recados: Recado[]): Recado[] {
  return recados
    .map((r, i) => ({ r, i }))
    .sort((a, b) => recadoWeight(b.r) - recadoWeight(a.r) || a.i - b.i)
    .map((x) => x.r);
}

/** "R$ 2,89" → 2.89, to find the cheapest offer. */
export const priceValue = (price: string) => Number(price.replace(/[^\d,]/g, "").replace(",", ".")) || Number.POSITIVE_INFINITY;
