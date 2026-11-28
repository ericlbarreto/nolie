import { expect, it } from "vitest";
import { DEMO_PERSON_ID } from "../../src/db/seed.js";
import { suite } from "./harness.js";
import { boot, useApiMongo } from "./boot.js";

/** The doctors of a person, managed from the settings. */
useApiMongo();

const PERSON = DEMO_PERSON_ID;
const url = `/api/persons/${PERSON}/doctors`;

async function docs() {
  const b = await boot();
  const post = (payload: object) => b.app.inject({ method: "POST", url, payload });
  const put = (id: string, payload: object) => b.app.inject({ method: "PUT", url: `${url}/${id}`, payload });
  const del = (id: string) => b.app.inject({ method: "DELETE", url: `${url}/${id}` });
  return { ...b, post, put, del };
}

suite("doctors of a person", () => {
  it("doctors: create, edit, delete", async () => {
    const { app, get, post, put, del } = await docs();
    expect((await get(url)).items).toEqual([]);
    const r = await post({ name: "Dra. Ana", specialty: "cardiologista", phone: "81999990009" });
    expect(r.statusCode).toBe(200);
    const { item } = r.json();
    expect(item).toMatchObject({ name: "Dra. Ana", specialty: "cardiologista", phone: "+5581999990009" });
    expect((await get(url)).items.map((d: any) => d.name)).toEqual(["Dra. Ana"]);

    const e = await put(item.id, { name: "Dra. Ana Lima", specialty: "geriatra" });
    expect(e.json().item).toMatchObject({ name: "Dra. Ana Lima", specialty: "geriatra", phone: "+5581999990009" });
    expect((await put(item.id, { specialty: "" })).json().item.specialty).toBeNull();

    expect((await del(item.id)).json()).toEqual({ ok: true });
    expect((await get(url)).items).toEqual([]);
    expect((await del(item.id)).json()).toEqual({ error: "doctor_not_found" });
    expect((await put("nope", { name: "X" })).json()).toEqual({ error: "doctor_not_found" });
    expect((await app.inject({ method: "GET", url: "/api/persons/nobody/doctors" })).json()).toEqual({ error: "person_not_found" });
    await app.close();
  });

  it("an empty edit returns the doctor unchanged", async () => {
    const { app, post, put } = await docs();
    const { item } = (await post({ name: "Dra. Ana", specialty: "cardiologista", phone: "81999990009" })).json();
    const r = await put(item.id, {});
    expect(r.statusCode).toBe(200);
    expect(r.json().item).toEqual(item);
    await app.close();
  });

  it("specialty must be one of the known ones", async () => {
    const { app, post } = await docs();
    expect((await post({ name: "Dr. X", specialty: "astrologo", phone: "81999990009" })).statusCode).toBe(400);
    expect((await post({ name: "Dr. X", phone: "81999990009" })).statusCode).toBe(200);
    expect((await post({ name: "", phone: "81999990009" })).statusCode).toBe(400);
    await app.close();
  });

  it("a doctor makes message_doctor wait for a caregiver", async () => {
    const { app, say, post, voice, sent } = await docs();
    const { item } = (await post({ name: "Dra. Ana", specialty: "cardiologista", phone: "81999990009" })).json();
    await say("preciso marcar o cardiologista");
    const actions = await voice.store.actionsOfElder(PERSON);
    const step = actions.find((a) => a.kind === "message_doctor");
    expect(step).toBeTruthy();
    expect(step!.params).toMatchObject({ doctor_id: item.id });
    expect(step!.status).toBe("needs_confirmation");
    expect(sent.some((s) => s.to === "Dra. Ana")).toBe(false);
    await app.close();
  });
});
