import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { incidentViewSchema } from "@nolie/shared";
import { buildApp } from "../src/app.js";
import type { TriageClassifier, TriageInput, TriageResult } from "../src/triage/classifier.js";
import { TriageService } from "../src/triage/service.js";
import { InMemoryRepository } from "../src/db/memory.js";
import { DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../src/db/seed.js";
import type { Incident } from "../src/db/types.js";
import { FakeWristband } from "../tools/fake-wristband.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => boolean | Promise<boolean>, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("timed out waiting for the condition");
    await sleep(10);
  }
}

let repo: InMemoryRepository;
let app: FastifyInstance;
let wristband: FakeWristband;
let inputs: TriageInput[];

const incidentOf = async (): Promise<Incident> => (await repo.listIncidentsByPerson(DEMO_PERSON_ID))[0]!;

async function start(classifier: TriageClassifier): Promise<void> {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  inputs = [];
  app = await buildApp({ repository: repo, classifier });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  wristband = new FakeWristband({ url: `ws://127.0.0.1:${address.port}/ws/device` });
  await wristband.connect();
}

const answering = (result: TriageResult | undefined): TriageClassifier => ({
  async classify(input) {
    inputs.push(input);
    return result;
  },
});

afterEach(async () => {
  wristband?.close();
  await app?.close();
});

describe("the clip reaches the classifier", () => {
  it("writes the answer on the incident and in the timeline, and changes no status", async () => {
    await start(answering({ verdict: "needs_help", transcript: "socorro, eu caí", explanation: "Pediu ajuda" }));
    await wristband.fall("confirmed", { clipSeconds: 1 });
    await until(async () => (await incidentOf()).triage !== undefined);

    const incident = await incidentOf();
    expect(incident.status).toBe("escalating"); // advisory: nothing was cancelled or confirmed
    expect(incident.triage).toMatchObject({ verdict: "needs_help", transcript: "socorro, eu caí", explanation: "Pediu ajuda" });
    expect(incident.timeline.find((t) => t.kind === "triage")).toMatchObject({ text: "Triagem: pediu ajuda (não é diagnóstico)" });
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatchObject({ incident_id: incident.id, clip: { sample_rate: 16000, channels: 1, bits: 16 } });
    expect(inputs[0]!.clip.pcm.length).toBe(16000 * 2);

    const view = await app.inject({ method: "GET", url: `/api/incidents/${incident.id}` });
    const parsed = incidentViewSchema.parse(view.json());
    expect(parsed.triage).toMatchObject({ verdict: "needs_help", transcript: "socorro, eu caí" });
  });

  it("an answer of ok does not switch off an alert that is already escalating", async () => {
    await start(answering({ verdict: "ok", explanation: "Disse que estava bem" }));
    await wristband.fall("confirmed", { clipSeconds: 1 });
    await until(async () => (await incidentOf()).triage !== undefined);
    expect((await incidentOf()).status).toBe("escalating");
  });

  it("leaves the incident alone when the classifier has nothing to say", async () => {
    await start(answering(undefined));
    await wristband.fall("confirmed", { clipSeconds: 1 });
    await until(() => inputs.length === 1);
    await sleep(50);
    const incident = await incidentOf();
    expect(incident.triage).toBeUndefined();
    expect(incident.timeline.some((t) => t.kind === "triage")).toBe(false);
  });

  it("an app without a classifier works as before", async () => {
    repo = new InMemoryRepository();
    await seedDemoData(repo);
    app = await buildApp({ repository: repo });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    wristband = new FakeWristband({ url: `ws://127.0.0.1:${address.port}/ws/device` });
    await wristband.connect();
    await wristband.fall("confirmed", { clipSeconds: 1 });
    expect((await incidentOf()).clip).toBeDefined();
  });
});

describe("TriageService on its own", () => {
  const clip = { clip_id: "c1", sample_rate: 16000, channels: 1 as const, bits: 16 as const, pcm: Buffer.alloc(32) };

  async function incidentInRepo() {
    repo = new InMemoryRepository();
    await seedDemoData(repo);
    const base = await buildApp({ repository: repo });
    await base.incidents.handleDeviceEvent({ type: "fall_detected", device_id: DEMO_DEVICE_ID, id: "b1-1", impact_g: 8.9 });
    return (await incidentOf()).id;
  }

  it("does not throw when the classifier throws, and logs it", async () => {
    const id = await incidentInRepo();
    const warnings: string[] = [];
    const service = new TriageService({
      repo,
      classifier: { classify: async () => Promise.reject(new Error("model offline")) },
      publish: () => undefined,
      logger: { warn: (m) => warnings.push(m) },
    });
    await expect(service.onClip(id, clip)).resolves.toBeUndefined();
    expect(warnings[0]).toContain("model offline");
    expect((await incidentOf()).triage).toBeUndefined();
  });

  it("gives up on a classifier that never answers", async () => {
    const id = await incidentInRepo();
    const warnings: string[] = [];
    const service = new TriageService({
      repo,
      classifier: { classify: () => new Promise(() => undefined) },
      publish: () => undefined,
      timeoutMs: 20,
      logger: { warn: (m) => warnings.push(m) },
    });
    await service.onClip(id, clip);
    expect(warnings[0]).toContain("timed out");
  });

  it("publishes the changed incident", async () => {
    const id = await incidentInRepo();
    const published: Incident[] = [];
    const service = new TriageService({
      repo,
      classifier: answering({ verdict: "unclear" }),
      publish: (incident) => published.push(incident),
    });
    await service.onClip(id, clip);
    expect(published).toHaveLength(1);
    expect(published[0]!.triage?.verdict).toBe("unclear");
    expect(published[0]!.timeline.at(-1)!.text).toBe("Triagem: não foi possível entender (não é diagnóstico)");
  });
});
