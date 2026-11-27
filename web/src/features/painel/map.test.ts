import { describe, expect, it } from "vitest";
import { applyIncidentUpdate, timelineItemsFrom, weekNumbersFrom } from "./map";
import { makeIncident, makeOverview } from "./fixtures.test-helpers";

describe("applyIncidentUpdate", () => {
  it("applies incident_updated to the cached overview", () => {
    const o = makeOverview({ active_incident: null });
    const inc = makeIncident({ status: "escalating" });
    expect(applyIncidentUpdate(o, inc).active_incident?.id).toBe(inc.id);
    expect(applyIncidentUpdate(o, makeIncident({ status: "resolved" })).active_incident).toBeNull();
    expect(applyIncidentUpdate(o, makeIncident({ status: "cancelled" })).active_incident).toBeNull();
    expect(applyIncidentUpdate(o, makeIncident({ status: "dismissed" })).active_incident).toBeNull();
  });

  it("clears the card only when the final incident is the one shown", () => {
    const shown = makeIncident({ id: "inc_a" });
    const o = makeOverview({ active_incident: shown });
    expect(applyIncidentUpdate(o, makeIncident({ id: "inc_b", status: "resolved" })).active_incident?.id).toBe("inc_a");
  });
});

import { agentSummaryFrom, alertFrom, allClearFrom, timelineErrorCopy, dayEventsFrom, greetingFrom, placeFrom, weeklyInsightsFrom, type ApiMessage, type ApiTask } from "./map";
import type { ApiInsights } from "../agente/live";

// 2026-11-15 is a Sunday; 17:45Z is 14h45 in São Paulo.
const AFTERNOON = new Date("2026-11-15T17:45:00.000Z");

describe("greetingFrom", () => {
  it("builds the greeting and meta line (afternoon, online, battery 78)", () => {
    const g = greetingFrom(makeOverview(), "Maria", AFTERNOON);
    expect(g.title).toBe("Boa tarde, Maria");
    expect(g.meta).toBe("Domingo, 15 de novembro · Seu José, 78 anos · pulseira online · bateria 78%");
    expect(g.metaShort).toBe("Domingo, 15 de novembro · pulseira online · 78%");
  });

  it("greetingFrom without device: no pulseira or bateria in the meta", () => {
    const g = greetingFrom(makeOverview({ device: null }), "Maria", AFTERNOON);
    expect(g.meta).not.toMatch(/pulseira|bateria|null/);
    expect(g.metaShort).not.toMatch(/pulseira|bateria|null/);
    const noBattery = greetingFrom(makeOverview({ device: { device_id: "d", online: true } }), "Maria", AFTERNOON);
    expect(noBattery.meta).toContain("pulseira online");
    expect(noBattery.meta).not.toMatch(/bateria|null/);
  });

  it("picks the part of the day in São Paulo time", () => {
    expect(greetingFrom(makeOverview(), "Maria", new Date("2026-11-15T09:00:00.000Z")).title).toBe("Bom dia, Maria"); // 6h
    expect(greetingFrom(makeOverview(), "Maria", new Date("2026-11-15T01:00:00.000Z")).title).toBe("Boa noite, Maria"); // 22h of the 14th
  });
});

describe("placeFrom", () => {
  const now = new Date("2026-11-21T17:40:00.000Z");
  const base = { captured_at: "2026-11-21T17:32:00.000Z", age_s_at_open: 0 };
  it("phone: age and a map link", () => {
    expect(placeFrom({ source: "phone", lat: -8.05, lng: -34.9, ...base }, now)).toEqual({
      text: "última localização do celular, há 8 min",
      link: "https://maps.google.com/?q=-8.05,-34.9",
    });
    expect(placeFrom({ source: "phone", lat: 1, lng: 2, captured_at: "2026-11-21T17:39:50.000Z", age_s_at_open: 0 }, now).text).toBe("última localização do celular, agora há pouco");
    expect(placeFrom({ source: "phone", lat: 1, lng: 2, captured_at: "2026-11-21T15:40:00.000Z", age_s_at_open: 0 }, now).text).toBe("última localização do celular, há 2 h");
  });
  it("registered: the address", () => {
    expect(placeFrom({ source: "registered", address: "Rua das Flores, 120, Centro", ...base }, now)).toEqual({ text: "no endereço cadastrado: Rua das Flores, 120, Centro" });
  });
  it("none: says so", () => {
    expect(placeFrom(undefined, now)).toEqual({ text: "Local não informado" });
    expect(placeFrom({ source: "registered", ...base }, now)).toEqual({ text: "Local não informado" });
    expect(placeFrom({ source: "registered", address: "  ", ...base }, now).text).toBe("Local não informado");
  });
});

