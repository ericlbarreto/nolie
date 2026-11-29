import { expect, it } from "vitest";
import { DEMO_CAREGIVERS, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import { suite } from "./harness.js";
import { boot, useApiMongo } from "./boot.js";

/** The family settings: who is in the family, how each one is told, and removing someone without breaking the alert order. */
useApiMongo();

const PERSON = DEMO_PERSON_ID;
const url = `/api/persons/${PERSON}/family`;

async function family() {
  const b = await boot();
  const put = (caregiverId: string, payload: object) => b.app.inject({ method: "PUT", url: `${url}/${caregiverId}`, payload });
  const post = (payload: object) => b.app.inject({ method: "POST", url, payload });
  const del = (caregiverId: string) => b.app.inject({ method: "DELETE", url: `${url}/${caregiverId}` });
  const policy = async () => (await b.get(`/api/persons/${PERSON}/escalation-policy`)).steps.map((s: any) => [s.order, s.caregiver_name, s.channel]);
  return { ...b, put, post, del, policy };
}

suite("family settings", () => {
  it("lists Maria, Pedro and Ana with their toggles", async () => {
    const { app, get } = await family();
    const { members } = await get(url);
    expect(members).toEqual([
      { caregiver_id: DEMO_CAREGIVERS.maria, name: "Maria", phone: "+55 00 00000-0001", label: "filha", is_owner: true, receive_whatsapp: true, receive_call: false },
      { caregiver_id: DEMO_CAREGIVERS.pedro, name: "Pedro", phone: "+55 00 00000-0002", label: "filho", is_owner: false, receive_whatsapp: false, receive_call: true },
      { caregiver_id: DEMO_CAREGIVERS.ana, name: "Ana", phone: "+55 00 00000-0003", label: "neta", is_owner: false, receive_whatsapp: true, receive_call: false },
    ]);
    expect((await app.inject({ method: "GET", url: "/api/persons/nobody/family" })).json()).toEqual({ error: "person_not_found" });
    await app.close();
  });

  it("adds a caregiver", async () => {
    const { app, get, post, repository, adv } = await family();
    adv(60);
    const r = await post({ name: "Carla", phone: "81 99999-0004", label: "vizinha", receive_whatsapp: true, receive_call: true });
    expect(r.statusCode).toBe(200);
    const { member } = r.json();
    expect(member).toMatchObject({ name: "Carla", phone: "+5581999990004", label: "vizinha", is_owner: false, receive_whatsapp: true, receive_call: true });
    expect(member.caregiver_id).toMatch(/^cg_[0-9a-f]{8}$/);
    const m = (await repository.listMemberships(PERSON)).find((x) => x.caregiver_id === member.caregiver_id)!;
    expect(m).toMatchObject({ role: "caregiver", kind: "family", channels: ["whatsapp_message", "phone_call"], accepts_ai_calls: true, consented_by: "app" });
    expect(m.created_at).toEqual(new Date("2026-11-15T17:01:00Z"));
    expect(m.consented_at).toEqual(new Date("2026-11-15T17:01:00Z"));
    expect((await get(url)).members.map((x: any) => x.name)).toEqual(["Maria", "Pedro", "Ana", "Carla"]);
    await app.close();
  });

  it("turning off Pedro's calls drops his step", async () => {
    const { app, put, policy, repository } = await family();
    expect(await policy()).toEqual([[1, "Maria", "whatsapp_message"], [2, "Pedro", "phone_call"]]);
    const r = await put(DEMO_CAREGIVERS.pedro, { receive_call: false });
    expect(r.statusCode).toBe(200);
    expect(r.json().member).toMatchObject({ receive_whatsapp: false, receive_call: false });
    expect(await policy()).toEqual([[1, "Maria", "whatsapp_message"]]);
    const pedro = (await repository.listMemberships(PERSON)).find((x) => x.caregiver_id === DEMO_CAREGIVERS.pedro)!;
    expect(pedro).toMatchObject({ channels: [], accepts_ai_calls: false });

    // Turning it back on stores the consent; the order does not get the step back by itself.
    expect((await put(DEMO_CAREGIVERS.pedro, { receive_call: true })).json().member.receive_call).toBe(true);
    const again = (await repository.listMemberships(PERSON)).find((x) => x.caregiver_id === DEMO_CAREGIVERS.pedro)!;
    expect(again).toMatchObject({ channels: ["phone_call"], accepts_ai_calls: true, consented_by: "app" });
    expect(again.consented_at).toBeInstanceOf(Date);
    expect(await policy()).toEqual([[1, "Maria", "whatsapp_message"]]);
    await app.close();
  });

  it("rebuilds the channels from the two toggles, dropping an old whatsapp_call", async () => {
    const { app, put, repository } = await family();
    const pedro = (await repository.listMemberships(PERSON)).find((x) => x.caregiver_id === DEMO_CAREGIVERS.pedro)!;
    await repository.upsertMembership({ ...pedro, channels: ["phone_call", "whatsapp_call"] });
    expect((await put(DEMO_CAREGIVERS.pedro, { name: "Pedro Henrique" })).statusCode).toBe(200);
    expect((await repository.listMemberships(PERSON)).find((x) => x.caregiver_id === DEMO_CAREGIVERS.pedro)!.channels).toEqual(["phone_call"]);
    expect((await repository.getCaregiver(DEMO_CAREGIVERS.pedro))!.name).toBe("Pedro Henrique");
    await app.close();
  });

  it("cannot empty the order", async () => {
    const { app, put, policy } = await family();
    expect((await put(DEMO_CAREGIVERS.pedro, { receive_call: false })).statusCode).toBe(200);
    const r = await put(DEMO_CAREGIVERS.maria, { receive_whatsapp: false });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({ error: "last_step" });
    expect(await policy()).toEqual([[1, "Maria", "whatsapp_message"]]);
    await app.close();
  });

  it("cannot leave nobody on WhatsApp", async () => {
    const { app, put, get } = await family();
    expect((await put(DEMO_CAREGIVERS.ana, { receive_whatsapp: false })).statusCode).toBe(200);
    const r = await put(DEMO_CAREGIVERS.maria, { receive_whatsapp: false });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({ error: "last_whatsapp" });
    expect((await get(url)).members.find((m: any) => m.name === "Maria").receive_whatsapp).toBe(true);
    await app.close();
  });

  it("two toggles at once never leave nobody on WhatsApp", async () => {
    const { app, put, get, repository } = await family();
    // A real database answers after a while: slow the reads down so both requests are in flight at the same time.
    const list = repository.listMemberships.bind(repository);
    repository.listMemberships = async (personId) => { const read = await list(personId); await new Promise((r) => setTimeout(r, 20)); return read; };
    const results = await Promise.all([put(DEMO_CAREGIVERS.maria, { receive_whatsapp: false }), put(DEMO_CAREGIVERS.ana, { receive_whatsapp: false })]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.statusCode === 409)!.json()).toEqual({ error: "last_whatsapp" });
    expect((await get(url)).members.filter((m: any) => m.receive_whatsapp)).toHaveLength(1);
    await app.close();
  });

  it("cannot remove the owner", async () => {
    const { app, del, get } = await family();
    const r = await del(DEMO_CAREGIVERS.maria);
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({ error: "cannot_remove_owner" });
    expect((await get(url)).members).toHaveLength(3);
    expect((await del("cg_nobody")).json()).toEqual({ error: "caregiver_not_found" });
    expect((await put404(app)).json()).toEqual({ error: "caregiver_not_found" });
    await app.close();
  });

  it("removing Ana unassigns her open tasks", async () => {
    const { app, del, get, voice, repository } = await family();
    const now = voice.deps.now().toISOString();
    await voice.store.insertTodo({ id: "todo_ana", elder_id: PERSON, text: "Comprar Losartana", kind: "medication", source_event_id: null, created_at: now, owner_kind: "person", owner_id: DEMO_CAREGIVERS.ana, owner_since: now, owner_via: "panel" });
    const r = await del(DEMO_CAREGIVERS.ana);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true, unassigned_tasks: 1 });
    const task = (await get(`/api/persons/${PERSON}/tasks`)).items.find((t: any) => t.id === "todo_ana");
    expect(task.owner.kind).toBe("none");
    expect((await get(`/api/persons/${PERSON}/members`)).items.map((m: any) => m.name)).not.toContain("Ana");
    expect((await get(url)).members.map((m: any) => m.name)).toEqual(["Maria", "Pedro"]);
    expect(await repository.getCaregiver(DEMO_CAREGIVERS.ana)).toBeDefined(); // only the link goes
    await app.close();
  });

  it("removing someone drops their steps; the only person on WhatsApp cannot leave", async () => {
    const { app, del, put, policy } = await family();
    expect((await del(DEMO_CAREGIVERS.pedro)).statusCode).toBe(200);
    expect(await policy()).toEqual([[1, "Maria", "whatsapp_message"]]);
    expect((await put(DEMO_CAREGIVERS.maria, { receive_call: true })).statusCode).toBe(200);
    expect((await put(DEMO_CAREGIVERS.ana, { receive_whatsapp: false, receive_call: true })).statusCode).toBe(200);
    expect((await app.inject({ method: "PUT", url: `/api/persons/${PERSON}/escalation-policy`, payload: { steps: [{ caregiver_id: DEMO_CAREGIVERS.ana, channel: "phone_call", wait_s: 60 }, { caregiver_id: DEMO_CAREGIVERS.maria, channel: "whatsapp_message", wait_s: 60 }] } })).statusCode).toBe(200);
    expect((await put(DEMO_CAREGIVERS.ana, { receive_whatsapp: true })).statusCode).toBe(200);
    expect((await put(DEMO_CAREGIVERS.maria, { receive_whatsapp: false })).statusCode).toBe(200); // Ana still has WhatsApp
    const r = await del(DEMO_CAREGIVERS.ana);
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({ error: "last_whatsapp" });
    await app.close();
  });

  it("same phone twice is 409 phone_in_use", async () => {
    const { app, post, put } = await family();
    expect((await post({ name: "Carla", phone: "+5581999990004", label: "vizinha", receive_whatsapp: true, receive_call: false })).statusCode).toBe(200);
    const again = await post({ name: "Outra", phone: "81 99999-0004", label: "", receive_whatsapp: true, receive_call: false });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({ error: "phone_in_use" });
    const edit = await put(DEMO_CAREGIVERS.ana, { phone: "+55 81 99999-0004" });
    expect(edit.statusCode).toBe(409);
    expect(edit.json()).toEqual({ error: "phone_in_use" });
    expect((await put(DEMO_CAREGIVERS.ana, { phone: "+55 00 00000-0003" })).statusCode).toBe(200); // her own phone is fine
    await app.close();
  });

  it("a phone spelled without the mobile's extra 9 is the same phone (409 phone_in_use)", async () => {
    const { app, post, put } = await family();
    expect((await post({ name: "Carla", phone: "+5581999990004", label: "vizinha", receive_whatsapp: true, receive_call: false })).statusCode).toBe(200);
    const again = await post({ name: "Outra", phone: "+558199990004", label: "", receive_whatsapp: true, receive_call: false });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({ error: "phone_in_use" });
    expect((await put(DEMO_CAREGIVERS.ana, { phone: "+558199990004" })).statusCode).toBe(409);
    await app.close();
  });

  it("after a restart converts a legacy whatsapp_call order, a plain name edit is accepted", async () => {
    const { app, policy, repository } = await family();
    await repository.upsertPerson({ person_id: "p_other", display_name: "Dona Lia" });
    await repository.upsertCaregiver({ caregiver_id: "cg_x", name: "Rui", phone: "+5581999990009" });
    await repository.upsertMembership({ person_id: "p_other", caregiver_id: "cg_x", label: "filho", kind: "family", role: "owner", channels: ["whatsapp_message", "whatsapp_call"], accepts_ai_calls: false });
    await repository.upsertPolicy({ person_id: "p_other", triage_wait_s: 20, failure_retry_s: 10, samu_guidance_after_s: 120, steps: [{ order: 1, caregiver_id: "cg_x", channel: "whatsapp_call", wait_s: 60 }] });
    await seedDemoData(repository);
    const r = await app.inject({ method: "PUT", url: "/api/persons/p_other/family/cg_x", payload: { name: "Rui Lima" } });
    expect(r.statusCode).toBe(200);
    expect((await repository.getPolicy("p_other"))!.steps).toEqual([{ order: 1, caregiver_id: "cg_x", channel: "whatsapp_message", wait_s: 60 }]);
    expect(await policy()).toEqual([[1, "Maria", "whatsapp_message"], [2, "Pedro", "phone_call"]]);
    await app.close();
  });

  it("bad phone is 400 invalid_request", async () => {
    const { app, post, put } = await family();
    const base = { name: "Carla", label: "vizinha", receive_whatsapp: true, receive_call: false };
    for (const phone of ["123", "abc", ""]) {
      const r = await post({ ...base, phone });
      expect(r.statusCode).toBe(400);
      expect(r.json().error).toBe("invalid_request");
    }
    expect((await post({ ...base, phone: "81999990004", name: "" })).json().error).toBe("invalid_request");
    expect((await put(DEMO_CAREGIVERS.ana, { phone: "12" })).json().error).toBe("invalid_request");
    expect((await put(DEMO_CAREGIVERS.ana, { role: "owner" })).json().error).toBe("invalid_request"); // strict
    await app.close();
  });
});

const put404 = (app: Awaited<ReturnType<typeof boot>>["app"]) => app.inject({ method: "PUT", url: `${url}/cg_nobody`, payload: { name: "X" } });
