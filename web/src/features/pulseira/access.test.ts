import { describe, expect, it } from "vitest";
import { isLocalOrigin, simulateCopy, sinceText, wristbandStatus } from "./access";

const NOW = new Date("2026-12-01T12:00:00Z");
const ago = (s: number) => new Date(NOW.getTime() - s * 1000).toISOString();

describe("sinceText", () => {
  it("rounds to the unit a person reads", () => {
    expect(sinceText(ago(20), NOW)).toBe("agora");
    expect(sinceText(ago(5 * 60), NOW)).toBe("há 5 min");
    expect(sinceText(ago(2 * 3600), NOW)).toBe("há 2 h");
    expect(sinceText(ago(26 * 3600), NOW)).toBe("há 1 dia");
    expect(sinceText(ago(3 * 86400), NOW)).toBe("há 3 dias");
  });
  it("says nothing without a valid time", () => {
    expect(sinceText(undefined, NOW)).toBe("");
    expect(sinceText("ontem", NOW)).toBe("");
  });
});

describe("wristbandStatus", () => {
  it("loading or no API: just the name", () => {
    expect(wristbandStatus(undefined, NOW)).toEqual({ tone: "unknown", label: "Pulseira", detail: "" });
  });
  it("no wristband yet", () => {
    expect(wristbandStatus(null, NOW).tone).toBe("none");
  });
  it("online: battery and last signal", () => {
    expect(wristbandStatus({ device_id: "w", online: true, battery: 81.6, last_seen_at: ago(30) }, NOW)).toEqual({
      tone: "on", label: "Pulseira conectada", detail: "Bateria 82% · sinal agora",
    });
    expect(wristbandStatus({ device_id: "w", online: true }, NOW).detail).toBe("");
  });
  it("offline: when it was last heard from", () => {
    expect(wristbandStatus({ device_id: "w", online: false, last_seen_at: ago(2 * 3600) }, NOW)).toEqual({
      tone: "off", label: "Pulseira desligada", detail: "Último sinal há 2 h.",
    });
    expect(wristbandStatus({ device_id: "w", online: false }, NOW).detail).toBe("Sem sinal agora.");
  });
});

describe("simulateCopy", () => {
  it("the family that has the wristband: the phone is a stand-in", () => {
    expect(simulateCopy(false).body).toContain("já usa a pulseira");
  });
  it("the evaluator: the phone is the wristband in this test", () => {
    expect(simulateCopy(true).title).toBe("Neste teste, o seu celular é a pulseira");
  });
});

describe("isLocalOrigin", () => {
  it("only the computer's own addresses", () => {
    expect(isLocalOrigin("http://localhost:5173")).toBe(true);
    expect(isLocalOrigin("http://127.0.0.1:5173")).toBe(true);
    expect(isLocalOrigin("http://192.168.0.10:5173")).toBe(false);
    expect(isLocalOrigin("https://nolieai.vercel.app")).toBe(false);
  });
});
