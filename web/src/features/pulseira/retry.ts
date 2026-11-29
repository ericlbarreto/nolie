/**
 * Phrases whose upload failed, kept in memory (never persisted) and retried with backoff.
 * Pure: the caller passes the clock and runs the uploads. Bounded so a long outage cannot fill the phone:
 * past `maxItems` or `maxBytes` the oldest phrases are dropped first (the newest one is always kept).
 */
export const RETRY_MAX_ITEMS = 20;
export const RETRY_MAX_BYTES = 3 * 1024 * 1024;
const BASE_MS = 2000;
const CAP_MS = 60_000;

/** Wait before retry number `attempt` (1-based): 2 s, 4 s, 8 s … at most 60 s. */
export function backoffMs(attempt: number): number {
  return Math.min(CAP_MS, BASE_MS * 2 ** Math.max(0, attempt - 1));
}

export type RetryItem<T> = { id: number; payload: T; size: number; attempts: number; nextAt: number; out: boolean };

export function createRetryQueue<T>(o: { maxItems?: number; maxBytes?: number } = {}) {
  const maxItems = o.maxItems ?? RETRY_MAX_ITEMS;
  const maxBytes = o.maxBytes ?? RETRY_MAX_BYTES;
  let items: RetryItem<T>[] = [];
  let seq = 0;
  const bytes = () => items.reduce((s, i) => s + i.size, 0);
  const find = (id: number) => items.find((i) => i.id === id);

  return {
    /** Keeps a phrase whose upload just failed; returns its id and the payloads dropped to make room. */
    add(payload: T, size: number, now: number): { id: number; dropped: T[] } {
      const id = ++seq;
      items.push({ id, payload, size, attempts: 1, nextAt: now + backoffMs(1), out: false });
      const dropped: T[] = [];
      while (items.length > 1 && (items.length > maxItems || bytes() > maxBytes)) dropped.push(items.shift()!.payload);
      return { id, dropped };
    },
    /** The items whose wait is over; they are lent out until `done` or `fail`. */
    due(now: number): RetryItem<T>[] {
      const ready = items.filter((i) => !i.out && i.nextAt <= now);
      for (const i of ready) i.out = true;
      return ready;
    },
    /** The retry failed again: wait longer. Ignored if the item was dropped meanwhile. */
    fail(id: number, now: number): void {
      const i = find(id);
      if (!i) return;
      i.out = false;
      i.attempts++;
      i.nextAt = now + backoffMs(i.attempts);
    },
    done(id: number): void { items = items.filter((i) => i.id !== id); },
    /** Everything waiting becomes due now (the browser reported `online`). */
    now(now: number): void { for (const i of items) if (!i.out) i.nextAt = now; },
    nextAt(): number | undefined {
      const waits = items.filter((i) => !i.out).map((i) => i.nextAt);
      return waits.length ? Math.min(...waits) : undefined;
    },
    size: () => items.length,
    bytes,
  };
}

/** Whether an upload that failed with this HTTP status (0 = no network) is worth sending again. */
export function retryable(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}
