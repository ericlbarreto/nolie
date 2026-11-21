import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app.js";
import type { WhatsAppClient } from "../../src/alerts/escalation/providers/whatsapp-client.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import { Notifier } from "../../src/notifications/notifier.js";
import { weeklySummaryText, type WeeklySummary } from "../../src/notifications/summary.js";

type Sent = { to: string; template: string; language: string; params: string[] };
let sent: Sent[];
let repo: InMemoryRepository;
let fail: Set<string>;

const client: WhatsAppClient = {
  async sendTemplate(options) {
    sent.push({ to: options.to, template: options.template, language: options.language, params: options.params });
    return fail.has(options.to) ? { ok: false, error: "not allowed" } : { ok: true, id: "wamid.1" };
  },
};

const week: WeeklySummary = {
  person_id: DEMO_PERSON_ID,
  period_start: "10/11",
  period_end: "16/11",
  falls: 1,
  false_alarms: 2,
  symptoms: [{ name: "tontura", count: 3 }],
  note: "Dormiu bem",
};

beforeEach(async () => {
  sent = [];
  fail = new Set();
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  await repo.upsertCaregiver({ caregiver_id: DEMO_CAREGIVERS.maria, name: "Maria", phone: "+55 11 90000-0001" });
  await repo.upsertCaregiver({ caregiver_id: DEMO_CAREGIVERS.ana, name: "Ana", phone: "+55 11 90000-0003" });
});

describe("weeklySummaryText", () => {
  it("writes the week on one line", () => {
    expect(weeklySummaryText(week)).toBe("1 queda · 2 alarmes falsos · tontura (3x) · Dormiu bem");
  });
  it("says so when nothing happened", () => {
    expect(weeklySummaryText({ ...week, falls: 0, false_alarms: 0, symptoms: [], note: undefined })).toBe(
      "nenhuma queda · nenhum alarme falso · nenhum sintoma relatado",
    );
  });
});

describe("Notifier", () => {
  const notifier = () => new Notifier({ repo, whatsapp: client, templates: { symptom: "sintoma_detectado", weekly: "resumo_semanal" } });

  it("sends a symptom alert only to caregivers who accept WhatsApp", async () => {
    const results = await notifier().symptomAlert({ person_id: DEMO_PERSON_ID, symptom: "tontura", detail: "ao levantar" });
    // Maria and Ana list whatsapp_message; Pedro lists only calls.
    expect(results!.map((r) => r.caregiver_id).sort()).toEqual([DEMO_CAREGIVERS.ana, DEMO_CAREGIVERS.maria].sort());
    expect(sent.map((s) => s.to).sort()).toEqual(["+55 11 90000-0001", "+55 11 90000-0003"]);
    expect(sent[0]).toMatchObject({ template: "sintoma_detectado", language: "pt_BR", params: ["Seu José", "tontura (ao levantar)"] });
  });

  it("sends the weekly summary with person, period and the week in one line", async () => {
    await notifier().weeklySummary(week);
    expect(sent[0]!.params).toEqual(["Seu José", "10/11 a 16/11", "1 queda · 2 alarmes falsos · tontura (3x) · Dormiu bem"]);
    expect(sent[0]!.template).toBe("resumo_semanal");
  });

  it("reports who failed and still tries the others", async () => {
    fail.add("+55 11 90000-0001");
    const results = await notifier().symptomAlert({ person_id: DEMO_PERSON_ID, symptom: "tontura" });
    expect(results!.find((r) => r.caregiver_id === DEMO_CAREGIVERS.maria)).toEqual({ caregiver_id: DEMO_CAREGIVERS.maria, ok: false, error: "not allowed" });
    expect(results!.find((r) => r.caregiver_id === DEMO_CAREGIVERS.ana)?.ok).toBe(true);
  });

  it("returns undefined for an unknown person", async () => {
    expect(await notifier().symptomAlert({ person_id: "nobody", symptom: "x" })).toBeUndefined();
  });
});

describe("internal notification routes", () => {
  let app: FastifyInstance;
  const token = "internal-secret";
  beforeEach(async () => {
    app = await buildApp({
      repository: repo,
      notifier: new Notifier({ repo, whatsapp: client, templates: { symptom: "s", weekly: "w" } }),
      internalToken: token,
    });
  });
  const post = (url: string, payload: unknown, auth = `Bearer ${token}`) =>
    app.inject({ method: "POST", url, payload: payload as object, headers: { authorization: auth } });

  it("needs the internal token", async () => {
    const response = await post("/api/internal/notifications/symptom", { person_id: DEMO_PERSON_ID, symptom: "x" }, "Bearer wrong");
    expect(response.statusCode).toBe(401);
    expect(sent).toHaveLength(0);
  });
  it("sends a symptom alert", async () => {
    const response = await post("/api/internal/notifications/symptom", { person_id: DEMO_PERSON_ID, symptom: "tontura" });
    expect(response.statusCode).toBe(200);
    expect(response.json().results).toHaveLength(2);
  });
  it("sends the weekly summary", async () => {
    expect((await post("/api/internal/notifications/weekly-summary", week)).statusCode).toBe(200);
    expect(sent).toHaveLength(2);
  });
  it("rejects a bad body and an unknown person", async () => {
    expect((await post("/api/internal/notifications/symptom", { symptom: "x" })).statusCode).toBe(400);
    expect((await post("/api/internal/notifications/symptom", { person_id: "nobody", symptom: "x" })).statusCode).toBe(404);
  });
  it("does not exist without a token configured", async () => {
    const plain = await buildApp({ repository: repo });
    const response = await plain.inject({ method: "POST", url: "/api/internal/notifications/symptom", payload: {} });
    expect(response.statusCode).toBe(404);
  });
});
