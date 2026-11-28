import { expect, it, vi } from "vitest";
import { DEMO_PERSON_ID } from "../../src/db/seed.js";
import { suite } from "./harness.js";
import { boot, useApiMongo } from "./boot.js";

/** The medicines of a person, with what each one is for, managed from the settings. */
useApiMongo();

const PERSON = DEMO_PERSON_ID;
const url = `/api/persons/${PERSON}/medications`;

async function meds() {
  const b = await boot();
  const post = (payload: object) => b.app.inject({ method: "POST", url, payload });
  const put = (id: string, payload: object) => b.app.inject({ method: "PUT", url: `${url}/${id}`, payload });
  const del = (id: string) => b.app.inject({ method: "DELETE", url: `${url}/${id}` });
  return { ...b, post, put, del };
}

suite("medicines of a person", () => {
  it("lists the seeded medicines with their purpose", async () => {
    const { app, get } = await meds();
    const { items } = await get(url);
    expect(items.map((m: any) => [m.name, m.dose, m.purpose, m.stock_status]).sort()).toEqual([
      ["Losartana", "50 mg", "pressão", "ok"],
      ["Metformina", "850 mg", "diabetes", "ok"],
    ]);
    expect(Object.keys(items[0]).sort()).toEqual(["dose", "id", "name", "purpose", "stock_status"]);
    await app.close();
  });

  it("creates, edits and deletes a medicine", async () => {
    const { app, get, post, put, del, voice } = await meds();
    const r = await post({ name: "Sinvastatina", dose: "20 mg", purpose: "colesterol" });
    expect(r.statusCode).toBe(200);
    const { item } = r.json();
    expect(item).toMatchObject({ name: "Sinvastatina", dose: "20 mg", purpose: "colesterol", stock_status: "ok" });
    expect((await get(url)).items.map((m: any) => m.name)).toContain("Sinvastatina");
    expect((await voice.store.medsOf(PERSON)).find((m) => m.id === item.id)?.alias).toBe("o de colesterol");

    const e = await put(item.id, { dose: "40 mg" });
    expect(e.json().item).toMatchObject({ dose: "40 mg", purpose: "colesterol" });
    const e2 = await put(item.id, { purpose: "gordura no sangue" });
    expect(e2.json().item.purpose).toBe("gordura no sangue");
    expect((await voice.store.medsOf(PERSON)).find((m) => m.id === item.id)?.alias).toBe("o de gordura");

    expect((await del(item.id)).json()).toEqual({ ok: true });
    expect((await get(url)).items.map((m: any) => m.name)).not.toContain("Sinvastatina");
    await app.close();
  });

  it("refuses a repeated name", async () => {
    const { app, post } = await meds();
    const r = await post({ name: " losartana " });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({ error: "medication_exists" });
    expect((await post({ name: "" })).statusCode).toBe(400);
    await app.close();
  });

  it("an empty edit returns the medicine unchanged and writes nothing", async () => {
    const { app, get, put, voice } = await meds();
    const [first] = (await get(url)).items;
    // MongoDB before 5.0 (and some Atlas tiers) refuse an empty $set, so the store must not send one.
    const collection = (voice.store as unknown as { c: { medications: { updateOne: (...a: unknown[]) => unknown } } }).c.medications;
    const spy = vi.spyOn(collection, "updateOne");
    const r = await put(first.id, {});
    expect(r.statusCode).toBe(200);
    expect(r.json().item).toEqual(first);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    await app.close();
  });

  it("unknown medicine is 404", async () => {
    const { app, put, del } = await meds();
    expect((await put("nope", { dose: "1 mg" })).json()).toEqual({ error: "medication_not_found" });
    expect((await del("nope")).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/persons/nobody/medications" })).json()).toEqual({ error: "person_not_found" });
    await app.close();
  });

  it("an old message keeps its medicine after it is deleted", async () => {
    const { app, say, get, del, voice } = await meds();
    await say("A Losartana tá acabando.");
    const before = (await get(`/api/persons/${PERSON}/messages`)).items[0];
    const id = (await voice.store.medsOf(PERSON)).find((m) => m.name === "Losartana")!.id;
    expect((await del(id)).statusCode).toBe(200);
    expect((await get(url)).items.map((m: any) => m.name)).not.toContain("Losartana");
    const after = await get(`/api/persons/${PERSON}/messages/${before.id}`);
    expect((await get(`/api/persons/${PERSON}/messages/${before.id}`)).understood.medication).toMatchObject({ name: "Losartana" });
    expect(after.understood.medication).toMatchObject({ name: "Losartana", dose: "50 mg" });
    await app.close();
  });
});
