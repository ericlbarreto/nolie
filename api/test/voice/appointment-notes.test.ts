import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { loadConfig } from "../../src/config.js";
import { DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { runDueActions } from "../../src/voice/engine.js";
import { demoPharmacies, demoPrices } from "../../src/voice/providers.js";
import { RUN, suite } from "./harness.js";

/** A caregiver brings an insight of the week to the next appointment. */
let mongod: MongoMemoryServer | undefined;
beforeAll(async () => { if (RUN) mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 90_000 } }); }, 180_000);
afterAll(async () => { await mongoose.disconnect(); await mongod?.stop(); });

const PERSON = DEMO_PERSON_ID;
const insightsUrl = `/api/persons/${PERSON}/insights`;

async function boot() {
  await mongoose.disconnect();
  await mongoose.connect(mongod!.getUri(`t_${Math.random().toString(16).slice(2, 8)}`), { ignoreUndefined: true });
  const repository = new InMemoryRepository();
  await seedDemoData(repository);
  let clock = new Date("2026-11-15T17:00:00Z"); // Sunday 14:00 in São Paulo
  const config = loadConfig({ OSM: "0", COMMIT_WINDOW_S: "10" } as NodeJS.ProcessEnv);
  const app = await buildApp({
    repository, clock: () => clock, webOrigin: "http://localhost:5173",
    voice: { config: config.voice, db: mongoose.connection.db!, demoPersonId: PERSON, overrides: { prices: demoPrices(() => clock), pharmacies: demoPharmacies, extractFn: null, planner: undefined } },
  });
  const voice = app.voice!;
  const say = async (text: string) => (await app.inject({ method: "POST", url: "/api/voice/v1/ingest/text", payload: { elder_id: PERSON, text } })).json();
  const get = async (url: string) => (await app.inject({ method: "GET", url })).json();
  const post = (url: string, payload: unknown) => app.inject({ method: "POST", url, payload: payload as object });
  const adv = (s: number) => { clock = new Date(clock.getTime() + s * 1000); };
  /** Says the appointment and lets the agent put it on the agenda. */
  const withAppointment = async () => { await say("Minha consulta ficou pra quinta às três."); adv(11); await runDueActions(voice.deps); };
  return { app, voice, say, get, post, adv, withAppointment };
}

suite("levar um insight para a consulta", () => {
  it("insights show the next appointment", async () => {
    const { app, get, withAppointment } = await boot();
    await withAppointment();
    const i = await get(insightsUrl);
    expect(i.next_appointment).toMatchObject({ id: expect.any(String), starts_at: "2026-11-19T15:00:00-03:00", label: "quinta, 15h", place: null, noted: [] });
    await app.close();
  });

  it("a note is stored once and reaches the checklist", async () => {
    const { app, get, post, withAppointment } = await boot();
    await withAppointment();
    const id = (await get(insightsUrl)).next_appointment.id;
    const url = `/api/persons/${PERSON}/appointments/${id}/notes`;
    const body = { caregiver_id: "cg_pedro", label: "tontura", text: "Ele falou de tontura 3 vezes esta semana" };
    const first = await post(url, body);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ ok: true, noted: ["tontura"] });
    expect((await post(url, body)).json()).toEqual({ ok: true, noted: ["tontura"] }); // same label again: nothing new
    expect((await post(url, { ...body, label: "joelho", text: "Dor no joelho 2 vezes" })).json().noted).toEqual(["tontura", "joelho"]);

    expect((await get(insightsUrl)).next_appointment.noted).toEqual(["tontura", "joelho"]);
    const checklist = await get(`/api/voice/v1/appointments/${id}/checklist`);
    const texts = checklist.items.map((x: any) => x.text);
    expect(texts.filter((t: string) => t.includes("Ele falou de tontura 3 vezes esta semana"))).toEqual(["Anotação de Pedro: Ele falou de tontura 3 vezes esta semana"]); // Pedro gets no WhatsApp, his name still shows
    await app.close();
  });

  it("no future appointment → null; unknown id → 404 appointment_not_found", async () => {
    const { app, get, post, withAppointment, adv } = await boot();
    expect((await get(insightsUrl)).next_appointment).toBeNull();
    await withAppointment();
    const id = (await get(insightsUrl)).next_appointment.id;
    adv(5 * 86400); // Friday: Thursday's appointment is past
    expect((await get(insightsUrl)).next_appointment).toBeNull();

    const missing = await post(`/api/persons/${PERSON}/appointments/appt_nope/notes`, { caregiver_id: "cg_maria", label: "x", text: "y" });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: "appointment_not_found" });
    expect((await post(`/api/persons/${PERSON}/appointments/${id}/notes`, { caregiver_id: "cg_x", label: "x", text: "y" })).json()).toEqual({ error: "unknown_caregiver" });
    expect((await post(`/api/persons/${PERSON}/appointments/${id}/notes`, { caregiver_id: "cg_maria", label: "", text: "y" })).statusCode).toBe(400);
    await app.close();
  });

  it("weekdayHour keeps the minutes", async () => {
    const { weekdayHour } = await import("../../src/voice/datetime.js");
    expect(weekdayHour("2026-11-19T18:30:00Z")).toBe("quinta, 15h30");
    expect(weekdayHour("2026-11-21T12:00:00Z")).toBe("sábado, 9h");
  });
});
