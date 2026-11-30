import { describe, expect, it } from "vitest";
import { enrichFromActions } from "./enrich";
import { totalMs, type SceneDetail } from "./model";

const d: SceneDetail = {
  id: "evt", type: "medication_out", status: "done", at: "2026-11-29T22:58:02.000Z", transcript: "Dipirona acabou",
  understood: { medication: null, exam: null, when: null, body_part: null, symptom: null },
  plan: { source: "agent", steps: [
    { id: "p", kind: "price_quote", label: "Buscar preços", status: "done" },
    { id: "t", kind: "todo", label: "Criar a tarefa", status: "done" },
    { id: "w", kind: "whatsapp", label: "Avisar a família", status: "done" },
  ] },
};
const actions = [
  { id: "p", event_id: "evt", kind: "price_quote", status: "done", running_since: "2026-11-29T22:58:12.000Z", result: { found_at: "2026-11-29T22:58:17.000Z", offers: [] } },
  { id: "t", event_id: "evt", kind: "todo", status: "done", running_since: "2026-11-29T22:58:12.100Z", result: { text: "Comprar Dipirona" } },
  { id: "w", event_id: "evt", kind: "whatsapp", status: "done", running_since: "2026-11-29T22:58:17.200Z", result: { recipients: [{ name: "Maria", status: "sent" }] } },
];
const outbox = [{ action_id: "w", created_at: "2026-11-29T22:58:20.500Z", to_name: "Maria", status: "sent", text: "Seu José disse que a Dipirona acabou." }];

describe("enrichFromActions (today's API)", () => {
  const e = enrichFromActions(d, actions, outbox);
  it("takes the start from running_since and the end from found_at, the outbox or the start", () => {
    const [p, t, w] = e.plan.steps;
    expect([p!.started_at, p!.finished_at]).toEqual(["2026-11-29T22:58:12.000Z", "2026-11-29T22:58:17.000Z"]);
    expect(t!.finished_at).toBe(t!.started_at);
    expect(w!.finished_at).toBe("2026-11-29T22:58:20.500Z");
  });
  it("brings what each person got on WhatsApp", () => expect((e.plan.steps[2]!.result as { messages: Array<{ text: string }> }).messages[0]!.text).toContain("Dipirona"));
  it("gives the run a total, from the phrase to the last WhatsApp", () => expect(totalMs(e)).toBe(18500));
  it("without the actions the scene has no total (states only)", () => expect(totalMs(d)).toBeNull());
});
