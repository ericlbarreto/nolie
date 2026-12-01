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

suite("seedVoiceDemo: medicines of an evaluator's Seu José", () => {
  it("seeds the medicines and no doctors (the Nolie no longer messages doctors)", async () => {
    const store = await freshStore();
    await store.updateElder(PERSON, { name: "Seu José" });
    await seedVoiceDemo(store, PERSON, { address: false });
    expect(await store.medsOf(PERSON)).toHaveLength(2);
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
