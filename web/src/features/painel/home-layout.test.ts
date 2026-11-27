import { describe, expect, it } from "vitest";
import { dayLabel, hourRange, minutesOfDay, monthGrid, placeItems, shiftDate, spDate, type TimelineItem } from "./home-layout";

const at = (hhmm: string) => `2026-11-15T${hhmm}:00-03:00`;
const item = (id: string, hhmm: string, kind: TimelineItem["kind"] = "recado", text = "Recado"): TimelineItem => ({
  id,
  at: new Date(at(hhmm)).toISOString(),
  kind,
  time: hhmm.replace(":", "h"),
  text,
});

describe("dates", () => {
  it("reads São Paulo wall-clock time and date", () => {
    expect(minutesOfDay(new Date(at("14:32")).toISOString())).toBe(14 * 60 + 32);
    expect(spDate(new Date("2026-11-16T02:30:00Z"))).toBe("2026-11-15");
  });

  it("names today, yesterday and other days", () => {
    expect(dayLabel("2026-11-15", "2026-11-15")).toBe("Hoje, 15 nov");
    expect(dayLabel("2026-11-14", "2026-11-15")).toBe("Ontem, 14 nov");
    expect(dayLabel("2026-11-12", "2026-11-15")).toBe("Qui, 12 nov");
    expect(shiftDate("2026-11-01", -1)).toBe("2026-10-31");
  });

  it("lays out a month Sunday first", () => {
    const weeks = monthGrid(2026, 10); // November 2026 starts on a Sunday
    expect(weeks).toHaveLength(5);
    expect(weeks[0]![0]).toBe("2026-11-01");
    expect(weeks[4]!.filter(Boolean)).toEqual(["2026-11-29", "2026-11-30"]);
  });
});

describe("timeline", () => {
  it("shows 6h to 20h and widens for early or late events", () => {
    expect(hourRange([], null)).toEqual({ start: 360, end: 1200 });
    expect(hourRange([item("a", "05:10")], null).start).toBe(300);
    expect(hourRange([item("a", "21:40")], null).end).toBe(22 * 60);
  });

  it("puts close recados on separate rows and keeps alerts on their own side", () => {
    const range = { start: 360, end: 1200 };
    const { placed } = placeItems([item("a", "09:12", "recado", "Remédio acabando"), item("b", "10:40", "recado", "Consulta na quinta"), item("c", "11:05", "recado", '"Tô meio tonto"'), item("q", "14:32", "alerta", "Possível queda")], 1312, range);
    const row = Object.fromEntries(placed.map((p) => [p.id, p.row]));
    expect(row.a).toBe(0);
    expect(row.b).toBe(1); // 9h12's badge still covers 10h40
    expect(row.c).toBe(2);
    expect(row.q).toBe(0);
    expect(placed.find((p) => p.id === "q")!.x).toBe(Math.round(((14 * 60 + 32 - 360) / 840) * 1312));
  });

  it("folds a busy hour into one +N chip after four rows", () => {
    const busy = ["08:59", "09:00", "09:01", "09:02", "09:03", "09:04", "09:05"].map((t, i) => item(`r${i}`, t, "recado", "Um recado qualquer"));
    const { placed, folds } = placeItems(busy, 1312, { start: 360, end: 1200 });
    expect(placed).toHaveLength(4);
    expect(folds).toEqual([expect.objectContaining({ kind: "recado", count: 3, row: 4 })]);
  });

  it("keeps a late badge inside the track", () => {
    const { placed: [p] } = placeItems([item("z", "19:55", "recado", "Um recado bem comprido no fim do dia")], 800, { start: 360, end: 1200 });
    expect(p!.left + 44 + ("19h55".length + "Um recado bem comprido no fim do dia".length) * 7.6).toBeLessThanOrEqual(801);
  });
});
