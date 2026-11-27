import type { Store } from "./store.js";

/**
 * Demo data of the listening module for the person that the incident seed creates (Seu José): the registered
 * medications (so "o remédio da pressão" resolves) and the address used to look for nearby pharmacies.
 * Fictional address. Safe to run on every start: it only fills what is missing.
 */
export async function seedVoiceDemo(store: Store, personId: string): Promise<void> {
  if ((await store.medsOf(personId)).length === 0) {
    await store.insertMed({ id: `md_pressao_${personId}`, elder_id: personId, alias: "o da pressão", name: "Losartana", dose: "50 mg", stock_status: "ok" });
    await store.insertMed({ id: `md_diabetes_${personId}`, elder_id: personId, alias: "o da diabetes", name: "Metformina", dose: "850 mg", stock_status: "ok" });
  }
  const elder = await store.getElder(personId);
  if (elder && !elder.address) await store.updateElder(personId, { address: "Rua das Acácias, 120", city: "São Paulo" });
  // The incident side now registers a home address of its own, so the address above is skipped; the city is still needed to look for pharmacies.
  else if (elder && !elder.city) await store.updateElder(personId, { city: "São Paulo" });
}
