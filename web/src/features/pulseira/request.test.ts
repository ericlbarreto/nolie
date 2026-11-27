import { describe, expect, it } from "vitest";
import { ackReducer, initialAck } from "./ack";
import { audioQuery, pollStep, NOT_UNDERSTOOD } from "./request";

describe("audioQuery", () => {
  it("carries the person, source, trigger, time and async mode", () => {
    const q = new URLSearchParams(audioQuery({ recordedAt: 0, personId: "person_x" }));
    expect(Object.fromEntries(q)).toEqual({ elder_id: "person_x", source: "pulseira-web", trigger: "button", recorded_at: "1970-01-01T00:00:00.000Z", mode: "async" });
  });
  it("adds corrects_utterance_id only when set", () => {
    expect(audioQuery({ recordedAt: 0 })).not.toContain("corrects_utterance_id");
    expect(audioQuery({ recordedAt: 0, correctsUtteranceId: "u1" })).toContain("corrects_utterance_id=u1");
  });
});

describe("pollStep", () => {
  const result = { events: [], ack: { title: "a", subtitle: "b" } };
  it("done becomes a result", () => {
    expect(pollStep({ status: "done", transcript: "oi", result }, 0)).toEqual({ kind: "result", result, transcript: "oi" });
  });
  it("failed says it did not understand", () => {
    expect(pollStep({ status: "failed", transcript: "", result: null }, 0)).toEqual({ kind: "notice", text: NOT_UNDERSTOOD });
  });
  it("keeps polling while pending and gives up after 60 tries", () => {
    const pending = { status: "pending" as const, transcript: "", result: null };
    expect(pollStep(pending, 0).kind).toBe("retry");
    expect(pollStep(undefined, 58).kind).toBe("retry");
    expect(pollStep(pending, 59)).toEqual({ kind: "notice", text: NOT_UNDERSTOOD });
  });
});

describe("correction consumption", () => {
  const withCorrection = ackReducer(initialAck, { type: "pressB" }); // no window: nothing
  const s = { correctNext: "u1" };
  it("is used once", () => {
    expect(ackReducer(s, { type: "corrected" }).correctNext).toBeUndefined();
  });
  it("is restored when the send fails, not lost", () => {
    const used = ackReducer(s, { type: "corrected" });
    expect(ackReducer(used, { type: "restoreCorrection", utteranceId: "u1" }).correctNext).toBe("u1");
  });
  it("restoring does not override a newer correction", () => {
    expect(ackReducer({ correctNext: "u2" }, { type: "restoreCorrection", utteranceId: "u1" }).correctNext).toBe("u2");
    expect(withCorrection.correctNext).toBeUndefined();
  });
});