describe("alertFrom", () => {
  const inc = makeIncident({
    location: { source: "registered", address: "Rua das Flores, 120, Centro", captured_at: "2026-11-21T17:32:07.000Z", age_s_at_open: 0 },
    triage: { verdict: "no_response", at: "2026-11-21T17:32:40.000Z" },
    escalation: {
      started_at: "2026-11-21T17:33:00.000Z",
      samu_guidance_at: "2026-11-21T17:40:00.000Z",
      steps: [
        { order: 1, caregiver_id: "cg_maria", channel: "whatsapp_message", wait_s: 120, status: "delivered", sent_at: "2026-11-21T17:33:00.000Z", detail: "Entregue, não lido em 2 min" },
        { order: 2, caregiver_id: "cg_pedro", channel: "phone_call", wait_s: 120, status: "sending", sent_at: "2026-11-21T17:35:00.000Z" },
      ],
    },
  });
  const names = { cg_maria: "Maria", cg_pedro: "Pedro" };
  const now = new Date("2026-11-21T17:36:00.000Z");

  it("maps the incident to the alert card", () => {
    const a = alertFrom(inc, names, now);
    expect(a.id).toBe("inc_1");
    expect(a.clock).toBe("14h32");
    expect(a.title).toBe("Possível queda");
    expect(a.place).toEqual({ text: "no endereço cadastrado: Rua das Flores, 120, Centro" });
    expect(a.description).toBe("Seu José não respondeu à pulseira.");
    expect(a.steps.map((s) => [s.title, s.state])).toEqual([
      ["14h33 · WhatsApp para Maria", "done"],
      ["Agora · Ligando para Pedro", "current"],
      ["Depois · Orientar SAMU 192", "next"],
    ]);
  });

  it("says what the wristband answered before any audio triage", () => {
    const at = "2026-11-21T17:32:30.000Z";
    const help = makeIncident({ timeline: [{ at, kind: "confirmed", actor: "device", data: { via: "triage" } }] });
    expect(alertFrom(help, names, now).description).toBe("Seu José pediu ajuda.");
    const silent = makeIncident({ timeline: [{ at, kind: "confirmed", actor: "device" }] });
    expect(alertFrom(silent, names, now).description).toBe("Seu José não respondeu à pulseira.");
    const both = makeIncident({ triage: { verdict: "ok", at }, timeline: [{ at, kind: "confirmed", actor: "device", data: { via: "triage" } }] });
    expect(alertFrom(both, names, now).description).toBe("Seu José pediu ajuda.");
  });

  it("covers SOS, no location, other verdicts and a SAMU time already past", () => {
    const sos = alertFrom(makeIncident({ type: "sos" }), names, now);
    expect(sos.title).toBe("Pedido de ajuda (SOS)");
    expect(sos.description).toBe("Seu José pediu ajuda.");
    expect(alertFrom(makeIncident(), names, now).description).toBe("Verificando com o Seu José.");
    expect(alertFrom(makeIncident(), names, now).title).toBe("Possível queda");
    expect(alertFrom(makeIncident(), names, now).place).toEqual({ text: "Local não informado" });
    expect(alertFrom(makeIncident({ triage: { verdict: "needs_help", at: inc.opened_at } }), names, now).description).toBe("Seu José pediu ajuda.");
    expect(alertFrom(makeIncident({ triage: { verdict: "ok", at: inc.opened_at } }), names, now).description).toBe("Seu José disse que está bem.");
    const past = alertFrom(inc, names, new Date("2026-11-21T17:50:00.000Z"));
    expect(past.steps.some((s) => s.title.includes("SAMU"))).toBe(false);
  });
});

