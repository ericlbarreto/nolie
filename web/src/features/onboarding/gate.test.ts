import { describe, expect, it } from "vitest";
import { agendaTarget, AGENDA_STEP, demoFallbackAllowed, gateTarget, platformHref, pulseiraMode } from "./gate";

describe("gateTarget", () => {
  it("lets everything through when signup is not required", () => {
    for (const p of ["/painel", "/config/cg_maria", "/comecar", "/pulseira", "/"]) {
      expect(gateTarget(false, false, p)).toBeNull();
      expect(gateTarget(false, true, p)).toBeNull();
    }
  });

  it("sends the platform to /comecar without a session, keeping where it was going", () => {
    expect(gateTarget(true, false, "/painel")).toBe("/comecar?next=%2Fpainel");
    expect(gateTarget(true, false, "/config/cg_a?tab=apps")).toBe("/comecar?next=%2Fconfig%2Fcg_a%3Ftab%3Dapps");
    expect(gateTarget(true, false, "/alerta/inc_1")).toBe("/comecar?next=%2Falerta%2Finc_1");
    expect(gateTarget(true, false, "/insights")).toBe("/comecar?next=%2Finsights");
    expect(gateTarget(true, false, "/agente/tarefas")).toBe("/comecar?next=%2Fagente%2Ftarefas");
  });

  it("locks an unknown path too (fail safe)", () => {
    expect(gateTarget(true, false, "/qualquer")).toBe("/comecar?next=%2Fqualquer");
  });

  it("says why when the saved session was just refused", () => {
    expect(gateTarget(true, false, "/painel", true)).toBe("/comecar?motivo=expirou&next=%2Fpainel");
  });

  it("opens the platform with a valid session", () => {
    expect(gateTarget(true, true, "/painel")).toBeNull();
    expect(gateTarget(true, true, "/config/cg_a")).toBeNull();
  });

  it("skips /comecar once signed up, and keeps it open before", () => {
    expect(gateTarget(true, true, "/comecar")).toBe("/painel");
    expect(gateTarget(true, true, "/comecar?motivo=expirou")).toBe("/painel");
    expect(gateTarget(true, false, "/comecar")).toBeNull();
    expect(gateTarget(true, false, "/comecar?motivo=expirou&next=%2Fpainel")).toBeNull();
  });

  it("always allows the public pages and the wristband", () => {
    for (const p of ["/", "/entrada", "/landing", "/pronto", "/entrar", "/entrar/abc123", "/pulseira", "/pulseira?c=abc"]) {
      expect(gateTarget(true, false, p)).toBeNull();
      expect(gateTarget(true, true, p)).toBeNull();
    }
  });

  it("does not mistake a lookalike path for a public one", () => {
    expect(gateTarget(true, false, "/pulseira-x")).toBe("/comecar?next=%2Fpulseira-x");
    expect(gateTarget(true, false, "/prontos")).toBe("/comecar?next=%2Fprontos");
  });
});

describe("pulseiraMode", () => {
  const boot = (required: boolean) => ({ required });
  it("is the local demo without the API", () => {
    expect(pulseiraMode(undefined, boot(false), undefined)).toBe("demo");
  });
  it("is live in mode 0 and with the evaluator's code", () => {
    expect(pulseiraMode("http://api", boot(false), undefined)).toBe("live");
    expect(pulseiraMode("http://api", boot(true), "code-a")).toBe("live");
  });
  it("opens nothing in evaluator mode without a code", () => {
    expect(pulseiraMode("http://api", boot(true), undefined)).toBe("no-session");
  });
});

describe("demoFallbackAllowed", () => {
  it("only outside evaluator mode", () => {
    expect(demoFallbackAllowed({ required: false })).toBe(true);
    expect(demoFallbackAllowed({ required: true })).toBe(false);
  });
});

describe("platformHref", () => {
  it("opens the platform directly when signup is off or there is a session", () => {
    expect(platformHref(false, false)).toBe("/painel");
    expect(platformHref(true, true)).toBe("/painel");
  });
  it("starts the signup in evaluator mode without a session", () => {
    expect(platformHref(true, false)).toBe("/comecar");
  });
});

describe("agendaTarget", () => {
  it("does nothing outside evaluator mode or without a session", () => {
    expect(agendaTarget(false, true, "/painel", false)).toBeNull();
    expect(agendaTarget(true, false, "/painel", false)).toBeNull();
  });
  it("sends a session without Google Agenda to the agenda step, from the platform and from /pronto", () => {
    for (const p of ["/painel", "/pronto", "/config/cg_a", "/alerta/inc_1"]) expect(agendaTarget(true, true, p, false)).toBe(AGENDA_STEP);
  });
  it("never from the signup, the agenda step itself, or the open pages (the phone wristband keeps working)", () => {
    for (const p of ["/comecar", AGENDA_STEP, "/pulseira", "/", "/entrar/ABC"]) expect(agendaTarget(true, true, p, false)).toBeNull();
  });
  it("waits while the status loads, lets through once connected or when the status failed", () => {
    expect(agendaTarget(true, true, "/painel", undefined)).toBe("wait");
    expect(agendaTarget(true, true, "/painel", true)).toBeNull();
    expect(agendaTarget(true, true, "/painel", undefined, true)).toBeNull();
  });
});
