import { describe, expect, it } from "vitest";
import { escalationRows, resolvedSummary } from "./data";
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