const msg = (id: string, at: string, quote: string): ApiMessage => ({ id, at, quote, category: "Saúde" });

describe("dayEventsFrom", () => {
  it("merges incidents and recados, newest first", () => {
    const events = dayEventsFrom(
      {
        date: "2026-11-15",
        items: [
          { at: "2026-11-15T13:00:00.000Z", kind: "incident", incident_id: "i1", type: "fall", status: "resolved", title: "Possível queda", address: "Rua das Flores, 120, Centro" },
          { at: "2026-11-15T17:00:00.000Z", kind: "incident", incident_id: "i2", type: "fall", status: "escalating", title: "Possível queda: avisando a família" },
        ],
      },
      [msg("m1", "2026-11-15T14:05:00.000Z", "Tô meio tonto hoje")],
    );
    expect(events.map((e) => [e.time, e.tone])).toEqual([["14h00", "urgent"], ["11h05", "default"], ["10h00", "muted"]]);
    expect(events[1]!.text).toBe('Recado: "Tô meio tonto hoje"');
    expect(events[2]!.text).toBe("Possível queda · Rua das Flores, 120, Centro");
  });

  it("is empty on a fresh day", () => {
    expect(dayEventsFrom({ date: "2026-11-15", items: [] }, [])).toEqual([]);
    expect(dayEventsFrom({ date: "2026-11-15", items: [] }, undefined)).toEqual([]);
  });
});

const task = (over: Partial<ApiTask>): ApiTask => ({ id: "t", category: "Pedido", title: "Comprar pão", owner: { kind: "none" }, done: null, ...over });

describe("agent and all-clear summaries", () => {
  const messages = [msg("m1", "2026-11-15T13:00:00.000Z", "a"), msg("m2", "2026-11-15T14:05:00.000Z", "Tô meio tonto"), msg("m3", "2026-11-15T12:00:00.000Z", "c")];
  const tasks = [task({ id: "t1", category: "Remédio", title: "Comprar remédio da pressão" }), task({ id: "t2", title: "Consulta", owner: { kind: "person", caregiver_id: "cg_maria", name: "Maria" } }), task({ id: "t3", owner: { kind: "group" } })];

  it("agentSummaryFrom counts recados and open tasks and quotes the last one", () => {
    const s = agentSummaryFrom(messages, tasks);
    expect(s.summary).toBe("3 recados hoje. 2 coisas precisam de alguém.");
    expect(s.lastMessage).toEqual({ time: "11h05", text: '"Tô meio tonto"' });
    expect(s.tasks.map((t) => t.owner)).toEqual([null, "Maria", "No grupo"]);
    expect(agentSummaryFrom([], []).lastMessage).toBeNull();
  });

  it("allClearFrom empty day says nothing was invented", () => {
    const a = allClearFrom([], [], AFTERNOON);
    expect(a.summary).toBe("Nenhum alerta e nenhum recado hoje.");
    expect(a.phone).toBe("");
    expect(a.status).toBe("Sem alertas hoje");
  });

  it("allClearFrom does not call the day quiet when an incident was closed today", () => {
    const one = allClearFrom([], [], AFTERNOON, 1);
    expect(one.status).toBe("Nenhum alerta agora.");
    expect(one.title).toBe("Sem alerta agora");
    expect(one.summary).toBe("1 alerta hoje, já encerrado. Nenhum recado hoje.");
    expect(allClearFrom(messages, tasks, AFTERNOON, 2).summary).toBe("2 alertas hoje, já encerrados. Mandou 3 recados hoje. 2 coisas precisam de alguém.");
    expect(allClearFrom(undefined, undefined, AFTERNOON, 1).summary).toBe("1 alerta hoje, já encerrado.");
  });

  it("allClearFrom does not claim a quiet day while the timeline is loading", () => {
    const a = allClearFrom([], [], AFTERNOON, null);
    expect(a.status).toBe("Nenhum alerta agora.");
    expect(a.summary).toBe("Carregando o resumo do dia…");
  });

  it("allClearFrom says the day could not be loaded when the timeline failed", () => {
    const a = allClearFrom([], [], AFTERNOON, "error");
    expect(a.status).toBe("Nenhum alerta agora.");
    expect(a.summary).toBe("Não deu para carregar o resumo do dia.");
    expect(timelineErrorCopy(true)).toBe("Não deu para carregar o dia.");
    expect(timelineErrorCopy(false)).toBeNull();
  });

  it("allClearFrom with recados and tasks", () => {
    expect(allClearFrom(messages, tasks, AFTERNOON).summary).toBe("Mandou 3 recados hoje. 2 coisas precisam de alguém.");
    expect(allClearFrom(messages.slice(0, 1), [], AFTERNOON).summary).toBe("Mandou 1 recado hoje.");
    expect(allClearFrom(undefined, undefined, AFTERNOON).summary).toBe("Nenhum alerta hoje.");
  });
});

