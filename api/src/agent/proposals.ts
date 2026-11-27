import type { AgentStore } from "./store.js";

/** What a confirmed proposal may do. The caller builds it over the real stores; nothing else writes. */
export interface WritePort {
  createTask(personId: string, text: string): Promise<void>;
  claimTask(personId: string, taskId: string, caregiverId: string): Promise<boolean>;
  markDone(personId: string, taskId: string, caregiverId: string): Promise<boolean>;
}

export type ExecuteResult = { ok: true; label: string; done: boolean } | { ok: false; error: "not_found" | "expired_or_taken" | "failed" };

/** Confirms or cancels a proposal. The take is atomic: it runs at most once, only for the caregiver it was offered to. */
export async function executeProposal(store: AgentStore, port: WritePort, id: string, caregiverId: string, now: Date, decision: "confirm" | "cancel"): Promise<ExecuteResult> {
  const taken = await store.takeProposal(id, caregiverId, decision === "confirm" ? "done" : "cancelled", now);
  if (!taken) return (await store.getProposal(id)) ? ({ ok: false, error: "expired_or_taken" } as const) : ({ ok: false, error: "not_found" } as const);
  if (decision === "cancel") return { ok: true, label: taken.label, done: false } as const;
  try {
    const ran =
      taken.kind === "create_task" ? (await port.createTask(taken.personId, taken.payload.text!), true)
      : taken.kind === "claim_task" ? await port.claimTask(taken.personId, taken.payload.task_id!, caregiverId)
      : await port.markDone(taken.personId, taken.payload.task_id!, caregiverId);
    return ran ? ({ ok: true, label: taken.label, done: true } as const) : ({ ok: false, error: "failed" } as const);
  } catch {
    return { ok: false, error: "failed" } as const;
  }
}
