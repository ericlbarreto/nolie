import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { loadConfig } from "../../src/config.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import { demoPharmacies, demoPrices } from "../../src/voice/providers.js";
import { RUN, suite } from "./harness.js";

/** The web upload of a consultation: consent, transcript only, list, delete. */
let mongod: MongoMemoryServer | undefined;
beforeAll(async () => { if (RUN) mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 90_000 } }); }, 180_000);
afterAll(async () => { await mongoose.disconnect(); await mongod?.stop(); });

const PERSON = DEMO_PERSON_ID;
const base = `/api/persons/${PERSON}/consultations`;
const TRANSCRIPT = "O médico pediu para continuar o remédio da pressão e voltar em dois meses";
const AUDIO = Buffer.from("RIFF....WAVEfake-audio-bytes");

async function boot(token?: string) {
  await mongoose.disconnect();
  await mongoose.connect(mongod!.getUri(`t_${Math.random().toString(16).slice(2, 8)}`), { ignoreUndefined: true });
  const repository = new InMemoryRepository();
  await seedDemoData(repository);
  const clock = new Date("2026-11-15T17:00:00Z");
  const heard: { size: number; mime: string }[] = [];
  const config = loadConfig({ OSM: "0", COMMIT_WINDOW_S: "10", ...(token ? { DEMO_TOKEN: token } : {}) } as NodeJS.ProcessEnv);
  const app = await buildApp({
    repository, clock: () => clock, webOrigin: "http://localhost:5173", ...(token ? { demoToken: token } : {}),
    voice: { config: config.voice, db: mongoose.connection.db!, demoPersonId: PERSON, overrides: { prices: demoPrices(() => clock), pharmacies: demoPharmacies, extractFn: null, planner: undefined, transcribe: async (audio, mime) => { heard.push({ size: audio.length, mime }); return TRANSCRIPT; } } },
  });
  const upload = (query: string, headers: Record<string, string> = {}) =>
    app.inject({ method: "POST", url: `${base}?${query}`, payload: AUDIO, headers: { "content-type": "audio/wav", ...headers } });
  const docs = () => mongoose.connection.db!.collection("agent_consultations").find({}).toArray();
  return { app, upload, heard, docs };
}

suite("consultas: envio pela web", () => {
  it("transcribes the audio, keeps only the text, lists it without the transcript and deletes it once", async () => {
    const { app, upload, heard, docs } = await boot();
    const r = await upload("caregiver_id=cg_maria&consent=1");
    expect(r.statusCode).toBe(201);
    const { id } = r.json();
    expect(id).toMatch(/^cons_/);
    expect(heard).toEqual([{ size: AUDIO.length, mime: "audio/wav" }]);
    const stored = await docs();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ person_id: PERSON, caregiver_id: "cg_maria", transcript: TRANSCRIPT });
    expect(JSON.stringify(stored[0])).not.toContain("RIFF");

    const list = await app.inject({ method: "GET", url: `${base}?caregiver_id=cg_maria` });
    expect(list.statusCode).toBe(200);
    const notes = list.json().consultations;
    expect(notes).toHaveLength(1);
    expect(Object.keys(notes[0]).sort()).toEqual(["at", "id", "length", "title"]);
    expect(notes[0]).toMatchObject({ id, length: TRANSCRIPT.length, title: null });
    expect(list.body).not.toContain("remédio da pressão");

    expect((await app.inject({ method: "DELETE", url: `${base}/${id}?caregiver_id=cg_maria` })).statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: `${base}/${id}?caregiver_id=cg_maria` })).statusCode).toBe(404);
    expect(await docs()).toHaveLength(0);
    await app.close();
  });

  it("refuses without consent and stores nothing, not even a transcription", async () => {
    const { app, upload, heard, docs } = await boot();
    for (const q of ["caregiver_id=cg_maria", "caregiver_id=cg_maria&consent=0"]) {
      const r = await upload(q);
      expect(r.statusCode).toBe(400);
      expect(r.json().error).toBe("consent_required");
    }
    expect(heard).toHaveLength(0);
    expect(await docs()).toHaveLength(0);
    await app.close();
  });

  it("rejects an unknown caregiver and an empty body", async () => {
    const { app, upload, docs } = await boot();
    const r = await upload("caregiver_id=cg_nobody&consent=1");
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toBe("unknown_caregiver");
    expect((await app.inject({ method: "GET", url: `${base}?caregiver_id=cg_nobody` })).json().error).toBe("unknown_caregiver");
    const empty = await app.inject({ method: "POST", url: `${base}?caregiver_id=cg_maria&consent=1`, payload: Buffer.alloc(0), headers: { "content-type": "audio/wav" } });
    expect(empty.statusCode).toBe(400);
    expect(await docs()).toHaveLength(0);
    await app.close();
  });

  it("answers 401 without the token and leaves the JSON parser of the rest of the API alone", async () => {
    const { app, upload, docs } = await boot("secret-token-123");
    expect((await upload("caregiver_id=cg_maria&consent=1")).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: `${base}?caregiver_id=cg_maria` })).statusCode).toBe(401);
    expect((await app.inject({ method: "DELETE", url: `${base}/cons_x?caregiver_id=cg_maria` })).statusCode).toBe(401);
    expect(await docs()).toHaveLength(0);
    const auth = { authorization: "Bearer secret-token-123" };
    expect((await upload("caregiver_id=cg_maria&consent=1", auth)).statusCode).toBe(201);
    const prefs = await app.inject({ method: "PUT", url: `/api/persons/${PERSON}/agent/preferences`, headers: auth, payload: { caregiver_id: "cg_maria", whatsapp: true } });
    expect(prefs.statusCode).toBe(200);
    await app.close();
  });
});