describe("weeklyInsightsFrom", () => {
  const insights = {
    highlights: [
      { kind: "symptom", label: "Tontura", count: 3 },
      { kind: "pain", label: "Dor nas costas", count: 2 },
    ],
    total: 5,
  } as ApiInsights;

  it("uses the top highlight and the open medication task", () => {
    const w = weeklyInsightsFrom(insights, [task({ category: "Remédio", title: "Comprar remédio da pressão" })])!;
    expect(w.highlight).toEqual({ value: 3, suffix: "×", text: "Tontura esta semana." });
    expect(w.rows.map((r) => [r.label, r.status.label])).toEqual([["Comprar remédio da pressão", "Sem responsável"], ["Dor nas costas", "2×"]]);
  });

  it("is null when there is nothing to say", () => {
    expect(weeklyInsightsFrom({ highlights: [], total: 0 } as unknown as ApiInsights, [])).toBeNull();
  });
});

describe("Home v2 mappers", () => {
  const msg = (id: string, at: string, quote: string, status = "done") => ({ id, at, quote, category: "Saúde", status });

  it("turns incidents and recados into timeline badges", () => {
    const items = timelineItemsFrom(
      { date: "2026-11-21", items: [{ at: "2026-11-21T17:32:07.000Z", kind: "incident", incident_id: "inc_1", type: "fall", status: "escalating", title: "Possível queda: avisando a família" }] },
      [msg("m1", "2026-11-21T14:05:00.000Z", "Tô meio tonto hoje e não sei se vou conseguir sair pra caminhar")],
    );
    expect(items[0]).toMatchObject({ kind: "alerta", time: "14h32", open: true, href: "/alerta/inc_1" });
    expect(items[1]).toMatchObject({ kind: "recado", time: "11h05", href: "/agente/recados/m1" });
    expect(items[1]!.text.length).toBeLessThanOrEqual(34);
    expect(items[1]!.text.endsWith("…")).toBe(true);
  });

  it("counts the week without judging it", () => {
    const insights = { from: "", to: "", text: "", total: 5, next_appointment: null, highlights: [{ kind: "symptom" as const, label: "tontura", count: 3 }], counts: { by_type: { symptom: 3, pain: 1 }, symptoms: { tontura: 3 }, pain_by_body_part: { peito: 1 }, by_day: {} } };
    const week = [msg("a", "2026-11-20T12:00:00Z", "x", "waiting"), msg("b", "2026-11-21T12:00:00Z", "y", "waiting"), msg("c", "2026-11-21T13:00:00Z", "z")];
    const n = Object.fromEntries(weekNumbersFrom(makeOverview({ last_7_days: { falls: 1, sos: 0, false_alarms: 0, total: 1 } }), insights, week).map((x) => [x.id, x]));
    expect(n.sintomas!.value).toBe(4);
    expect(n.quedas).toMatchObject({ value: 1, label: "alerta de queda", tone: "urgent" });
    expect(n.insights!.value).toBe(1);
    expect(n.conferir).toMatchObject({ value: 2, tone: "pending", to: "/agente/recados" });
    expect(n.sintomas!.details.map((d) => [d.text, d.count])).toEqual([["tontura", 3], ["dor (peito)", 1]]);
    expect(n.insights!.details[0]).toMatchObject({ text: "tontura", count: 3 });
    expect(n.conferir!.details.map((d) => d.to)).toEqual(["/agente/recados/b", "/agente/recados/a"]);
  });
});
