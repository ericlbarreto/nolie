import { DEMO_ADDRESS } from "../db/seed.js";
import type { Store } from "./store.js";

/**
 * Demo data of the listening module for the person that the incident seed creates (Seu José): the registered
 * medications (so "o remédio da pressão" resolves) and the address used to look for nearby pharmacies.
 * Fictional address. Safe to run on every start: it only fills what is missing.
 */
export async function seedVoiceDemo(store: Store, personId: string, opts: { address?: boolean; doctorPhone?: string } = {}): Promise<void> {
  // Seeded once: after the family deletes a medicine it must not come back on restart. A person that already
  // has medicines is marked too, without inserting anything.
  if (!(await store.getElder(personId))?.meds_seeded) {
    if ((await store.medsOf(personId)).length === 0) {
      await store.insertMed({ id: `md_pressao_${personId}`, elder_id: personId, alias: "o da pressão", name: "Losartana", dose: "50 mg", purpose: "pressão", stock_status: "ok" });
      await store.insertMed({ id: `md_diabetes_${personId}`, elder_id: personId, alias: "o da diabetes", name: "Metformina", dose: "850 mg", purpose: "diabetes", stock_status: "ok" });
    }
    await store.setMedsSeeded(personId);
  }
  // Medicines seeded before the purpose existed get it, but never over a purpose the family set or cleared.
  await store.fillMedPurpose(personId, `md_pressao_${personId}`, "pressão");
  await store.fillMedPurpose(personId, `md_diabetes_${personId}`, "diabetes");
  // Doctors (evaluator mode): once, and only when the evaluator gave a phone to receive their messages.
  if (opts.doctorPhone && !(await store.getElder(personId))?.doctors_seeded) {
    await store.addDoctor(personId, { id: `dr_helena_${personId}`, name: "Dra. Helena Costa", specialty: "cardiologista", phone: opts.doctorPhone });
    await store.addDoctor(personId, { id: `dr_carlos_${personId}`, name: "Dr. Carlos Lima", specialty: "clinico geral", phone: opts.doctorPhone });
    await store.setDoctorsSeeded(personId);
  }
  const elder = await store.getElder(personId);
  // The person's address comes from the incident seed (the same demo address); only the city is the module's own.
  // A real address (not the demo one) is never touched; it still needs a city to look for pharmacies.
  if (opts.address !== false && elder && !elder.city && (!elder.address || elder.address === DEMO_ADDRESS.address)) {
    await store.updateElder(personId, { address: DEMO_ADDRESS.address, city: DEMO_ADDRESS.city });
  } else if (elder?.address && !elder.city) {
    await store.updateElder(personId, { city: DEMO_ADDRESS.city });
  }
}

/** Writes the home address and city of a demo person (the evaluator's own, not the fixed demo one). */
export async function seedVoiceHome(store: Store, personId: string, home: { address: string; city: string }): Promise<void> {
  await store.updateElder(personId, { address: home.address, city: home.city });
}
