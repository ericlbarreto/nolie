import { describe, expect, it } from "vitest";
import { ackReducer, initialAck, type AckResult } from "./ack";

const result = (o: Partial<AckResult> = {}): AckResult => ({
  events: [{ id: "e1" }, { id: "e2" }], ack: { title: "Anotado", subtitle: "Remédio" }, ...o,
});
const opened = (o: Partial<AckResult> = {}) => ackReducer(initialAck, { type: "result", utteranceId: "u1", result: result(o), now: 1000, transcript: "tomei" });

describe("ackReducer", () => {
  it("A in the window confirms every event and closes", () => {
    const s = ackReducer(opened(), { type: "pressA" });
    expect(s.emit).toEqual({ kind: "confirm", eventIds: ["e1", "e2"] });
    expect(s.open).toBeUndefined();
  });
  it("B rejects and asks for the correction", () => {
    const s = ackReducer(opened(), { type: "pressB" });
    expect(s.emit).toEqual({ kind: "reject", eventIds: ["e1", "e2"] });
    expect(s.correctNext).toBe("u1");
    expect(s.open).toBeUndefined();
    expect(ackReducer(s, { type: "corrected" }).correctNext).toBeUndefined();
  });
  it("closes with no emit when the window ends", () => {
    const s = ackReducer(opened({ commit_in_seconds: 5 }), { type: "tick", now: 6000 });
    expect(s.open).toBeUndefined();
    expect(s.emit).toBeUndefined();
    expect(ackReducer(opened({ commit_in_seconds: 5 }), { type: "tick", now: 5999 }).open).toBeDefined();
  });
  it("defaults the window to 10 s", () => {
    expect(opened().open?.endsAt).toBe(11000);
  });
  it("A and B do nothing without an open window", () => {
    expect(ackReducer(initialAck, { type: "pressA" }).emit).toBeUndefined();
    expect(ackReducer(initialAck, { type: "pressB" }).emit).toBeUndefined();
  });
  it("an empty result closes by itself as ok", () => {
    const s = ackReducer(initialAck, { type: "result", utteranceId: "u2", result: result({ events: [] }), now: 0, transcript: "  " });
    expect(s.open).toBeUndefined();
    expect(s.emit).toBeUndefined();
  });
});
