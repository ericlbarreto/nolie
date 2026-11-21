import { describe, expect, it } from "vitest";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";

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
