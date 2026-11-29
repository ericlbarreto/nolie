import mongoose from "mongoose";
import { expect, it } from "vitest";
import { Store } from "../../src/voice/store.js";
import { seedVoiceDemo, seedVoiceHome } from "../../src/voice/seed.js";
import { suite } from "./harness.js";
import { mongoUri, useApiMongo } from "./boot.js";

useApiMongo();

const PERSON = "person_eval1";
const freshStore = async () => {
  await mongoose.disconnect();
  await mongoose.connect(mongoUri(`sd_${Math.random().toString(16).slice(2, 8)}`), { ignoreUndefined: true });
  return Store.fromDb(mongoose.connection.db!);
};

suite("seedVoiceDemo: doctors and medicines of an evaluator's Seu José", () => {
  it("with a doctor phone: two doctors with canonical specialties, seeded once", async () => {
    const store = await freshStore();
    await store.updateElder(PERSON, { name: "Seu José" });
    await seedVoiceDemo(store, PERSON, { address: false, doctorPhone: "+5581988887777" });
    const elder = await store.getElder(PERSON);
    expect(elder?.doctors?.map((d) => [d.name, d.specialty, d.phone])).toEqual([
      ["Dra. Helena Costa", "cardiologista", "+5581988887777"],
      ["Dr. Carlos Lima", "clinico geral", "+5581988887777"],
    ]);
    expect(elder?.doctors_seeded).toBe(true);
    expect(await store.medsOf(PERSON)).toHaveLength(2);

    // Running again, or after the family removed one, seeds nothing back.
    await store.removeDoctor(PERSON, elder!.doctors![0]!.id);
    await seedVoiceDemo(store, PERSON, { address: false, doctorPhone: "+5581988887777" });
    expect((await store.getElder(PERSON))?.doctors).toHaveLength(1);
  });

  it("without a doctor phone: no doctors", async () => {
    const store = await freshStore();
    await store.updateElder(PERSON, { name: "Seu José" });
    await seedVoiceDemo(store, PERSON, { address: false });
    expect((await store.getElder(PERSON))?.doctors ?? []).toEqual([]);
  });
});

suite("seedVoiceHome", () => {
  it("writes the address and city", async () => {
    const store = await freshStore();
    await store.updateElder(PERSON, { name: "Seu José" });
    await seedVoiceHome(store, PERSON, { address: "Rua Teste, 10", city: "Recife" });
    expect(await store.getElder(PERSON)).toMatchObject({ address: "Rua Teste, 10", city: "Recife" });
  });
});
