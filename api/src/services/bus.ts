import type { LiveMessage } from "@nolie/shared";

type Handler = (message: LiveMessage) => void;

/**
 * In-memory publish/subscribe for the hackathon (docs/19-api-design.md).
 * If the server ever runs on more than one instance, swap this for a
 * cross-instance pub/sub (for example Redis) behind the same two methods.
 */
export class EventBus {
  private handlers = new Set<Handler>();

  publish(message: LiveMessage): void {
    for (const handler of this.handlers) {
      try {
        handler(message);
      } catch {
        // One broken subscriber must not stop the others.
      }
    }
  }

  /** Returns a function that removes the subscription. */
  subscribe(handler: Handler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }
}
