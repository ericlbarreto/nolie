import { describe, expect, it } from "vitest";
import { backoffMs, createRetryQueue, retryable } from "./retry";

describe("backoffMs", () => {
  it("doubles from 2 s and stops at 60 s", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map((a) => backoffMs(a))).toEqual([2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
  });
});

describe("createRetryQueue", () => {
  it("a failed phrase waits for its backoff before it is due again", () => {
    const q = createRetryQueue<string>();
    q.add("a", 100, 0);
    expect(q.due(1999)).toEqual([]);
    const [item] = q.due(2000);
    expect(item?.payload).toBe("a");
    expect(q.size()).toBe(1);
  });

  it("taking an item lends it out: it is not due twice while its upload runs", () => {
    const q = createRetryQueue<string>();
    q.add("a", 100, 0);
    expect(q.due(5000)).toHaveLength(1);
    expect(q.due(9000)).toHaveLength(0);
  });

  it("a retry that fails again waits longer", () => {
    const q = createRetryQueue<string>();
    const { id } = q.add("a", 100, 0);
    q.due(2000);
    q.fail(id, 2000);
    expect(q.due(5999)).toEqual([]);
    expect(q.due(6000)).toHaveLength(1);
  });

  it("done removes it", () => {
    const q = createRetryQueue<string>();
    const { id } = q.add("a", 100, 0);
    q.due(2000);
    q.done(id);
    expect(q.size()).toBe(0);
    expect(q.bytes()).toBe(0);
  });

  it("drops the oldest phrases past 20 items", () => {
    const q = createRetryQueue<number>();
    const dropped: number[] = [];
    for (let i = 0; i < 23; i++) dropped.push(...q.add(i, 10, 0).dropped);
    expect(dropped).toEqual([0, 1, 2]);
    expect(q.size()).toBe(20);
  });

  it("drops the oldest phrases past the byte budget, but always keeps the newest", () => {
    const q = createRetryQueue<string>({ maxBytes: 250 });
    q.add("a", 100, 0);
    q.add("b", 100, 0);
    expect(q.add("c", 100, 0).dropped).toEqual(["a"]);
    expect(q.bytes()).toBe(200);
    expect(q.add("huge", 999, 0).dropped).toEqual(["b", "c"]);
    expect(q.size()).toBe(1);
  });

  it("dropping an item that is out for upload just forgets it", () => {
    const q = createRetryQueue<string>({ maxItems: 1 });
    const { id } = q.add("a", 10, 0);
    q.due(2000);
    q.add("b", 10, 0);
    q.fail(id, 2000); // no longer in the queue: ignored
    expect(q.size()).toBe(1);
  });

  it("now() makes every waiting phrase due at once (the browser came back online)", () => {
    const q = createRetryQueue<string>();
    q.add("a", 10, 0);
    q.add("b", 10, 0);
    q.now(100);
    expect(q.due(100).map((i) => i.payload)).toEqual(["a", "b"]);
  });

  it("nextAt says when to wake up next", () => {
    const q = createRetryQueue<string>();
    expect(q.nextAt()).toBeUndefined();
    q.add("a", 10, 1000);
    expect(q.nextAt()).toBe(3000);
  });
});

describe("retryable", () => {
  it("network errors, timeouts, rate limits and server errors are worth retrying; a rejected phrase is not", () => {
    expect([0, 408, 429, 500, 502, 503].map(retryable)).toEqual([true, true, true, true, true, true]);
    expect([400, 401, 403, 404, 413, 422].map(retryable)).toEqual([false, false, false, false, false, false]);
  });
});
