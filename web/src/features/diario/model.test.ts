import { describe, expect, it } from "vitest";
import type { IncidentView } from "@nolie/shared";
import type { ApiMessage, ApiTask } from "../agente/live";
import { countByFilter, dayEntries, daySummary, dayTitle, toEntries, weekRangeLabel, weekStrip } from "./model";

const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00-03:00`).toISOString();
const msg = (id: string, date: string, hhmm: string, category: string, extra: Partial<ApiMessage> = {}): ApiMessage => ({
  id, at: at(date, hhmm), quote: `Recado ${id}`, category: category as ApiMessage["category"], status: "recorded", action: "Anotado.", task_id: null, urgent: false,
  prices: null, google_event: null, agenda: null, importance: { level: 0 }, ...extra,
});
const task = (id: string, owner: ApiTask["owner"], done: ApiTask["done"] = null): ApiTask => ({
  id, category: "Remédio", requested_at: at("2026-11-27", "09:00"), title: "Comprar remédio", quote: null, place: null, prices: null, event_id: null, importance: { level: 1 }, owner, done,
});
const incident = (id: string, date: string, hhmm: string, status: IncidentView["status"], extra: Partial<IncidentView> = {}) =>
  ({ id, person_id: "p", device_id: "d", type: "fall", status, opened_at: at(date, hhmm), updated_at: at(date, hhmm), sensor_trace: {}, repeats: [], timeline: [], ...extra }) as IncidentView;

const now = new Date(at("2026-11-27", "21:04"));
const today = "2026-11-27";

describe("diary entries", () => {
  const entries = toEntries(
    [
      msg("a", "2026-11-27", "08:59", "Remédio", { task_id: "t1" }),
      msg("b", "2026-11-27", "20:39", "Saúde", { urgent: true, quote: "Um mal-estar no peito, sinto que dói muito." }),
      msg("c", "2026-11-26", "13:21", "Consulta", { google_event: { link: "https://cal/x" } }),
      msg("d", "2026-11-24", "09:00", "Sono"), // not produced by the server: never shown
    ],
    [task("t1", { kind: "person", caregiver_id: "cg_maria", name: "Maria", since: at("2026-11-27", "09:10"), via: "panel" })],
    [incident("i1", "2026-11-25", "14:32", "resolved", { resolution: "help_arrived", resolved_by: "cg_pedro" }), incident("i2", "2026-11-27", "21:02", "escalating")],
    { cg_pedro: "Pedro" },
    now,
  );

  it("keeps only Saúde, Remédio, Consulta and falls, newest first, with the task owner and the calendar link", () => {
    expect(entries.map((e) => e.id)).toEqual(["i2", "b", "a", "c", "i1"]);
    const a = entries.find((e) => e.id === "a")!;
    expect(a).toMatchObject({ kind: "recado", time: "8h59", owner: { kind: "person", name: "Maria", since: "9h10" } });
    expect(entries.find((e) => e.id === "c")).toMatchObject({ googleLink: "https://cal/x" });
    expect(entries.find((e) => e.id === "i1")).toMatchObject({ kind: "queda", open: false, resolution: "help_arrived", resolvedBy: "Pedro" });
    expect(entries.find((e) => e.id === "i2")).toMatchObject({ open: true });
  });

  it("counts each filter chip", () => {
    expect(countByFilter(entries)).toEqual({ Todos: 5, Saúde: 1, Remédio: 1, Consulta: 1, Queda: 2 });
  });

  it("builds the week strip: counts, bar segments, the open fall and one highlight per day", () => {
    const week = weekStrip(entries, today, today, "Todos");
    expect(week.map((d) => d.label)).toEqual(["SÁB 21", "DOM 22", "SEG 23", "TER 24", "QUA 25", "QUI 26", "SEX 27"]);
    const fri = week[6]!;
    expect(fri).toMatchObject({ today: true, count: 2, unit: "recados", openQueda: true, highlight: "Queda às 21h02" });
    expect(fri.segments).toEqual([{ category: "Saúde", count: 1 }, { category: "Remédio", count: 1 }, { category: "Queda", count: 1 }]);
    expect(week[4]).toMatchObject({ count: 0, hasQueda: true, openQueda: false, highlight: "Queda às 14h32" });
    expect(week[0]).toMatchObject({ count: 0, highlight: "Sem recado", segments: [] });
  });

  it("with Quedas selected, counts falls and says so", () => {
    const week = weekStrip(entries, today, today, "Queda");
    expect(week[4]).toMatchObject({ count: 1, unit: "queda" });
    expect(week[5]).toMatchObject({ count: 0, unit: "quedas", highlight: "Sem queda" });
  });

  it("puts a running fall first in the day, then newest first", () => {
    expect(dayEntries(entries, today, "Todos").map((e) => e.id)).toEqual(["i2", "b", "a"]);
    expect(dayEntries(entries, today, "Remédio").map((e) => e.id)).toEqual(["a"]);
    expect(daySummary(dayEntries(entries, today, "Todos"))).toBe("1 queda acontecendo · 2 recados · 1 urgente");
  });
});

describe("labels", () => {
  it("names the day and the week", () => {
    expect(dayTitle("2026-11-27", today)).toBe("Hoje, sexta 27 de novembro");
    expect(dayTitle("2026-11-25", today)).toBe("Quarta, 25 de novembro");
    expect(weekRangeLabel("2026-11-27")).toBe("21 a 27 de novembro");
    expect(weekRangeLabel("2026-12-03")).toBe("27 de novembro a 3 de dezembro");
  });
});
