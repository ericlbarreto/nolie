import { beforeEach, describe, expect, it } from "vitest";
import { PHONE_LOCATION_MAX_AGE_S, createLocator, describeLocation } from "../src/alerts/incident/location.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";
import { LocationStore } from "../src/services/locations.js";

const now = new Date("2026-11-21T15:00:00.000Z");
const secondsAgo = (s: number) => new Date(now.getTime() - s * 1000).toISOString();

let store: LocationStore;
let repo: InMemoryRepository;

beforeEach(async () => {
  store = new LocationStore();
  repo = new InMemoryRepository();
  await seedDemoData(repo);
});

describe("createLocator", () => {
  it("uses the phone's last location with its age when it is recent", async () => {
    store.set(DEMO_PERSON_ID, { lat: -23.55, lng: -46.63, accuracy_m: 12, captured_at: secondsAgo(180), received_at: secondsAgo(179) });
    const location = await createLocator({ store, repo })(DEMO_PERSON_ID, now);
    expect(location).toEqual({
      source: "phone",
      lat: -23.55,
      lng: -46.63,
      accuracy_m: 12,
      captured_at: new Date(secondsAgo(180)),
      age_s_at_open: 180,
    });
  });

  it("falls back to the registered place when the phone reading is too old", async () => {
    store.set(DEMO_PERSON_ID, { lat: 1, lng: 2, captured_at: secondsAgo(PHONE_LOCATION_MAX_AGE_S + 60), received_at: secondsAgo(1) });
    expect(await createLocator({ store, repo })(DEMO_PERSON_ID, now)).toEqual({
      source: "registered",
      address: "Rua das Flores, 120, Centro",
      captured_at: now,
      age_s_at_open: 0,
    });
  });

  it("uses the registered place when the phone never reported", async () => {
    expect((await createLocator({ store, repo })(DEMO_PERSON_ID, now))?.source).toBe("registered");
  });

  it("has nothing when there is neither a phone reading nor a registered address", async () => {
    await repo.upsertPerson({ person_id: "p2", display_name: "Sem endereço", rooms: ["sala"] });
    expect(await createLocator({ store, repo })("p2", now)).toBeUndefined();
    expect(await createLocator({ store, repo })("unknown", now)).toBeUndefined();
  });

  it("ignores a phone reading with an unreadable time", async () => {
    store.set(DEMO_PERSON_ID, { lat: 1, lng: 2, captured_at: "not a date", received_at: secondsAgo(1) });
    expect((await createLocator({ store, repo })(DEMO_PERSON_ID, now))?.source).toBe("registered");
  });
});

describe("describeLocation", () => {
  const phone = (age: number) => ({ source: "phone" as const, lat: -23.55, lng: -46.63, captured_at: now, age_s_at_open: age });

  it("says nothing is known when there is no location", () => {
    expect(describeLocation(undefined)).toEqual({ text: "local desconhecido" });
  });

  it("says the registered address, and never a room", () => {
    const registered = { source: "registered" as const, address: "Rua das Flores, 120, Centro", captured_at: now, age_s_at_open: 0 };
    expect(describeLocation(registered)).toEqual({ text: "no endereço cadastrado: Rua das Flores, 120, Centro" });
    expect(describeLocation({ source: "registered", captured_at: now, age_s_at_open: 0 })).toEqual({ text: "local desconhecido" });
  });

  it("computes the age at send time when given a time, never below zero", () => {
    const location = { source: "phone" as const, lat: 1, lng: 2, captured_at: new Date(now.getTime() - 180_000), age_s_at_open: 180 };
    expect(describeLocation(location).text).toBe("última localização do celular, há 3 min");
    expect(describeLocation(location, new Date(now.getTime() + 120_000)).text).toBe("última localização do celular, há 5 min");
    expect(describeLocation(location, new Date(now.getTime() - 600_000)).text).toBe("última localização do celular, agora há pouco");
  });

  it("describes the phone location with its age and a map link, in speakable text", () => {
    expect(describeLocation(phone(20))).toEqual({
      text: "última localização do celular, agora há pouco",
      link: "https://maps.google.com/?q=-23.55,-46.63",
    });
    expect(describeLocation(phone(180)).text).toBe("última localização do celular, há 3 min");
    expect(describeLocation(phone(7200)).text).toBe("última localização do celular, há 2 h");
    expect(describeLocation(phone(180)).text).not.toContain("http");
  });
});
