import { describe, expect, it } from "vitest";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_ADDRESS, DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";

describe("seedDemoData", () => {
  it("creates Seu José, his wristband, three caregivers and the policy of the UI", async () => {
    const repo = new InMemoryRepository();
    await seedDemoData(repo);

    expect(await repo.getPerson(DEMO_PERSON_ID)).toMatchObject({ display_name: "Seu José", age: 78 });
    expect(await repo.getDevice(DEMO_DEVICE_ID)).toMatchObject({ person_id: DEMO_PERSON_ID });

    const memberships = await repo.listMemberships(DEMO_PERSON_ID);
    expect(memberships.map((m) => m.label).sort()).toEqual(["filha", "filho", "neta"]);

    const policy = await repo.getPolicy(DEMO_PERSON_ID);
    expect(policy?.steps).toEqual([
      { order: 1, caregiver_id: DEMO_CAREGIVERS.maria, channel: "whatsapp_message", wait_s: 120 },
      { order: 2, caregiver_id: DEMO_CAREGIVERS.pedro, channel: "phone_call", wait_s: 120 },
    ]);
    expect(policy).toMatchObject({ triage_wait_s: 20, failure_retry_s: 10, samu_guidance_after_s: 120 });
  });

  it("every step of the policy points to a caregiver that exists and listed that channel", async () => {
    const repo = new InMemoryRepository();
    await seedDemoData(repo);
    const policy = await repo.getPolicy(DEMO_PERSON_ID);
    const memberships = await repo.listMemberships(DEMO_PERSON_ID);
    for (const step of policy!.steps) {
      expect(await repo.getCaregiver(step.caregiver_id)).toBeDefined();
      const membership = memberships.find((m) => m.caregiver_id === step.caregiver_id);
      expect(membership?.channels).toContain(step.channel);
    }
  });

  it("can run twice without duplicating anything", async () => {
    const repo = new InMemoryRepository();
    await seedDemoData(repo);
    await seedDemoData(repo);
    expect(await repo.listMemberships(DEMO_PERSON_ID)).toHaveLength(3);
  });

  it("stores only a hash of the device token", async () => {
    const repo = new InMemoryRepository();
    await seedDemoData(repo);
    const device = await repo.getDevice(DEMO_DEVICE_ID);
    expect(device?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(device?.token_hash).not.toContain("demo-token");
  });
});

describe("seedDemoData on a database that already has data", () => {
  async function edited() {
    const repo = new InMemoryRepository();
    await seedDemoData(repo);
    const maria = (await repo.getCaregiver(DEMO_CAREGIVERS.maria))!;
    await repo.upsertCaregiver({ ...maria, phone: "+5581999990001" });
    const membership = (await repo.listMemberships(DEMO_PERSON_ID)).find((m) => m.caregiver_id === DEMO_CAREGIVERS.maria)!;
    await repo.upsertMembership({ ...membership, label: "Filha" });
    const person = (await repo.getPerson(DEMO_PERSON_ID))!;
    await repo.upsertPerson({ ...person, address: "Rua X, 1" });
    return repo;
  }

  it("keeps what was saved in the app", async () => {
    const repo = await edited();
    await seedDemoData(repo);
    expect((await repo.getCaregiver(DEMO_CAREGIVERS.maria))?.phone).toBe("+5581999990001");
    const labels = (await repo.listMemberships(DEMO_PERSON_ID)).find((m) => m.caregiver_id === DEMO_CAREGIVERS.maria)?.label;
    expect(labels).toBe("Filha");
    expect((await repo.getPerson(DEMO_PERSON_ID))?.address).toBe("Rua X, 1");
  });

  it("fills a field the stored record lacks", async () => {
    const repo = await edited();
    const person = { ...(await repo.getPerson(DEMO_PERSON_ID))! } as Record<string, unknown>;
    delete person.address;
    await repo.upsertPerson(person as never);
    await seedDemoData(repo);
    expect((await repo.getPerson(DEMO_PERSON_ID))?.address).toBe("Rua das Flores, 120, Centro");
  });

  it("lets DEMO_PHONE values replace a phone that is still the fake one of the seed", async () => {
    const repo = new InMemoryRepository();
    await seedDemoData(repo);
    await seedDemoData(repo, { maria: "+5511988887777" });
    expect((await repo.getCaregiver(DEMO_CAREGIVERS.maria))?.phone).toBe("+5511988887777");
    expect((await repo.getCaregiver(DEMO_CAREGIVERS.pedro))?.phone).toBe("+55 00 00000-0002");
  });

  it("DEMO_PHONE does not overwrite a phone edited in the app", async () => {
    const repo = await edited();
    await seedDemoData(repo, { maria: "+5511988887777" });
    expect((await repo.getCaregiver(DEMO_CAREGIVERS.maria))?.phone).toBe("+5581999990001");
  });

  it("a removed member stays removed after seeding again", async () => {
    const repo = new InMemoryRepository();
    await seedDemoData(repo);
    expect(await repo.deleteMembership(DEMO_PERSON_ID, DEMO_CAREGIVERS.ana)).toBe(true);
    await seedDemoData(repo);
    expect((await repo.listMemberships(DEMO_PERSON_ID)).map((m) => m.caregiver_id).sort()).toEqual([DEMO_CAREGIVERS.maria, DEMO_CAREGIVERS.pedro]);
  });

  it("the demo seed never gives anyone whatsapp_call", async () => {
    const repo = new InMemoryRepository();
    await seedDemoData(repo);
    const pedro = (await repo.listMemberships(DEMO_PERSON_ID)).find((m) => m.caregiver_id === DEMO_CAREGIVERS.pedro)!;
    await repo.upsertMembership({ ...pedro, channels: ["phone_call", "whatsapp_call"] as never });
    const policy = (await repo.getPolicy(DEMO_PERSON_ID))!;
    await repo.upsertPolicy({ ...policy, steps: [...policy.steps, { order: 3, caregiver_id: DEMO_CAREGIVERS.pedro, channel: "whatsapp_call" as never, wait_s: 60 }] });
    await seedDemoData(repo);
    const after = (await repo.listMemberships(DEMO_PERSON_ID)).find((m) => m.caregiver_id === DEMO_CAREGIVERS.pedro)!;
    expect(after.channels).toEqual(["phone_call"]);
    expect((await repo.getPolicy(DEMO_PERSON_ID))!.steps.map((s) => s.channel)).not.toContain("whatsapp_call");
  });
});

describe("seedDemoData address option", () => {
  it("writes the shared demo address by default", async () => {
    const repo = new InMemoryRepository();
    await seedDemoData(repo);
    expect((await repo.getPerson(DEMO_PERSON_ID))?.address).toBe(DEMO_ADDRESS.address);
    expect(DEMO_ADDRESS).toEqual({ address: "Rua das Flores, 120, Centro", city: "São Paulo" });
  });

  it("writes no address with { address: false } on an empty database", async () => {
    const repo = new InMemoryRepository();
    await seedDemoData(repo, {}, { address: false });
    expect((await repo.getPerson(DEMO_PERSON_ID))?.address).toBeUndefined();
  });

  it("keeps an address that already exists", async () => {
    const repo = new InMemoryRepository();
    await seedDemoData(repo);
    const person = (await repo.getPerson(DEMO_PERSON_ID))!;
    await repo.upsertPerson({ ...person, address: "Rua Real, 1" });
    await seedDemoData(repo, {}, { address: false });
    await seedDemoData(repo);
    expect((await repo.getPerson(DEMO_PERSON_ID))?.address).toBe("Rua Real, 1");
  });
});
