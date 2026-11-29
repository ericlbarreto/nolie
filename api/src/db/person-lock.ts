/**
 * Runs the writes to one person's family and escalation policy one at a time, so two changes made at once
 * cannot each pass their checks and together leave nobody to warn. In memory: one API process per database.
 */
const queues = new Map<string, Promise<unknown>>();

export async function withPersonLock<T>(personId: string, fn: () => Promise<T>): Promise<T> {
  const previous = queues.get(personId) ?? Promise.resolve();
  const run = previous.then(fn); // `previous` never rejects (see `tail`)
  const tail = run.catch(() => undefined);
  queues.set(personId, tail);
  try {
    return await run;
  } finally {
    // The last one out cleans up, so the map does not grow with every person ever seen.
    if (queues.get(personId) === tail) queues.delete(personId);
  }
}
