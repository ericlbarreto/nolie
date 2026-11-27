import { describe, expect, it } from "vitest";
import { audioPlacement, clipSource, clipWaitLeft, escalationRows, resolvedSummary, triageDetail } from "./data";
import { liveStats } from "./motion-chart";
import { actionError } from "../painel/map";
import { makeIncident } from "../painel/fixtures.test-helpers";

describe("actionError", () => {
  it("explains what happened without blaming the caregiver", () => {
    expect(actionError(409)).toBe("Esse alerta já foi encerrado.");
    expect(actionError(0)).toBe("Sem conexão com o servidor. Nada foi salvo.");
    expect(actionError(500)).toBe("Não deu para salvar. Tente de novo.");
  });
});

describe("escalationRows", () => {
  const inc = makeIncident({
    escalation: {
      started_at: "2026-11-21T17:33:00.000Z",
      steps: [{ order: 1, caregiver_id: "cg_pedro", channel: "phone_call", wait_s: 60, status: "sending", sent_at: "2026-11-21T17:35:00.000Z" }],
    },
  });

  it("names a step of cg_pedro Pedro", () => {
    const rows = escalationRows(inc, { cg_pedro: "Pedro" });
    expect(rows[0]!.title).toBe("Ligando para Pedro");
    expect(rows[0]!.state).toBe("current");
  });

  it("does not invent a name for an unknown caregiver", () => {
    expect(escalationRows(inc, {})[0]!.title).toBe("Ligando para a família");
  });

  it("shows who closed the incident and hides an empty note", () => {
    const closed = makeIncident({ status: "resolved", closed_at: "2026-11-21T17:41:00.000Z", resolution: "ok_confirmed", resolved_by: "cg_maria" });
    const last = escalationRows(closed, { cg_maria: "Maria" }).at(-1)!;
    expect(last.title).toBe("Maria confirmou no local");
    expect(last.detail).toBe("");
    expect(resolvedSummary(closed, { cg_maria: "Maria" })).toBe("Maria confirmou no local que ele está bem");
  });
});

describe("triage row", () => {
  const prompt = { at: "2026-11-21T17:32:12.000Z", kind: "triage_prompt", actor: "device" as const, text: "Pulseira perguntou" };
  const clip = { clip_id: "c", seconds: 20, url: "/x", received_at: "2026-11-21T17:32:44.000Z" };
  const triage = (verdict: "ok" | "needs_help" | "no_response" | "unclear") => ({ verdict, at: prompt.at });

  it("says 'Sem resposta' only for the no_response verdict", () => {
    expect(triageDetail(makeIncident({ triage: triage("no_response"), clip }))).toBe("Sem resposta em 20 s");
    expect(triageDetail(makeIncident({ triage: triage("no_response") }))).toBe("Sem resposta");
    expect(triageDetail(makeIncident({ triage: triage("ok"), clip }))).toBe("");
    expect(triageDetail(makeIncident({ triage: triage("needs_help") }))).toBe("");
    expect(escalationRows(makeIncident({ triage: triage("ok"), timeline: [prompt] }), {})[0]!.detail).toBe("");
  });

  it("keeps the demo wording from the prompt's own verdict", () => {
    expect(triageDetail(makeIncident({ clip }), { verdict: "no_response" })).toBe("Sem resposta em 20 s");
  });
});

describe("liveStats", () => {
  it("lists only the measured values", () => {
    expect(liveStats(8.9, { freeFallMs: 520, calm: true })).toEqual([
      { label: "Impacto", value: "8,9 g" },
      { label: "Queda livre", value: "520 ms" },
      { label: "Depois do impacto", value: "Imóvel" },
    ]);
    expect(liveStats(undefined, { calm: false })).toEqual([{ label: "Depois do impacto", value: "Com movimento" }]);
    expect(liveStats(undefined, {})).toEqual([]);
  });
});

describe("clip without triage", () => {
  const clip = { clip_id: "c", seconds: 30, url: "/api/clips/c/audio.wav", received_at: "2026-11-21T17:32:44.000Z" };
  it("builds the audio source from the server URL and keeps the seconds", () => {
    expect(clipSource(makeIncident({ clip }), "http://localhost:4000")).toEqual({ src: "http://localhost:4000/api/clips/c/audio.wav", seconds: 30 });
    expect(clipSource(makeIncident(), "http://localhost:4000")).toBeNull();
  });
  it("shows the audio on its own card when there is no triage (live), in the triage card otherwise", () => {
    expect(audioPlacement(false, clipSource(makeIncident({ clip }), "http://x"))).toBe("clip-only");
    expect(audioPlacement(false, null)).toBe("clip-only"); // "Sem áudio desta vez."
    expect(audioPlacement(true, null)).toBe("triage");
    expect(audioPlacement(false, undefined)).toBe("triage"); // demo
  });
});

describe("live resolved wording", () => {
  const closed = makeIncident({ status: "resolved", closed_at: "2026-11-21T17:41:00.000Z", resolution: "ok_confirmed", resolved_by: "cg_maria" });
  it("does not claim on-site confirmation on the live path", () => {
    expect(resolvedSummary(closed, { cg_maria: "Maria" }, true)).toBe("Maria marcou como resolvido");
    expect(escalationRows(closed, { cg_maria: "Maria" }, true).at(-1)!.title).toBe("Maria marcou como resolvido");
    expect(resolvedSummary(closed, { cg_maria: "Maria" })).toBe("Maria confirmou no local que ele está bem");
  });
});

describe("clipWaitLeft", () => {
  const at = (s: number) => new Date(Date.parse("2026-11-24T20:00:00Z") + s * 1000);
  const fall = { type: "fall" as "fall" | "sos", clip: undefined, opened_at: "2026-11-24T20:00:00Z" };

  it("waits for the clip while the wristband can still be recording it", () => {
    expect(clipWaitLeft(fall, at(5))).toBe(40_000);
  });
  it("stops waiting once the recording and upload window is over", () => {
    expect(clipWaitLeft(fall, at(45))).toBe(0);
  });
  it("does not wait when the clip is there, or for a help request (no clip is recorded)", () => {
    expect(clipWaitLeft({ ...fall, clip: { url: "/c", seconds: 30 } } as never, at(5))).toBe(0);
    expect(clipWaitLeft({ ...fall, type: "sos" }, at(5))).toBe(0);
  });
});
