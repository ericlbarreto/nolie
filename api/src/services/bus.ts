import type { LiveMessage } from "@nolie/shared";

/**
 * Who a live message is about, when the publisher knows it and the message itself does not say (a location from
 * an evaluator's phone). Server-side only: it is never sent to a dashboard.
 */
export interface LiveTag {
  personId?: string;
}

type Handler = (message: LiveMessage, tag?: LiveTag) => void;

/**
 * In-memory publish/subscribe for the hackathon (docs/19-api-design.md).
 * If the server ever runs on more than one instance, swap this for a
 * cross-instance pub/sub (for example Redis) behind the same two methods.
 */
export class EventBus {
  private handlers = new Set<Handler>();

  publish(message: LiveMessage, tag?: LiveTag): void {
    for (const handler of this.handlers) {
      try {
        handler(message, tag);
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
