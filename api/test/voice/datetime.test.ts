import {  expect, it } from "vitest";
import { suite } from "./harness.js";
import { resolveWhen, shortWhen } from "../../src/voice/datetime.js";

// Domingo 15/11/2026, 14:00 em Sao Paulo (17:00Z)
const NOW = new Date("2026-11-15T17:00:00Z");

suite("resolveWhen (America/Sao_Paulo)", () => {
  it("quinta as tres => quinta 15h, hora assumida", () => {
    const r = resolveWhen("Minha consulta ficou pra quinta às três.", NOW);
    expect(r.iso).toBe("2026-11-19T15:00:00-03:00");
    expect(r.assumed).toBe(true);
    expect(shortWhen(r.iso!)).toBe("Qui 15h");
  });
  it("hora explicita 24h nao e assumida", () => {
    const r = resolveWhen("sexta às 15h", NOW);
    expect(r.iso).toBe("2026-11-20T15:00:00-03:00");
    expect(r.assumed).toBe(false);
  });
  it("amanha as 9h => manha assumida", () => {
    const r = resolveWhen("amanhã às 9h", NOW);
    expect(r.iso).toBe("2026-11-16T09:00:00-03:00");
    expect(r.assumed).toBe(true);
  });
  it("periodo dito (da manha) nao e assumido", () => {
    const r = resolveWhen("terça às 10 da manhã", NOW);
    expect(r.iso).toBe("2026-11-17T10:00:00-03:00");
    expect(r.assumed).toBe(false);
  });
  it("tres e meia da tarde", () => {
    expect(resolveWhen("quarta às três e meia da tarde", NOW).iso).toBe("2026-11-18T15:30:00-03:00");
  });
  it("hora com minutos 14h30", () => {
    expect(resolveWhen("dia 25 às 14h30", NOW).iso).toBe("2026-11-25T14:30:00-03:00");
  });
  it("dia do mes que ja passou vai para o proximo mes", () => {
    expect(resolveWhen("dia 10 às 9h", NOW).iso).toBe("2026-12-10T09:00:00-03:00");
  });
  it("mesmo dia da semana: hoje se a hora ainda nao passou, senao semana que vem", () => {
    expect(resolveWhen("domingo às 18h", NOW).iso).toBe("2026-11-15T18:00:00-03:00");
    expect(resolveWhen("domingo às 10h", NOW).iso).toBe("2026-11-22T10:00:00-03:00");
  });
  it('transcritor que escreve "5º às 3 da tarde" no lugar de "quinta às três" (caso real do Deepgram)', () => {
    expect(resolveWhen("Minha consulta ficou para 5º às 3 da tarde.", NOW).iso).toBe("2026-11-19T15:00:00-03:00");
    expect(resolveWhen("consulta na 4ª feira às 10 da manhã", NOW).iso).toBe("2026-11-18T10:00:00-03:00");
  });
  it("sem hora ou sem dia nao inventa", () => {
    expect(resolveWhen("quinta", NOW)).toMatchObject({ iso: null, reason: "no_hour" });
    expect(resolveWhen("às três", NOW)).toMatchObject({ iso: null, reason: "no_day" });
  });
});
