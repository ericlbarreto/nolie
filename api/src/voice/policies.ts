import { shortWhen } from "./datetime.js";
import { VOICE_PREFIX } from "./paths.js";
import { buildCheckerText, sendToContacts, type Deps } from "./engine.js";
import { appointmentChecklist } from "./summary.js";

/**
 * Decisoes que dependem do TEMPO e do que foi escutado (rodam no worker, sem ninguem apertar nada).
 * Cada uma e idempotente por reivindicacao atomica no banco: varios workers podem rodar juntos.
 * Continuam sendo regras fixas; nenhuma interpreta saude.
 */

/** Cuidador nao respondeu em N min: lembrete para os cuidadores. A acao continua retida. */
export async function remindStaleChecks(deps: Deps): Promise<number> {
  const { store, cfg } = deps;
  const nowIso = deps.now().toISOString();
  const olderThan = new Date(deps.now().getTime() - cfg.checkReminderMin * 60_000).toISOString();
  let n = 0;
  for (const a of await store.staleCheckerRequests(olderThan)) {
    if (!(await store.claimCheckerReminder(a.id, nowIso))) continue;
    const elder = await store.getElder(a.elder_id);
    const ev = await store.getEvent(a.event_id);
    if (!elder || !ev) continue;
    const checkers = await store.checkersOf(elder.id);
    if (!checkers.length) continue;
    const text = buildCheckerText(elder.name, ev, ev.details, `${cfg.baseUrl}${VOICE_PREFIX}/c/${a.check_token}`, true);
    await sendToContacts(deps, elder, a.id, checkers, text);
    n++;
  }
  return n;
}

/** Consulta nas proximas `eveHours`: avisa a familia com o que ele contou desde a ultima consulta. */
export async function remindUpcomingAppointments(deps: Deps): Promise<number> {
  const { store, cfg } = deps;
  const now = deps.now();
  const until = new Date(now.getTime() + cfg.eveHours * 3600_000);
  let n = 0;
  for (const ap of await store.appointmentsDueEve(now.toISOString(), until.toISOString())) {
    if (!(await store.claimAppointmentEve(ap.id))) continue;
    const elder = await store.getElder(ap.elder_id);
    const ck = await appointmentChecklist(store, ap.id);
    if (!elder || !ck) continue;
    const lines = [`Lembrete Nolie: ${ap.title.toLowerCase()} de ${elder.name} ${shortWhen(ap.starts_at)} (nas próximas ${cfg.eveHours} h).`];
    if (ck.items.length) {
      lines.push("O que ele contou desde a última consulta (frases dele):");
      ck.items.slice(0, 8).forEach((i) => lines.push(`- ${i.text}`));
      if (ck.items.length > 8) lines.push(`... e mais ${ck.items.length - 8}.`);
    } else lines.push("Nada registrado desde a última consulta.");
    if (ck.pending_todos.length) lines.push("Ainda pendente: " + ck.pending_todos.join("; ") + ".");
    lines.push("Lista do que foi dito. Não é orientação médica.");
    await sendToContacts(deps, elder, ap.id, await store.contactsOf(elder.id), lines.join("\n"));
    n++;
  }
  return n;
}

export async function runPolicies(deps: Deps): Promise<{ stale_checks: number; appointment_eve: number }> {
  return { stale_checks: await remindStaleChecks(deps), appointment_eve: await remindUpcomingAppointments(deps) };
}
