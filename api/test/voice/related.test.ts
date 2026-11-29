import { describe, expect, it } from "vitest";
import { healthKeys, relatedMessages } from "../../src/voice/related.js";
import type { EventRow } from "../../src/voice/store.js";
import { suite } from "./harness.js";
import { boot, useApiMongo } from "./boot.js";
import { DEMO_PERSON_ID } from "../../src/db/seed.js";

const T = Date.parse("2026-11-28T15:00:00.000Z");
const ago = (days: number) => new Date(T - days * 86400_000).toISOString();
let seq = 0;
const ev = (over: Partial<EventRow>): EventRow => ({
  id: `evt_${++seq}`, utterance_id: "u", elder_id: "p1", type: "pain", raw_quote: "Dói o joelho.", confidence: 0.9,
  urgent: false, details: {}, status: "done", occurred_at: ago(0), seq, ...over,
});

describe("healthKeys", () => {
  it("normalizes the symptom and the body part; other categories have none", () => {
    expect(healthKeys(ev({ details: { body_part: "Joelho " } }))).toEqual(["body_part:joelho"]);
    expect(healthKeys(ev({ type: "symptom", details: { symptom: "Tontura" } }))).toEqual(["symptom:tontura"]);
    expect(healthKeys(ev({ type: "cough" }))).toEqual(["symptom:tosse"]);
    expect(healthKeys(ev({ type: "medication_out", details: { body_part: "joelho" } }))).toEqual([]);
  });
});

describe("relatedMessages", () => {
  const target = ev({ id: "t", details: { body_part: "joelho" } });

  it("lists the earlier ones about the same thing, newest first, at most 3, and counts the week with this one", () => {
    const list = [
      ev({ id: "a", occurred_at: ago(1), details: { body_part: "Joelho" } }),
      ev({ id: "b", occurred_at: ago(3), details: { body_part: "joelho" } }),
      ev({ id: "c", occurred_at: ago(10), details: { body_part: "joelho" } }),
      ev({ id: "d", occurred_at: ago(20), details: { body_part: "joelho" } }),
      ev({ id: "x", occurred_at: ago(2), details: { body_part: "costas" } }),
    ];
    const r = relatedMessages(target, [...list, target]);
    expect(r.related.map((m) => m.id)).toEqual(["a", "b", "c"]);
    expect(r.related[0]).toEqual({ id: "a", at: ago(1), quote: "Dói o joelho." });
    expect(r.related_count_7d).toBe(3);
  });

  it("leaves out other people, later ones, older than 30 days, rejected and still-waiting messages", () => {
    const r = relatedMessages(target, [
      ev({ elder_id: "p2", occurred_at: ago(1), details: { body_part: "joelho" } }),
      ev({ occurred_at: new Date(T + 3600_000).toISOString(), details: { body_part: "joelho" } }),
      ev({ occurred_at: ago(31), details: { body_part: "joelho" } }),
      ev({ status: "rejected", occurred_at: ago(1), details: { body_part: "joelho" } }),
      ev({ held: true, status: "pending", occurred_at: ago(1), details: { body_part: "joelho" } }),
    ]);
    expect(r).toEqual({ related: [], related_count_7d: 1 });
  });

  it("matches a symptom across types and returns nothing for a message without symptom or body part", () => {
    const tontura = ev({ id: "t2", type: "symptom", details: { symptom: "tontura" } });
    expect(relatedMessages(tontura, [ev({ id: "s", type: "urgent", occurred_at: ago(2), details: { symptom: "Tontura" } })]).related.map((m) => m.id)).toEqual(["s"]);
    expect(relatedMessages(ev({ details: {} }), [ev({ occurred_at: ago(1), details: {} })])).toEqual({ related: [], related_count_7d: 0 });
  });
});

useApiMongo();
suite("GET /messages/:id traz os recados parecidos", () => {
  it("o terceiro relato de dor no joelho mostra os dois anteriores; outro assunto não entra", async () => {
    const { app, say, get, adv } = await boot();
    const P = DEMO_PERSON_ID;
    await say("Tô com dor no joelho.");
    adv(2 * 86400);
    await say("Tô com dor nas costas.");
    adv(86400);
    await say("Meu joelho tá doendo de novo.");
    adv(86400);
    await say("Tô com dor no joelho.");
    const items = (await get(`/api/persons/${P}/messages?range=week`)).items as Array<{ id: string; quote: string }>;
    const last = items[0]!;
    const d = await get(`/api/persons/${P}/messages/${last.id}`);
    expect(d.understood.body_part).toBe("joelho");
    expect(d.related.map((m: { quote: string }) => m.quote)).toEqual(["Meu joelho tá doendo de novo.", "Tô com dor no joelho."]);
    expect(d.related[0]).toEqual({ id: expect.stringMatching(/^evt/), at: expect.any(String), quote: expect.any(String) });
    expect(d.related_count_7d).toBe(3);
    const first = items[items.length - 1]!;
    expect((await get(`/api/persons/${P}/messages/${first.id}`)).related).toEqual([]);
    const costas = await get(`/api/persons/${P}/messages/${items.find((i) => /costas/.test(i.quote))!.id}`);
    expect(costas.related).toEqual([]);
    await app.close();
  });
});
