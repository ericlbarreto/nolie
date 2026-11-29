import type { Repository } from "../db/repository.js";
import type { Onboarding } from "./service.js";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export interface ExpiryResult {
  /** Idle demo persons retired now. */
  expired: number;
  /** Recently deactivated demo persons erased again (late rows swept, a crashed erase finished). */
  finished: number;
  /** Persons whose retirement or erase threw (each one is tried again on the next run). */
  failed: number;
}

interface ExpiryDeps {
  onboarding: Onboarding;
  repo: Repository;
  /** The summary of a run that did something (info). */
  log?: (message: string) => void;
  /** Failures: one person, or a whole run (warn). Defaults to `log`. */
  warn?: (message: string) => void;
}

/**
 * One run of the idle expiry (evaluator mode). First every active demo person not used for `ttlDays` is retired
 * (`Onboarding.retire`: deactivate, close its sockets, erase). Then every demo person deactivated within the last
 * `ttlDays` is erased again (`Onboarding.finishRetire`): rows an analysis still in flight wrote after "Sair", and an
 * erase a crash left half done, are gone within the hour. One person failing never stops the others.
 */
export async function expireIdleDemoPersons(o: ExpiryDeps, now: Date, ttlDays: number): Promise<ExpiryResult> {
  const cutoff = new Date(now.getTime() - ttlDays * DAY_MS);
  const result: ExpiryResult = { expired: 0, finished: 0, failed: 0 };
  const failed = (personId: string, error: unknown) => {
    result.failed++;
    (o.warn ?? o.log)?.(`expiry: ${personId} not retired (${error instanceof Error ? error.name : "error"})`);
  };

  const retired = new Set<string>();
  for (const idle of await o.repo.listDemoPersonsIdleSince(cutoff)) {
    const personId = idle.person_id;
    try {
      // Read again: a session may have used it (or the evaluator left) since the listing.
      const demo = (await o.repo.getPerson(personId))?.demo;
      if (!demo?.active || demo.last_used_at >= cutoff) continue;
      retired.add(personId);
      await o.onboarding.retire(personId);
      result.expired++;
    } catch (error) {
      failed(personId, error);
    }
  }

  for (const personId of await o.repo.listInactiveDemoPersonIdsSince(cutoff)) {
    if (retired.has(personId)) continue;
    try {
      await o.onboarding.finishRetire(personId);
      result.finished++;
    } catch (error) {
      failed(personId, error);
    }
  }
  return result;
}

/**
 * Runs the expiry once at start, then every `everyMs` (default hourly). A run still going when the next is due
 * makes that one skip. `stop()` clears the timer (a run in progress finishes on its own).
 */
export function startDemoExpiry(o: ExpiryDeps & { ttlDays: number; everyMs?: number; now: () => Date }): { stop(): void } {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const { expired, finished, failed } = await expireIdleDemoPersons(o, o.now(), o.ttlDays);
      // `finished` is non-zero every hour for `ttlDays` after any leave: only a real expiry or a failure is worth a line.
      if (expired > 0 || failed > 0) o.log?.(`expiry: ${expired} idle demo persons expired, ${finished} finished, ${failed} failed`);
    } catch (error) {
      (o.warn ?? o.log)?.(`expiry: run failed (${error instanceof Error ? error.name : "error"})`);
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(() => void run(), o.everyMs ?? HOUR_MS);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
