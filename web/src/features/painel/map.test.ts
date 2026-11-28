import { describe, expect, it } from "vitest";
import { applyIncidentUpdate } from "./map";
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

import { alertFrom, placeFrom } from "./map";

// 2026-11-15 is a Sunday; 17:45Z is 14h45 in São Paulo.
const AFTERNOON = new Date("2026-11-15T17:45:00.000Z");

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


