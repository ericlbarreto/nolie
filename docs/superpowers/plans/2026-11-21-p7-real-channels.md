# P7: Real Channels (Phone Call, WhatsApp Message, Symptom Alerts and Weekly Summary) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the simulated channels with a real phone call (Twilio) and a real WhatsApp message (Cloud API), and add two more messages to the family: a symptom alert and a weekly summary.

**Architecture:** Each real channel is a `ChannelAdapter` (the interface from P4), so the conductor does not change its logic. Provider callbacks (a key pressed during the call, delivered and read receipts) come back through signature-checked webhooks and call two new conductor methods, `markAnswered` and `applyDelivery`. A real channel turns on only when its settings are complete; otherwise it stays simulated. Messages that are not part of a fall go through a small `Notifier` that reuses the WhatsApp client.

**Tech Stack:** TypeScript, Fastify 5, Vitest. No new dependencies: the providers are called with the built-in `fetch`, signatures use `node:crypto`.

**Spec:** [`../specs/2026-11-19-fall-incident-system-design.md`](../specs/2026-11-19-fall-incident-system-design.md), section 8 (channels, stage 2: P7) and section 9.3. This plan adds the phone call and the notifications, which the spec leaves as later stages.

## Global Constraints

- Timeline and spoken or written texts are pt-BR. Code and docs are English.
- **Consent (unchanged from P4):** a step runs only if the caregiver's membership lists its channel, and a call also needs `accepts_ai_calls`. Symptom alerts and the weekly summary go only to caregivers who list `whatsapp_message`.
- The system never calls SAMU 192 itself; it only shows the guidance.
- Every webhook checks the provider's signature (Twilio: `X-Twilio-Signature` over the public URL; Meta: `X-Hub-Signature-256` over the raw body). A request with a wrong signature changes nothing.
- No secret in the repository. Settings come from environment variables read only in `api/src/config.ts`; the real values live in `api/.env.real`, which `.env.*` in `.gitignore` already hides.
- A real channel is off unless **all** its settings are present. Everything keeps working with none of them (the default, and what the tests use).
- All provider calls go through an injectable `fetch`, so the tests never touch the network.
- The internal notification routes need `INTERNAL_TOKEN` and do not exist without it: they cause messages to real phones.

## Prerequisites

- P1, P2 and P4 are complete and `pnpm --filter @nolie/api test` passes.
- Tasks 1 to 7 need no accounts and no network. Task 8 needs a Twilio account, a Meta developer app and a public address (ngrok), and phones to receive the messages.

## Notes for whoever runs this

- Every code block in Tasks 1 to 7 was run before it was written here: the tests, the typecheck and the whole API suite pass at the end of each task, and the files that result from following the steps are identical to the ones that were tested. If something fails, stop and investigate.
- **Task 8 was not run.** Nothing here has been tried against Twilio or Meta, so the request shapes follow their public documentation and the unit tests use a fake `fetch`.
- Task 2 settles open decision 6 of `EXECUTION-NOTES.md` (re-check `escalating` before sending, keep a late result).
- Not in this plan: the family answering by WhatsApp text ("vou atender"); the WhatsApp call (needs a Meta business with a daily limit the team does not have); Telegram; a scheduled job that builds the weekly summary (it needs Mateus's voice data, so `weeklySummarySchema` is the agreed shape to fill); the `TriageClassifier`.

---


### Task 1: Building blocks: phone numbers, signatures, and the two conductor methods

**Files:**
- Create: `api/src/alerts/escalation/providers/phone.ts`, `api/src/alerts/escalation/providers/signatures.ts`
- Modify: `api/src/alerts/escalation/conductor.ts`
- Test: `api/test/providers/building-blocks.test.ts`, `api/test/providers/delivery.test.ts`

**Interfaces:**
Consumes: `EscalationConductor`, `updateIncidentWithRetry`, `entry()` (P4).
Produces:
- `normalizePhone(raw): string | undefined` (international format or nothing).
- `twilioSignature`, `verifyTwilio(authToken, url, params, header)`, `metaSignature`, `verifyMeta(appSecret, rawBody, header)`.
- `conductor.markAnswered(incidentId, caregiverId, text)`: marks the caregiver's `sent` step `answered`. `recordReply` now calls it.
- `conductor.applyDelivery(incidentId, order, "delivered" | "read" | "failed", detail?)`: a provider's later report about a step; forward only, never touches the timers.

- [ ] **Step 1: Write the failing test `api/test/providers/building-blocks.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { normalizePhone } from "../../src/alerts/escalation/providers/phone.js";
import { metaSignature, twilioSignature, verifyMeta, verifyTwilio } from "../../src/alerts/escalation/providers/signatures.js";

describe("normalizePhone", () => {
  it("keeps only a plus and the digits", () => {
    expect(normalizePhone("+55 (11) 91234-5678")).toBe("+5511912345678");
  });
  it("refuses a number without the international prefix", () => {
    expect(normalizePhone("11 91234-5678")).toBeUndefined();
    expect(normalizePhone("+55 1")).toBeUndefined();
  });
});

describe("signatures", () => {
  it("accepts the Twilio signature of the same url and fields, in any field order", () => {
    const url = "https://x.example/api/webhooks/twilio/voice/gather?incident=a&order=2";
    const header = twilioSignature("secret-token", url, { Digits: "1", CallSid: "CA1" });
    expect(verifyTwilio("secret-token", url, { CallSid: "CA1", Digits: "1" }, header)).toBe(true);
  });
  it("refuses a changed field, another token, or no header", () => {
    const url = "https://x.example/a";
    const header = twilioSignature("secret-token", url, { Digits: "1" });
    expect(verifyTwilio("secret-token", url, { Digits: "2" }, header)).toBe(false);
    expect(verifyTwilio("other-token", url, { Digits: "1" }, header)).toBe(false);
    expect(verifyTwilio("secret-token", url, { Digits: "1" }, undefined)).toBe(false);
  });
  it("checks the Meta signature of the raw body", () => {
    const body = '{"a":1}';
    expect(verifyMeta("app-secret", body, metaSignature("app-secret", body))).toBe(true);
    expect(verifyMeta("app-secret", body + " ", metaSignature("app-secret", body))).toBe(false);
    expect(verifyMeta("app-secret", body, undefined)).toBe(false);
  });
});
```

- [ ] **Step 2: Write the failing test `api/test/providers/delivery.test.ts`**

```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { DeviceEvent } from "@nolie/shared";
import { buildApp } from "../../src/app.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import type { Incident } from "../../src/db/types.js";

const t0 = new Date("2026-11-19T12:00:00.000Z").getTime();

let app: FastifyInstance;
let repo: InMemoryRepository;
let nowMs: number;
let incident: Incident;

const events: DeviceEvent[] = [
  { type: "fall_detected", device_id: DEMO_DEVICE_ID, id: "b1-1", impact_g: 8.9 },
  { type: "fall_checked", device_id: DEMO_DEVICE_ID, id: "b1-2", incident_ref: "b1-1", mad_g: 0.01, gyro_median_dps: 3, calm: true },
  { type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: "b1-3", incident_ref: "b1-1", impact_g: 8.9 },
];

const current = async () => (await repo.getIncident(incident.id))!;
const stepOf = async (order: number) => (await current()).escalation!.steps.find((s) => s.order === order)!;

beforeEach(async () => {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  nowMs = t0;
  app = await buildApp({ repository: repo, clock: () => new Date(nowMs) });
  for (const event of events) await app.incidents.handleDeviceEvent(event);
  await app.conductor.tick(); // step 1: Maria, WhatsApp (simulated)
  nowMs += 121_000;
  await app.conductor.tick(); // step 2: Pedro, call (simulated)
  incident = (await repo.listIncidentsByPerson(DEMO_PERSON_ID))[0]!;
});

describe("markAnswered", () => {
  it("marks the sent step of that caregiver as answered and writes the text", async () => {
    const stored = await app.conductor.markAnswered(incident.id, DEMO_CAREGIVERS.pedro, "Atendeu a ligação");
    expect(stored).toBeDefined();
    expect((await stepOf(2)).status).toBe("answered");
    expect((await stepOf(1)).status).toBe("sent");
    expect((await current()).timeline.at(-1)).toMatchObject({ kind: "step_answered", text: "Atendeu a ligação", caregiver_id: DEMO_CAREGIVERS.pedro });
  });

  it("does nothing for a caregiver who was not sent a step, or twice for the same step", async () => {
    expect(await app.conductor.markAnswered(incident.id, DEMO_CAREGIVERS.ana, "x")).toBeUndefined();
    await app.conductor.markAnswered(incident.id, DEMO_CAREGIVERS.pedro, "primeira");
    expect(await app.conductor.markAnswered(incident.id, DEMO_CAREGIVERS.pedro, "segunda")).toBeUndefined();
    expect((await current()).timeline.filter((t) => t.kind === "step_answered")).toHaveLength(1);
  });

  it("recordReply, the development helper, still works through it", async () => {
    await app.conductor.recordReply(incident.id, DEMO_CAREGIVERS.maria);
    expect((await stepOf(1)).status).toBe("answered");
    expect((await current()).timeline.at(-1)).toMatchObject({ text: "Respondeu ao aviso (simulado)" });
  });
});

describe("applyDelivery", () => {
  it("moves a sent step to delivered and then read, with a timeline entry each", async () => {
    await app.conductor.applyDelivery(incident.id, 1, "delivered");
    expect((await stepOf(1)).status).toBe("delivered");
    await app.conductor.applyDelivery(incident.id, 1, "read");
    expect((await stepOf(1)).status).toBe("read");
    expect((await current()).timeline.map((t) => t.kind)).toEqual(expect.arrayContaining(["step_delivered", "step_read"]));
  });

  it("never goes backwards, and never changes an answered or failed step", async () => {
    await app.conductor.applyDelivery(incident.id, 1, "read");
    expect(await app.conductor.applyDelivery(incident.id, 1, "delivered")).toBeUndefined();
    expect((await stepOf(1)).status).toBe("read");
    await app.conductor.markAnswered(incident.id, DEMO_CAREGIVERS.pedro, "atendeu");
    expect(await app.conductor.applyDelivery(incident.id, 2, "failed")).toBeUndefined();
    expect((await stepOf(2)).status).toBe("answered");
  });

  it("a failure after sending marks the step failed with the reason, and the incident keeps escalating", async () => {
    await app.conductor.applyDelivery(incident.id, 2, "failed", "Ligação não completada (no-answer)");
    expect((await stepOf(2)).status).toBe("failed");
    expect((await current()).timeline.at(-1)).toMatchObject({ kind: "step_failed", text: "Ligação não completada (no-answer)" });
    expect((await current()).status).toBe("escalating");
  });

  it("ignores an unknown step or incident", async () => {
    expect(await app.conductor.applyDelivery(incident.id, 9, "delivered")).toBeUndefined();
    expect(await app.conductor.applyDelivery("nope", 1, "delivered")).toBeUndefined();
  });

  it("also records a receipt that arrives after the incident was acknowledged", async () => {
    await app.incidents.caregiverAction(incident.id, { type: "ack", caregiver_id: DEMO_CAREGIVERS.maria });
    await app.conductor.applyDelivery(incident.id, 1, "read");
    expect((await stepOf(1)).status).toBe("read");
  });
});
```

- [ ] **Step 3: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/providers/building-blocks.test.ts test/providers/delivery.test.ts
```

Expected (it must fail first): FAIL: cannot resolve `providers/phone.js`, and `markAnswered` is not a function.

- [ ] **Step 4: Create `api/src/alerts/escalation/providers/phone.ts`**

```ts
/**
 * Turns "+55 11 91234-5678" into "+5511912345678". Returns undefined when the number is not in
 * international format (a "+" and 10 to 15 digits), so a wrong number fails the step with a
 * clear message instead of reaching the provider.
 */
export function normalizePhone(raw: string): string | undefined {
  const compact = raw.replace(/[\s().-]/g, "");
  return /^\+\d{10,15}$/.test(compact) ? compact : undefined;
}
```

- [ ] **Step 5: Create `api/src/alerts/escalation/providers/signatures.ts`**

```ts
import { createHmac, timingSafeEqual } from "node:crypto";

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Twilio signs the full public URL plus every form field (sorted by name) with the auth token. */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = url + Object.keys(params).sort().map((key) => key + params[key]).join("");
  return createHmac("sha1", authToken).update(data).digest("base64");
}

export function verifyTwilio(
  authToken: string,
  url: string,
  params: Record<string, string>,
  header: string | undefined,
): boolean {
  return !!header && safeEqual(twilioSignature(authToken, url, params), header);
}

/** Meta signs the raw request body with the app secret: `sha256=<hex>`. */
export function metaSignature(appSecret: string, rawBody: string): string {
  return "sha256=" + createHmac("sha256", appSecret).update(rawBody).digest("hex");
}

export function verifyMeta(appSecret: string, rawBody: string, header: string | undefined): boolean {
  return !!header && safeEqual(metaSignature(appSecret, rawBody), header);
}
```

- [ ] **Step 6: Edit `api/src/alerts/escalation/conductor.ts`**

Replace this exact text:

```ts
  /**
   * Development only: records that a caregiver "answered" the step they were sent, as if they
   * replied or picked up the call. It only marks that step as answered; the caller is responsible
   * for acknowledging the incident (which is what stops the rest of the chain).
   */
  async recordReply(incidentId: string, caregiverId: string): Promise<Incident | undefined> {
    const now = this.now();
    const stored = await updateIncidentWithRetry(this.deps.repo, incidentId, (current) => {
      if (current.status !== "escalating" || !current.escalation) return undefined;
      const step = current.escalation.steps.find((s) => s.caregiver_id === caregiverId && s.status === "sent");
      if (!step) return undefined;
      const next = structuredClone(current);
      const nextStep = next.escalation!.steps.find((s) => s.order === step.order)!;
      nextStep.status = "answered";
      next.updated_at = now;
      next.timeline.push(entry(now, "step_answered", "Respondeu ao aviso (simulado)", { order: step.order }, caregiverId));
      return next;
    });
    if (stored) this.deps.publish(stored, now);
    return stored;
  }
}
```

with:

```ts
  /**
   * Records that a caregiver answered the step they were sent (they replied, or pressed 1 during the
   * call). It only marks that step as answered; the caller acknowledges the incident, which is what
   * stops the rest of the chain.
   */
  async markAnswered(incidentId: string, caregiverId: string, text: string): Promise<Incident | undefined> {
    const now = this.now();
    const stored = await updateIncidentWithRetry(this.deps.repo, incidentId, (current) => {
      if (current.status !== "escalating" || !current.escalation) return undefined;
      const step = current.escalation.steps.find((s) => s.caregiver_id === caregiverId && s.status === "sent");
      if (!step) return undefined;
      const next = structuredClone(current);
      const nextStep = next.escalation!.steps.find((s) => s.order === step.order)!;
      nextStep.status = "answered";
      next.updated_at = now;
      next.timeline.push(entry(now, "step_answered", text, { order: step.order }, caregiverId));
      return next;
    });
    if (stored) this.deps.publish(stored, now);
    return stored;
  }

  /** Development only: answers as if the caregiver had replied. */
  async recordReply(incidentId: string, caregiverId: string): Promise<Incident | undefined> {
    return this.markAnswered(incidentId, caregiverId, "Respondeu ao aviso (simulado)");
  }

  /**
   * A provider reports what happened to a step after it was sent (delivered, read, failed).
   * A step only moves forward (sent, delivered, read) and an answered step is never changed.
   * This does not touch the timers: the next step was already scheduled when this one was sent.
   */
  async applyDelivery(
    incidentId: string,
    order: number,
    status: "delivered" | "read" | "failed",
    detail?: string,
  ): Promise<Incident | undefined> {
    const now = this.now();
    const rank: Record<string, number> = { sent: 1, delivered: 2, read: 3 };
    const stored = await updateIncidentWithRetry(this.deps.repo, incidentId, (current) => {
      const step = current.escalation?.steps.find((s) => s.order === order);
      if (!step) return undefined;
      const from = rank[step.status];
      if (from === undefined) return undefined; // pending, sending, answered, skipped, failed: leave it
      if (status === "failed" ? step.status !== "sent" : rank[status]! <= from) return undefined;
      const next = structuredClone(current);
      const nextStep = next.escalation!.steps.find((s) => s.order === order)!;
      nextStep.status = status;
      next.updated_at = now;
      const kind = status === "delivered" ? "step_delivered" : status === "read" ? "step_read" : "step_failed";
      const text = detail ?? (status === "delivered" ? "Entregue" : status === "read" ? "Lida" : "Falhou depois do envio");
      next.timeline.push(entry(now, kind, text, { order, channel: nextStep.channel }, nextStep.caregiver_id));
      return next;
    });
    if (stored) this.deps.publish(stored, now);
    return stored;
  }
}
```

- [ ] **Step 7: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/providers/building-blocks.test.ts test/providers/delivery.test.ts
```

Expected: **13 tests pass**.

- [ ] **Step 8: Run**

```bash
pnpm --filter @nolie/api test
```

Expected: the whole suite still passes (**178 tests**; the MongoDB ones are skipped without `MONGO_MEMORY=1`).

- [ ] **Step 9: Run**

```bash
pnpm -r typecheck
```

Expected: no errors.

- [ ] **Step 10: Commit**

```bash
git add api/src/alerts/escalation api/test/providers
git commit -m "feat(api): phone numbers, provider signatures, step answered and delivery reports"
```

---

### Task 2: Conductor safety: never send after an answer, and keep the result of a send in flight

**Files:**
- Modify: `api/src/alerts/escalation/conductor.ts`
- Test: `api/test/providers/late-results.test.ts`

**Interfaces:**
Consumes: `EscalationConductor.runStep` and `finishStep` (P4).
Produces: two guarantees real channels need (the simulated ones hid them). (1) Right before `adapter.send`, the conductor re-reads the incident; if it is no longer `escalating` the step becomes `skipped` and nothing is sent. (2) If the incident was acknowledged while a send was in flight, the result (for example a call id) is still stored on the step, but no further step or timer is scheduled. This settles open decision 6 of `EXECUTION-NOTES.md`.

- [ ] **Step 1: Write the failing test `api/test/providers/late-results.test.ts`**

```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { DeviceEvent } from "@nolie/shared";
import { buildApp } from "../../src/app.js";
import { createSimulatedAdapters } from "../../src/alerts/escalation/adapters/simulated.js";
import type { ChannelAdapter } from "../../src/alerts/escalation/types.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";

const t0 = new Date("2026-11-19T12:00:00.000Z");

const events: DeviceEvent[] = [
  { type: "fall_detected", device_id: DEMO_DEVICE_ID, id: "b1-1", impact_g: 8.9 },
  { type: "fall_checked", device_id: DEMO_DEVICE_ID, id: "b1-2", incident_ref: "b1-1", mad_g: 0.01, gyro_median_dps: 3, calm: true },
  { type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: "b1-3", incident_ref: "b1-1", impact_g: 8.9 },
];

let repo: InMemoryRepository;
let app: FastifyInstance;

const incidentOf = async () => (await repo.listIncidentsByPerson(DEMO_PERSON_ID))[0]!;
const ack = async () =>
  app.incidents.caregiverAction((await incidentOf()).id, { type: "ack", caregiver_id: DEMO_CAREGIVERS.maria });

beforeEach(async () => {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
});

describe("a caregiver acts while a step is going out", () => {
  it("does not send when the incident was acknowledged after the step was claimed", async () => {
    let armed = false;
    const spy = new Proxy(repo, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (prop === "getPerson" && typeof value === "function") {
          return async (...args: unknown[]) => {
            if (armed) {
              armed = false;
              await ack(); // lands between the claim and the send
            }
            return (value as (...a: unknown[]) => unknown).apply(target, args);
          };
        }
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    let sends = 0;
    app = await buildApp({
      repository: spy,
      clock: () => t0,
      adapters: createSimulatedAdapters({ onSend: () => sends++ }),
    });
    for (const event of events) await app.incidents.handleDeviceEvent(event);
    armed = true;
    await app.conductor.tick();

    expect(sends).toBe(0);
    const incident = await incidentOf();
    expect(incident.status).toBe("acknowledged");
    expect(incident.escalation!.steps[0]).toMatchObject({ status: "skipped", detail: "Não enviado: alguém já respondeu ao incidente" });
    expect(incident.escalation!.next_due_at).toBeUndefined();
  });

  it("records the result of a send that was already in flight, and schedules nothing more", async () => {
    const adapter: ChannelAdapter = {
      channel: "whatsapp_message",
      async send() {
        await ack(); // the answer arrives while the message is being sent
        return { status: "sent", provider_ref: "wamid.9", detail: "WhatsApp enviado" };
      },
    };
    app = await buildApp({ repository: repo, clock: () => t0, adapters: { whatsapp_message: adapter } });
    for (const event of events) await app.incidents.handleDeviceEvent(event);
    await app.conductor.tick();

    const incident = await incidentOf();
    expect(incident.status).toBe("acknowledged");
    expect(incident.escalation!.steps[0]).toMatchObject({ status: "sent", provider_ref: "wamid.9" });
    expect(incident.timeline.map((t) => t.kind)).toContain("step_sent");
    expect(incident.escalation!.next_due_at).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/providers/late-results.test.ts
```

Expected (it must fail first): FAIL in both tests: the first sends anyway (`sends` is 1), the second loses the result (the step is not `sent`).

- [ ] **Step 3: Edit `api/src/alerts/escalation/conductor.ts`**

Replace this exact text:

```ts
    // 3. Send.
    const adapter = this.deps.adapters[step.channel];
```

with:

```ts
    // 3. A caregiver may have acted while this step was being claimed: never call or write after that.
    const latest = await repo.getIncident(incident.id);
    if (!latest || latest.status !== "escalating") {
      await this.finishStep(
        incident.id,
        step.order,
        { status: "skipped", detail: "Não enviado: alguém já respondeu ao incidente" },
        this.now(),
      );
      return;
    }

    // 4. Send.
    const adapter = this.deps.adapters[step.channel];
```

- [ ] **Step 4: Edit `api/src/alerts/escalation/conductor.ts`**

Replace this exact text:

```ts
      const escalation = current.escalation;
      const target = escalation?.steps.find((s) => s.order === order);
      if (!escalation || !target || current.status !== "escalating") return undefined;
      if (target.status !== "sending") return undefined; // someone else (an ack) already settled it
```

with:

```ts
      const escalation = current.escalation;
      const target = escalation?.steps.find((s) => s.order === order);
      if (!escalation || !target) return undefined;
      if (target.status !== "sending") return undefined; // someone else already settled it
      // The incident may have been acknowledged while the message or call was going out. The result
      // is still recorded (a call was placed, and its id is needed), but nothing more is scheduled.
      const stillEscalating = current.status === "escalating";
```

- [ ] **Step 5: Edit `api/src/alerts/escalation/conductor.ts`**

Replace this exact text:

```ts
      this.schedule(nextEscalation, nextStep, result.status, at);
      return next;
```

with:

```ts
      if (stillEscalating) this.schedule(nextEscalation, nextStep, result.status, at);
      return next;
```

- [ ] **Step 6: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/providers/late-results.test.ts test/alerts/conductor.test.ts test/escalation-flow.test.ts
```

Expected: **28 tests pass**: the new ones and the P4 conductor and flow tests.

- [ ] **Step 7: Run**

```bash
pnpm -r typecheck
```

Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add api/src/alerts/escalation api/test/providers
git commit -m "fix(api): do not send after an answer, keep the result of a send in flight"
```

---

### Task 3: Real phone call with Twilio and its webhooks

**Files:**
- Create: `api/src/alerts/escalation/providers/twilio-call.ts`, `api/src/routes/webhooks.ts`
- Modify: `api/src/app.ts`
- Test: `api/test/providers/twilio-call.test.ts`, `api/test/providers/webhooks-twilio.test.ts`

**Interfaces:**
Consumes: Task 1 (`normalizePhone`, `verifyTwilio`, `markAnswered`, `applyDelivery`); `ChannelAdapter`, `IncidentContext`, `SendResult` (P4); `IncidentService.caregiverAction` (P2).
Produces:
- `createTwilioCallAdapter({ accountSid, authToken, from, publicBaseUrl, fetch? })`: a `ChannelAdapter` for `phone_call`. `buildCallTwiml({ personName, locationText, gatherUrl })`.
- `registerWebhookRoutes(app, conductor, service, { twilio?, whatsapp? })` and the type `WebhookOptions`. With `twilio` set: `POST /api/webhooks/twilio/voice/gather` (key pressed) and `POST /api/webhooks/twilio/voice/status` (call progress), both signature-checked.
- `buildApp` option `webhooks`.

- [ ] **Step 1: Write the failing test `api/test/providers/twilio-call.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { buildCallTwiml, createTwilioCallAdapter } from "../../src/alerts/escalation/providers/twilio-call.js";
import type { IncidentContext } from "../../src/alerts/escalation/types.js";
import type { EscalationStep, Incident } from "../../src/db/types.js";

const step: EscalationStep = { order: 2, caregiver_id: "cg_pedro", channel: "phone_call", wait_s: 120, status: "sending" };
const context = (phone: string): IncidentContext => ({
  incident: { id: "inc-1" } as Incident,
  person: { person_id: "p", display_name: "Seu José" },
  caregiver: { caregiver_id: "cg_pedro", name: "Pedro", phone },
  membership: {} as IncidentContext["membership"],
  at: new Date("2026-11-19T15:30:00.000Z"),
  locationText: "na sala",
});

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("Twilio call adapter", () => {
  const config = { accountSid: "AC123", authToken: "tok", from: "+15005550006", publicBaseUrl: "https://nolie.example/" };

  it("places the call with the script and the callbacks", async () => {
    const { impl, calls } = fakeFetch(201, { sid: "CA999" });
    const adapter = createTwilioCallAdapter({ ...config, fetch: impl });
    const result = await adapter.send(step, context("+55 11 91234-5678"));
    expect(result).toEqual({ status: "sent", provider_ref: "CA999", detail: "Ligando para Pedro" });
    expect(calls[0]!.url).toBe("https://api.twilio.com/2010-04-01/Accounts/AC123/Calls.json");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Basic ${Buffer.from("AC123:tok").toString("base64")}`);
    const body = new URLSearchParams(calls[0]!.init.body as URLSearchParams);
    expect(body.get("To")).toBe("+5511912345678");
    expect(body.get("From")).toBe("+15005550006");
    expect(body.get("Twiml")).toContain("Seu José pode ter caído, na sala");
    expect(body.get("Twiml")).toContain("https://nolie.example/api/webhooks/twilio/voice/gather?incident=inc-1&amp;order=2");
    expect(body.get("StatusCallback")).toBe("https://nolie.example/api/webhooks/twilio/voice/status?incident=inc-1&order=2");
    expect(body.getAll("StatusCallbackEvent")).toEqual(["answered", "completed"]);
  });

  it("fails with a readable detail when Twilio refuses", async () => {
    const { impl } = fakeFetch(400, { message: "The number is unverified" });
    const result = await createTwilioCallAdapter({ ...config, fetch: impl }).send(step, context("+5511912345678"));
    expect(result).toEqual({ status: "failed", detail: "Twilio recusou a ligação: The number is unverified" });
  });

  it("fails without calling Twilio when the phone is not international", async () => {
    const { impl, calls } = fakeFetch(201, {});
    const result = await createTwilioCallAdapter({ ...config, fetch: impl }).send(step, context("11 91234-5678"));
    expect(result.status).toBe("failed");
    expect(calls).toHaveLength(0);
  });

  it("fails when the network fails", async () => {
    const broken = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    const result = await createTwilioCallAdapter({ ...config, fetch: broken }).send(step, context("+5511912345678"));
    expect(result).toMatchObject({ status: "failed" });
  });

  it("escapes what goes into the script", () => {
    const xml = buildCallTwiml({ personName: "A & B <c>", locationText: "x", gatherUrl: "https://x/?a=1&b=2" });
    expect(xml).toContain("A &amp; B &lt;c&gt;");
    expect(xml).toContain('action="https://x/?a=1&amp;b=2"');
  });
});
```

- [ ] **Step 2: Write the failing test `api/test/providers/webhooks-twilio.test.ts`**

```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { DeviceEvent } from "@nolie/shared";
import { buildApp } from "../../src/app.js";
import { twilioSignature } from "../../src/alerts/escalation/providers/signatures.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import type { Incident } from "../../src/db/types.js";

const BASE = "https://nolie.example";
const TWILIO_TOKEN = "twilio-auth-token";
const t0 = new Date("2026-11-19T12:00:00.000Z").getTime();

let app: FastifyInstance;
let repo: InMemoryRepository;
let nowMs: number;
let incident: Incident;

const events = (id: string): DeviceEvent[] => [
  { type: "fall_detected", device_id: DEMO_DEVICE_ID, id: `${id}-1`, impact_g: 8.9 },
  { type: "fall_checked", device_id: DEMO_DEVICE_ID, id: `${id}-2`, incident_ref: `${id}-1`, mad_g: 0.01, gyro_median_dps: 3, calm: true },
  { type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: `${id}-3`, incident_ref: `${id}-1`, impact_g: 8.9 },
];

const current = async () => (await repo.getIncident(incident.id))!;
const stepOf = async (order: number) => (await current()).escalation!.steps.find((s) => s.order === order)!;

beforeEach(async () => {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  nowMs = t0;
  app = await buildApp({
    repository: repo,
    clock: () => new Date(nowMs),
    webhooks: {
      twilio: { authToken: TWILIO_TOKEN, publicBaseUrl: BASE },
    },
  });
  for (const event of events("b1")) await app.incidents.handleDeviceEvent(event);
  await app.conductor.tick(); // Maria, step 1
  nowMs += 121_000;
  await app.conductor.tick(); // Pedro, step 2
  incident = (await repo.listIncidentsByPerson(DEMO_PERSON_ID))[0]!;
});

function twilioPost(path: string, fields: Record<string, string>, options: { badSignature?: boolean } = {}) {
  const signature = options.badSignature ? "AAAA" : twilioSignature(TWILIO_TOKEN, `${BASE}${path}`, fields);
  return app.inject({
    method: "POST",
    url: path,
    payload: new URLSearchParams(fields).toString(),
    headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature },
  });
}

const status = (state: string, order = 1) => ({
  entry: [{ changes: [{ value: { statuses: [{ id: "wamid.1", status: state, biz_opaque_callback_data: `${incident.id}:${order}` }] } }] }],
});

describe("both steps were sent", () => {
  it("starts from the escalating incident of the setup", async () => {
    expect((await current()).status).toBe("escalating");
    expect((await stepOf(1)).status).toBe("sent");
    expect((await stepOf(2)).status).toBe("sent");
  });
});

describe("Twilio: the caregiver presses a key", () => {
  const path = () => `/api/webhooks/twilio/voice/gather?incident=${incident.id}&order=2`;

  it("pressing 1 marks the step answered and acknowledges the incident", async () => {
    const response = await twilioPost(path(), { CallSid: "CA1", Digits: "1" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/xml");
    expect(response.body).toContain("A família foi avisada");
    const after = await current();
    expect(after.status).toBe("acknowledged");
    expect((await stepOf(2)).status).toBe("answered");
    expect(after.timeline.map((t) => t.kind)).toEqual(expect.arrayContaining(["step_answered", "acknowledged"]));
  });

  it("any other key changes nothing", async () => {
    const response = await twilioPost(path(), { CallSid: "CA1", Digits: "2" });
    expect(response.statusCode).toBe(200);
    expect((await current()).status).toBe("escalating");
  });

  it("refuses a request with a wrong signature and changes nothing", async () => {
    const response = await twilioPost(path(), { CallSid: "CA1", Digits: "1" }, { badSignature: true });
    expect(response.statusCode).toBe(403);
    expect((await current()).status).toBe("escalating");
  });

  it("an unknown incident is answered politely and changes nothing", async () => {
    const response = await twilioPost("/api/webhooks/twilio/voice/gather?incident=nope&order=2", { Digits: "1" });
    expect(response.statusCode).toBe(200);
    expect((await current()).status).toBe("escalating");
  });
});

describe("Twilio: call progress", () => {
  const path = () => `/api/webhooks/twilio/voice/status?incident=${incident.id}&order=2`;

  it("an answered call is recorded as delivered", async () => {
    expect((await twilioPost(path(), { CallStatus: "in-progress" })).statusCode).toBe(204);
    expect((await stepOf(2)).status).toBe("delivered");
    expect((await current()).timeline.at(-1)).toMatchObject({ kind: "step_delivered", text: "Ligação atendida" });
  });

  it("a call nobody answered is recorded as failed, and the incident keeps escalating", async () => {
    await twilioPost(path(), { CallStatus: "no-answer" });
    expect((await stepOf(2)).status).toBe("failed");
    expect((await current()).status).toBe("escalating");
  });

  it("a finished call after it was answered by key does not undo the answer", async () => {
    await twilioPost(`/api/webhooks/twilio/voice/gather?incident=${incident.id}&order=2`, { Digits: "1" });
    await twilioPost(path(), { CallStatus: "no-answer" });
    expect((await stepOf(2)).status).toBe("answered");
  });
});

describe("the rest of the API", () => {
  it("does not break JSON parsing in the rest of the API", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/incidents/${incident.id}/ack`,
      payload: { caregiver_id: DEMO_CAREGIVERS.maria },
    });
    expect(response.statusCode).toBe(200);
  });
});
```

- [ ] **Step 3: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/providers/twilio-call.test.ts test/providers/webhooks-twilio.test.ts
```

Expected (it must fail first): FAIL: cannot resolve `providers/twilio-call.js`.

- [ ] **Step 4: Create `api/src/alerts/escalation/providers/twilio-call.ts`**

```ts
import type { ChannelAdapter, SendResult } from "../types.js";
import { normalizePhone } from "./phone.js";

export interface TwilioCallConfig {
  accountSid: string;
  authToken: string;
  /** The Twilio number the call comes from, in international format. */
  from: string;
  /** Public address of this server, without a trailing slash. Twilio calls it back. */
  publicBaseUrl: string;
  /** Injectable for tests. */
  fetch?: typeof fetch;
}

const escapeXml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** What the caregiver hears, and the key that confirms (TwiML, Twilio's call script). */
export function buildCallTwiml(options: { personName: string; locationText: string; gatherUrl: string }): string {
  const speech = escapeXml(
    `Atenção. ${options.personName} pode ter caído, ${options.locationText}. ` +
      `Se você vai atender agora, aperte 1.`,
  );
  return (
    `<Response>` +
    `<Gather input="dtmf" numDigits="1" timeout="10" method="POST" action="${escapeXml(options.gatherUrl)}">` +
    `<Say language="pt-BR">${speech}</Say>` +
    `</Gather>` +
    `<Say language="pt-BR">Não recebemos resposta. Vamos avisar outra pessoa.</Say>` +
    `</Response>`
  );
}

/** Places a real phone call through Twilio. Replaces the simulated `phone_call` adapter. */
export function createTwilioCallAdapter(config: TwilioCallConfig): ChannelAdapter {
  const doFetch = config.fetch ?? fetch;
  const base = config.publicBaseUrl.replace(/\/$/, "");
  return {
    channel: "phone_call",
    async send(step, context): Promise<SendResult> {
      const to = normalizePhone(context.caregiver.phone);
      if (!to) {
        return { status: "failed", detail: `Telefone de ${context.caregiver.name} fora do formato internacional (+55...)` };
      }
      const query = `incident=${encodeURIComponent(context.incident.id)}&order=${step.order}`;
      const body = new URLSearchParams({
        To: to,
        From: config.from,
        Twiml: buildCallTwiml({
          personName: context.person.display_name,
          locationText: context.locationText,
          gatherUrl: `${base}/api/webhooks/twilio/voice/gather?${query}`,
        }),
        StatusCallback: `${base}/api/webhooks/twilio/voice/status?${query}`,
        StatusCallbackMethod: "POST",
      });
      body.append("StatusCallbackEvent", "answered");
      body.append("StatusCallbackEvent", "completed");
      const auth = Buffer.from(`${config.accountSid}:${config.authToken}`).toString("base64");
      try {
        const response = await doFetch(`https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Calls.json`, {
          method: "POST",
          headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
          body,
        });
        const json = (await response.json().catch(() => ({}))) as { sid?: string; message?: string };
        if (!response.ok) {
          return { status: "failed", detail: `Twilio recusou a ligação: ${json.message ?? response.status}` };
        }
        return { status: "sent", provider_ref: json.sid, detail: `Ligando para ${context.caregiver.name}` };
      } catch (error) {
        return { status: "failed", detail: `Erro ao ligar para ${context.caregiver.name}: ${String(error)}` };
      }
    },
  };
}
```

- [ ] **Step 5: Create `api/src/routes/webhooks.ts`**

```ts
import type { FastifyInstance } from "fastify";
import type { EscalationConductor } from "../alerts/escalation/conductor.js";
import { verifyTwilio } from "../alerts/escalation/providers/signatures.js";
import type { IncidentService } from "../alerts/incident/service.js";

export interface WebhookOptions {
  twilio?: { authToken: string; publicBaseUrl: string };
}

const twiml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
const say = (text: string) => `<Say language="pt-BR">${text}</Say>`;

/** Calls and messages come back here: a pressed key, a delivery or read receipt. Every request is signature-checked. */
export function registerWebhookRoutes(
  app: FastifyInstance,
  conductor: EscalationConductor,
  service: IncidentService,
  options: WebhookOptions,
): void {
  // Own scope: the providers need the raw or form body, and the rest of the API keeps its JSON parser.
  void app.register(async (scope) => {
    scope.removeContentTypeParser("application/json");
    scope.addContentTypeParser("application/json", { parseAs: "string" }, (_request, body, done) => done(null, body));
    scope.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_request, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    });

    const { twilio } = options;

    if (twilio) {
      const checked = (request: { url: string; body: unknown; headers: Record<string, unknown> }): Record<string, string> | undefined => {
        const params = (request.body ?? {}) as Record<string, string>;
        const header = request.headers["x-twilio-signature"];
        const url = `${twilio.publicBaseUrl.replace(/\/$/, "")}${request.url}`;
        return verifyTwilio(twilio.authToken, url, params, typeof header === "string" ? header : undefined) ? params : undefined;
      };

      // The caregiver pressed a key during the call.
      scope.post<{ Querystring: { incident?: string; order?: string } }>(
        "/api/webhooks/twilio/voice/gather",
        async (request, reply) => {
          const params = checked(request);
          if (!params) return reply.code(403).send({ error: "invalid signature" });
          reply.type("text/xml");
          const incident = await app.repository.getIncident(request.query.incident ?? "");
          const step = incident?.escalation?.steps.find((s) => s.order === Number(request.query.order));
          if (!incident || !step || params.Digits !== "1") return twiml(say("Tudo bem."));
          const answered = await conductor.markAnswered(incident.id, step.caregiver_id, "Atendeu a ligação e apertou 1");
          if (answered) await service.caregiverAction(incident.id, { type: "ack", caregiver_id: step.caregiver_id });
          return twiml(say("Obrigado. A família foi avisada de que você vai atender."));
        },
      );

      // Call progress: answered, or it ended without an answer.
      scope.post<{ Querystring: { incident?: string; order?: string } }>(
        "/api/webhooks/twilio/voice/status",
        async (request, reply) => {
          const params = checked(request);
          if (!params) return reply.code(403).send({ error: "invalid signature" });
          const id = request.query.incident ?? "";
          const order = Number(request.query.order);
          const status = params.CallStatus;
          if (status === "in-progress") await conductor.applyDelivery(id, order, "delivered", "Ligação atendida");
          else if (status === "busy" || status === "no-answer" || status === "failed" || status === "canceled") {
            await conductor.applyDelivery(id, order, "failed", `Ligação não completada (${status})`);
          }
          return reply.code(204).send();
        },
      );
    }
  });
}
```

- [ ] **Step 6: Edit `api/src/app.ts`**

Replace this exact text:

```ts
import { registerDevRoutes } from "./routes/dev.js";
```

with:

```ts
import { registerDevRoutes } from "./routes/dev.js";
import { registerWebhookRoutes, type WebhookOptions } from "./routes/webhooks.js";
```

- [ ] **Step 7: Edit `api/src/app.ts`**

Replace this exact text:

```ts
  /** Registers the development-only routes. */
  devEndpoints?: boolean;
}
```

with:

```ts
  /** Registers the development-only routes. */
  devEndpoints?: boolean;
  /** Provider webhooks (Twilio, WhatsApp). Each one is registered only when its settings are given. */
  webhooks?: WebhookOptions;
}
```

- [ ] **Step 8: Edit `api/src/app.ts`**

Replace this exact text:

```ts
  if (options.devEndpoints) registerDevRoutes(app, conductor, incidents);
```

with:

```ts
  if (options.devEndpoints) registerDevRoutes(app, conductor, incidents);
  if (options.webhooks) registerWebhookRoutes(app, conductor, incidents, options.webhooks);
```

- [ ] **Step 9: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/providers/twilio-call.test.ts test/providers/webhooks-twilio.test.ts
```

Expected: **14 tests pass**.

- [ ] **Step 10: Run**

```bash
pnpm -r typecheck
```

Expected: no errors.

- [ ] **Step 11: Commit**

```bash
git add api/src api/test/providers
git commit -m "feat(api): real phone call through Twilio, with the key-press and status webhooks"
```

---

### Task 4: WhatsApp message with the Cloud API and its webhook

**Files:**
- Create: `api/src/alerts/escalation/providers/whatsapp-client.ts`, `api/src/alerts/escalation/providers/whatsapp-message.ts`
- Modify: `api/src/routes/webhooks.ts`
- Test: `api/test/providers/whatsapp.test.ts`, `api/test/providers/webhooks-whatsapp.test.ts`

**Interfaces:**
Consumes: Task 1 (`normalizePhone`, `verifyMeta`, `applyDelivery`); Task 2 (`registerWebhookRoutes`, `WebhookOptions`).
Produces:
- `WhatsAppClient.sendTemplate({ to, template, language, params, callbackData? })` returning `{ ok: true, id } | { ok: false, error }`, and `createWhatsAppClient({ accessToken, phoneNumberId, apiVersion?, fetch? })`. Task 4 reuses the client.
- `createWhatsAppMessageAdapter({ client, template, language? })`: a `ChannelAdapter` for `whatsapp_message`. The template body takes `{{1}}` person, `{{2}}` place, `{{3}}` time. It sends `biz_opaque_callback_data = "<incident id>:<step order>"`.
- With `whatsapp` set in `WebhookOptions`: `GET /api/webhooks/whatsapp` (Meta's setup check) and `POST /api/webhooks/whatsapp` (delivered, read and failed receipts, signature-checked).

- [ ] **Step 1: Write the failing test `api/test/providers/whatsapp.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { createWhatsAppClient } from "../../src/alerts/escalation/providers/whatsapp-client.js";
import { createWhatsAppMessageAdapter } from "../../src/alerts/escalation/providers/whatsapp-message.js";
import type { IncidentContext } from "../../src/alerts/escalation/types.js";
import type { EscalationStep, Incident } from "../../src/db/types.js";

const step: EscalationStep = { order: 2, caregiver_id: "cg_pedro", channel: "phone_call", wait_s: 120, status: "sending" };
const context = (phone: string): IncidentContext => ({
  incident: { id: "inc-1" } as Incident,
  person: { person_id: "p", display_name: "Seu José" },
  caregiver: { caregiver_id: "cg_pedro", name: "Pedro", phone },
  membership: {} as IncidentContext["membership"],
  at: new Date("2026-11-19T15:30:00.000Z"),
  locationText: "na sala",
});

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("WhatsApp client and message adapter", () => {
  it("sends a template with the parameters and the callback data", async () => {
    const { impl, calls } = fakeFetch(200, { messages: [{ id: "wamid.1" }] });
    const client = createWhatsAppClient({ accessToken: "T", phoneNumberId: "1055", fetch: impl });
    const adapter = createWhatsAppMessageAdapter({ client, template: "queda_detectada" });
    const result = await adapter.send({ ...step, order: 1, channel: "whatsapp_message" }, context("+55 11 91234-5678"));
    expect(result).toEqual({ status: "sent", provider_ref: "wamid.1", detail: "WhatsApp enviado para Pedro" });
    expect(calls[0]!.url).toBe("https://graph.facebook.com/v21.0/1055/messages");
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer T");
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      messaging_product: "whatsapp",
      to: "5511912345678",
      type: "template",
      template: {
        name: "queda_detectada",
        language: { code: "pt_BR" },
        components: [
          { type: "body", parameters: [{ type: "text", text: "Seu José" }, { type: "text", text: "na sala" }, { type: "text", text: "12:30" }] },
        ],
      },
      biz_opaque_callback_data: "inc-1:1",
    });
  });

  it("fails with Meta's own message when it refuses", async () => {
    const { impl } = fakeFetch(400, { error: { message: "Recipient not in allowed list" } });
    const client = createWhatsAppClient({ accessToken: "T", phoneNumberId: "1055", fetch: impl });
    const result = await createWhatsAppMessageAdapter({ client, template: "t" }).send(step, context("+5511912345678"));
    expect(result).toEqual({
      status: "failed",
      detail: "WhatsApp recusou a mensagem para Pedro: Recipient not in allowed list",
    });
  });

  it("fails without calling Meta when the phone is not international", async () => {
    const { impl, calls } = fakeFetch(200, {});
    const client = createWhatsAppClient({ accessToken: "T", phoneNumberId: "1055", fetch: impl });
    const result = await client.sendTemplate({ to: "abc", template: "t", language: "pt_BR", params: [] });
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Write the failing test `api/test/providers/webhooks-whatsapp.test.ts`**

```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { DeviceEvent } from "@nolie/shared";
import { buildApp } from "../../src/app.js";
import { metaSignature } from "../../src/alerts/escalation/providers/signatures.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_DEVICE_ID, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import type { Incident } from "../../src/db/types.js";

const BASE = "https://nolie.example";
const APP_SECRET = "meta-app-secret";
const VERIFY = "verify-token-123";
const t0 = new Date("2026-11-19T12:00:00.000Z").getTime();

let app: FastifyInstance;
let repo: InMemoryRepository;
let nowMs: number;
let incident: Incident;

const events = (id: string): DeviceEvent[] => [
  { type: "fall_detected", device_id: DEMO_DEVICE_ID, id: `${id}-1`, impact_g: 8.9 },
  { type: "fall_checked", device_id: DEMO_DEVICE_ID, id: `${id}-2`, incident_ref: `${id}-1`, mad_g: 0.01, gyro_median_dps: 3, calm: true },
  { type: "fall_confirmed", device_id: DEMO_DEVICE_ID, id: `${id}-3`, incident_ref: `${id}-1`, impact_g: 8.9 },
];

const current = async () => (await repo.getIncident(incident.id))!;
const stepOf = async (order: number) => (await current()).escalation!.steps.find((s) => s.order === order)!;

beforeEach(async () => {
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  nowMs = t0;
  app = await buildApp({
    repository: repo,
    clock: () => new Date(nowMs),
    webhooks: {
      whatsapp: { appSecret: APP_SECRET, verifyToken: VERIFY },
    },
  });
  for (const event of events("b1")) await app.incidents.handleDeviceEvent(event);
  await app.conductor.tick(); // Maria, step 1
  nowMs += 121_000;
  await app.conductor.tick(); // Pedro, step 2
  incident = (await repo.listIncidentsByPerson(DEMO_PERSON_ID))[0]!;
});

function metaPost(payload: unknown, options: { badSignature?: boolean } = {}) {
  const raw = JSON.stringify(payload);
  return app.inject({
    method: "POST",
    url: "/api/webhooks/whatsapp",
    payload: raw,
    headers: {
      "content-type": "application/json",
      "x-hub-signature-256": options.badSignature ? "sha256=00" : metaSignature(APP_SECRET, raw),
    },
  });
}

const status = (state: string, order = 1) => ({
  entry: [{ changes: [{ value: { statuses: [{ id: "wamid.1", status: state, biz_opaque_callback_data: `${incident.id}:${order}` }] } }] }],
});

describe("both steps were sent", () => {
  it("starts from the escalating incident of the setup", async () => {
    expect((await current()).status).toBe("escalating");
    expect((await stepOf(1)).status).toBe("sent");
    expect((await stepOf(2)).status).toBe("sent");
  });
});

describe("WhatsApp webhook", () => {
  it("answers Meta's setup check with the challenge, and refuses a wrong token", async () => {
    const ok = await app.inject({ method: "GET", url: `/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=777` });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe("777");
    const bad = await app.inject({ method: "GET", url: "/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=777" });
    expect(bad.statusCode).toBe(403);
  });

  it("delivered then read moves the step forward and writes the timeline", async () => {
    expect((await metaPost(status("delivered"))).statusCode).toBe(200);
    expect((await stepOf(1)).status).toBe("delivered");
    await metaPost(status("read"));
    expect((await stepOf(1)).status).toBe("read");
    expect((await current()).timeline.map((t) => t.kind)).toEqual(expect.arrayContaining(["step_delivered", "step_read"]));
  });

  it("a late delivered receipt after read does not go backwards", async () => {
    await metaPost(status("read"));
    await metaPost(status("delivered"));
    expect((await stepOf(1)).status).toBe("read");
  });

  it("a failed receipt marks the step failed with Meta's reason", async () => {
    const payload = status("failed");
    (payload.entry[0]!.changes[0]!.value.statuses[0] as { errors?: unknown }).errors = [{ title: "Message undeliverable" }];
    await metaPost(payload);
    expect((await stepOf(1)).status).toBe("failed");
    expect((await current()).timeline.at(-1)).toMatchObject({ kind: "step_failed", text: "Message undeliverable" });
  });

  it("ignores a status without our callback data and a sent receipt", async () => {
    await metaPost({ entry: [{ changes: [{ value: { statuses: [{ id: "x", status: "delivered" }] } }] }] });
    await metaPost(status("sent"));
    expect((await stepOf(1)).status).toBe("sent");
  });

  it("refuses a body with a wrong signature", async () => {
    const response = await metaPost(status("read"), { badSignature: true });
    expect(response.statusCode).toBe(403);
    expect((await stepOf(1)).status).toBe("sent");
  });
});
```

- [ ] **Step 3: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/providers/whatsapp.test.ts test/providers/webhooks-whatsapp.test.ts
```

Expected (it must fail first): FAIL: cannot resolve `providers/whatsapp-client.js`.

- [ ] **Step 4: Create `api/src/alerts/escalation/providers/whatsapp-client.ts`**

```ts
import { normalizePhone } from "./phone.js";

export interface WhatsAppConfig {
  /** The permanent access token (or the temporary one from the test setup). */
  accessToken: string;
  /** The id of the sending phone number, from the Meta dashboard (not the number itself). */
  phoneNumberId: string;
  /** Graph API version. */
  apiVersion?: string;
  /** Injectable for tests. */
  fetch?: typeof fetch;
}

export type SendTemplateResult = { ok: true; id: string } | { ok: false; error: string };

export interface WhatsAppClient {
  /** Sends an approved template; `params` fill {{1}}, {{2}}... of its body, in order. */
  sendTemplate(options: {
    to: string;
    template: string;
    language: string;
    params: string[];
    /** Comes back in the status webhook, so a status can be matched to its step. */
    callbackData?: string;
  }): Promise<SendTemplateResult>;
}

export function createWhatsAppClient(config: WhatsAppConfig): WhatsAppClient {
  const doFetch = config.fetch ?? fetch;
  const version = config.apiVersion ?? "v21.0";
  return {
    async sendTemplate(options) {
      const to = normalizePhone(options.to);
      if (!to) return { ok: false, error: "telefone fora do formato internacional (+55...)" };
      const payload: Record<string, unknown> = {
        messaging_product: "whatsapp",
        to: to.slice(1), // the API wants the digits only
        type: "template",
        template: {
          name: options.template,
          language: { code: options.language },
          components: [{ type: "body", parameters: options.params.map((text) => ({ type: "text", text })) }],
        },
      };
      if (options.callbackData) payload.biz_opaque_callback_data = options.callbackData;
      try {
        const response = await doFetch(`https://graph.facebook.com/${version}/${config.phoneNumberId}/messages`, {
          method: "POST",
          headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const json = (await response.json().catch(() => ({}))) as {
          messages?: { id: string }[];
          error?: { message?: string };
        };
        if (!response.ok || !json.messages?.[0]) {
          return { ok: false, error: json.error?.message ?? `HTTP ${response.status}` };
        }
        return { ok: true, id: json.messages[0].id };
      } catch (error) {
        return { ok: false, error: String(error) };
      }
    },
  };
}
```

- [ ] **Step 5: Create `api/src/alerts/escalation/providers/whatsapp-message.ts`**

```ts
import type { ChannelAdapter, SendResult } from "../types.js";
import type { WhatsAppClient } from "./whatsapp-client.js";

export interface WhatsAppMessageOptions {
  client: WhatsAppClient;
  /** Name of the approved template for a fall. Its body takes {{1}} person, {{2}} place, {{3}} time. */
  template: string;
  language?: string;
}

const clock = (date: Date) =>
  new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).format(date);

/** Sends the fall alert as a WhatsApp template message. Replaces the simulated `whatsapp_message` adapter. */
export function createWhatsAppMessageAdapter(options: WhatsAppMessageOptions): ChannelAdapter {
  return {
    channel: "whatsapp_message",
    async send(step, context): Promise<SendResult> {
      const result = await options.client.sendTemplate({
        to: context.caregiver.phone,
        template: options.template,
        language: options.language ?? "pt_BR",
        params: [context.person.display_name, context.locationText, clock(context.at)],
        callbackData: `${context.incident.id}:${step.order}`,
      });
      if (!result.ok) {
        return { status: "failed", detail: `WhatsApp recusou a mensagem para ${context.caregiver.name}: ${result.error}` };
      }
      return { status: "sent", provider_ref: result.id, detail: `WhatsApp enviado para ${context.caregiver.name}` };
    },
  };
}
```

- [ ] **Step 6: Extend the webhook routes**

Five small edits to `api/src/routes/webhooks.ts`: the import, the option, the status type, the destructuring, and the WhatsApp block at the end.

- [ ] **Step 7: Edit `api/src/routes/webhooks.ts`**

Replace this exact text:

```ts
import { verifyTwilio } from "../alerts/escalation/providers/signatures.js";
```

with:

```ts
import { verifyMeta, verifyTwilio } from "../alerts/escalation/providers/signatures.js";
```

- [ ] **Step 8: Edit `api/src/routes/webhooks.ts`**

Replace this exact text:

```ts
  twilio?: { authToken: string; publicBaseUrl: string };
```

with:

```ts
  twilio?: { authToken: string; publicBaseUrl: string };
  whatsapp?: { appSecret: string; verifyToken: string };
```

- [ ] **Step 9: Edit `api/src/routes/webhooks.ts`**

Replace this exact text:

```ts
const twiml = (body: string)
```

with:

```ts
interface WhatsAppStatus {
  id?: string;
  status?: string;
  biz_opaque_callback_data?: string;
  errors?: { title?: string }[];
}

const twiml = (body: string)
```

- [ ] **Step 10: Edit `api/src/routes/webhooks.ts`**

Replace this exact text:

```ts
const { twilio } = options;
```

with:

```ts
const { twilio, whatsapp } = options;
```

- [ ] **Step 11: Edit `api/src/routes/webhooks.ts`**

Replace this exact text:

```ts
      );
    }
  });
}
```

with:

```ts
      );
    }

    if (whatsapp) {
      // Meta checks the address once when the webhook is set up.
      scope.get<{ Querystring: Record<string, string> }>("/api/webhooks/whatsapp", async (request, reply) => {
        const q = request.query;
        if (q["hub.mode"] === "subscribe" && q["hub.verify_token"] === whatsapp.verifyToken) {
          return reply.type("text/plain").send(q["hub.challenge"] ?? "");
        }
        return reply.code(403).send({ error: "invalid verify token" });
      });

      // Delivery and read receipts of the template messages.
      scope.post("/api/webhooks/whatsapp", async (request, reply) => {
        const raw = typeof request.body === "string" ? request.body : "";
        const header = request.headers["x-hub-signature-256"];
        if (!verifyMeta(whatsapp.appSecret, raw, typeof header === "string" ? header : undefined)) {
          return reply.code(403).send({ error: "invalid signature" });
        }
        let payload: unknown;
        try {
          payload = JSON.parse(raw);
        } catch {
          return reply.code(400).send({ error: "invalid JSON" });
        }
        const entries = (payload as { entry?: { changes?: { value?: { statuses?: WhatsAppStatus[] } }[] }[] }).entry ?? [];
        for (const entry of entries) {
          for (const change of entry.changes ?? []) {
            for (const status of change.value?.statuses ?? []) {
              const [incidentId, order] = (status.biz_opaque_callback_data ?? "").split(":");
              if (!incidentId || !order) continue;
              if (status.status === "delivered") await conductor.applyDelivery(incidentId, Number(order), "delivered");
              else if (status.status === "read") await conductor.applyDelivery(incidentId, Number(order), "read");
              else if (status.status === "failed") {
                const detail = status.errors?.[0]?.title ?? "WhatsApp não conseguiu entregar";
                await conductor.applyDelivery(incidentId, Number(order), "failed", detail);
              }
            }
          }
        }
        return reply.code(200).send({ ok: true });
      });
    }
  });
}
```

- [ ] **Step 12: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/providers
```

Expected: **39 tests pass**.

- [ ] **Step 13: Run**

```bash
pnpm -r typecheck
```

Expected: no errors.

- [ ] **Step 14: Commit**

```bash
git add api/src api/test/providers
git commit -m "feat(api): WhatsApp message through the Cloud API, with the receipts webhook"
```

---

### Task 5: Symptom alerts and the weekly summary

**Files:**
- Create: `api/src/notifications/summary.ts`, `api/src/notifications/notifier.ts`, `api/src/routes/notifications.ts`
- Modify: `api/src/app.ts`
- Test: `api/test/providers/notifications.test.ts`

**Interfaces:**
Consumes: `WhatsAppClient` (Task 3); `Repository.listMemberships`, `getCaregiver`, `getPerson`.
Produces:
- `symptomAlertSchema`, `weeklySummarySchema` (zod) and the types `SymptomAlert`, `WeeklySummary`; `weeklySummaryText(summary)`.
- `new Notifier({ repo, whatsapp, templates: { symptom, weekly }, language? })` with `symptomAlert(alert)` and `weeklySummary(summary)`; both return one result per caregiver, or `undefined` for an unknown person. Only caregivers who list `whatsapp_message` receive anything.
- `POST /api/internal/notifications/symptom` and `POST /api/internal/notifications/weekly-summary`, which need `Authorization: Bearer <INTERNAL_TOKEN>`. `buildApp` options `notifier` and `internalToken`.

- [ ] **Step 1: Write the failing test `api/test/providers/notifications.test.ts`**

```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app.js";
import type { WhatsAppClient } from "../../src/alerts/escalation/providers/whatsapp-client.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_CAREGIVERS, DEMO_PERSON_ID, seedDemoData } from "../../src/db/seed.js";
import { Notifier } from "../../src/notifications/notifier.js";
import { weeklySummaryText, type WeeklySummary } from "../../src/notifications/summary.js";

type Sent = { to: string; template: string; language: string; params: string[] };
let sent: Sent[];
let repo: InMemoryRepository;
let fail: Set<string>;

const client: WhatsAppClient = {
  async sendTemplate(options) {
    sent.push({ to: options.to, template: options.template, language: options.language, params: options.params });
    return fail.has(options.to) ? { ok: false, error: "not allowed" } : { ok: true, id: "wamid.1" };
  },
};

const week: WeeklySummary = {
  person_id: DEMO_PERSON_ID,
  period_start: "10/11",
  period_end: "16/11",
  falls: 1,
  false_alarms: 2,
  symptoms: [{ name: "tontura", count: 3 }],
  note: "Dormiu bem",
};

beforeEach(async () => {
  sent = [];
  fail = new Set();
  repo = new InMemoryRepository();
  await seedDemoData(repo);
  await repo.upsertCaregiver({ caregiver_id: DEMO_CAREGIVERS.maria, name: "Maria", phone: "+55 11 90000-0001" });
  await repo.upsertCaregiver({ caregiver_id: DEMO_CAREGIVERS.ana, name: "Ana", phone: "+55 11 90000-0003" });
});

describe("weeklySummaryText", () => {
  it("writes the week on one line", () => {
    expect(weeklySummaryText(week)).toBe("1 queda · 2 alarmes falsos · tontura (3x) · Dormiu bem");
  });
  it("says so when nothing happened", () => {
    expect(weeklySummaryText({ ...week, falls: 0, false_alarms: 0, symptoms: [], note: undefined })).toBe(
      "nenhuma queda · nenhum alarme falso · nenhum sintoma relatado",
    );
  });
});

describe("Notifier", () => {
  const notifier = () => new Notifier({ repo, whatsapp: client, templates: { symptom: "sintoma_detectado", weekly: "resumo_semanal" } });

  it("sends a symptom alert only to caregivers who accept WhatsApp", async () => {
    const results = await notifier().symptomAlert({ person_id: DEMO_PERSON_ID, symptom: "tontura", detail: "ao levantar" });
    // Maria and Ana list whatsapp_message; Pedro lists only calls.
    expect(results!.map((r) => r.caregiver_id).sort()).toEqual([DEMO_CAREGIVERS.ana, DEMO_CAREGIVERS.maria].sort());
    expect(sent.map((s) => s.to).sort()).toEqual(["+55 11 90000-0001", "+55 11 90000-0003"]);
    expect(sent[0]).toMatchObject({ template: "sintoma_detectado", language: "pt_BR", params: ["Seu José", "tontura (ao levantar)"] });
  });

  it("sends the weekly summary with person, period and the week in one line", async () => {
    await notifier().weeklySummary(week);
    expect(sent[0]!.params).toEqual(["Seu José", "10/11 a 16/11", "1 queda · 2 alarmes falsos · tontura (3x) · Dormiu bem"]);
    expect(sent[0]!.template).toBe("resumo_semanal");
  });

  it("reports who failed and still tries the others", async () => {
    fail.add("+55 11 90000-0001");
    const results = await notifier().symptomAlert({ person_id: DEMO_PERSON_ID, symptom: "tontura" });
    expect(results!.find((r) => r.caregiver_id === DEMO_CAREGIVERS.maria)).toEqual({ caregiver_id: DEMO_CAREGIVERS.maria, ok: false, error: "not allowed" });
    expect(results!.find((r) => r.caregiver_id === DEMO_CAREGIVERS.ana)?.ok).toBe(true);
  });

  it("returns undefined for an unknown person", async () => {
    expect(await notifier().symptomAlert({ person_id: "nobody", symptom: "x" })).toBeUndefined();
  });
});

describe("internal notification routes", () => {
  let app: FastifyInstance;
  const token = "internal-secret";
  beforeEach(async () => {
    app = await buildApp({
      repository: repo,
      notifier: new Notifier({ repo, whatsapp: client, templates: { symptom: "s", weekly: "w" } }),
      internalToken: token,
    });
  });
  const post = (url: string, payload: unknown, auth = `Bearer ${token}`) =>
    app.inject({ method: "POST", url, payload: payload as object, headers: { authorization: auth } });

  it("needs the internal token", async () => {
    const response = await post("/api/internal/notifications/symptom", { person_id: DEMO_PERSON_ID, symptom: "x" }, "Bearer wrong");
    expect(response.statusCode).toBe(401);
    expect(sent).toHaveLength(0);
  });
  it("sends a symptom alert", async () => {
    const response = await post("/api/internal/notifications/symptom", { person_id: DEMO_PERSON_ID, symptom: "tontura" });
    expect(response.statusCode).toBe(200);
    expect(response.json().results).toHaveLength(2);
  });
  it("sends the weekly summary", async () => {
    expect((await post("/api/internal/notifications/weekly-summary", week)).statusCode).toBe(200);
    expect(sent).toHaveLength(2);
  });
  it("rejects a bad body and an unknown person", async () => {
    expect((await post("/api/internal/notifications/symptom", { symptom: "x" })).statusCode).toBe(400);
    expect((await post("/api/internal/notifications/symptom", { person_id: "nobody", symptom: "x" })).statusCode).toBe(404);
  });
  it("does not exist without a token configured", async () => {
    const plain = await buildApp({ repository: repo });
    const response = await plain.inject({ method: "POST", url: "/api/internal/notifications/symptom", payload: {} });
    expect(response.statusCode).toBe(404);
  });
});
```

- [ ] **Step 2: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/providers/notifications.test.ts
```

Expected (it must fail first): FAIL: cannot resolve `notifications/summary.js`.

- [ ] **Step 3: Create `api/src/notifications/summary.ts`**

```ts
import { z } from "zod";

/** What the voice side reports when it hears a symptom. */
export const symptomAlertSchema = z.object({
  person_id: z.string().min(1),
  /** Short name, for example "tontura" or "dor no peito". */
  symptom: z.string().min(1).max(80),
  detail: z.string().max(200).optional(),
});
export type SymptomAlert = z.infer<typeof symptomAlertSchema>;

/** The week in numbers, built by whoever has the data (the voice side and the incident history). */
export const weeklySummarySchema = z.object({
  person_id: z.string().min(1),
  /** Both dates as shown to the family, for example "10/11" and "16/11". */
  period_start: z.string().min(1).max(10),
  period_end: z.string().min(1).max(10),
  falls: z.number().int().min(0),
  false_alarms: z.number().int().min(0),
  symptoms: z.array(z.object({ name: z.string().min(1).max(80), count: z.number().int().min(1) })).max(10),
  /** One calm sentence about the week, optional. */
  note: z.string().max(200).optional(),
});
export type WeeklySummary = z.infer<typeof weeklySummarySchema>;

/** WhatsApp template parameters cannot hold line breaks, so the summary is one line separated by " · ". */
export function weeklySummaryText(summary: WeeklySummary): string {
  const parts = [
    summary.falls === 0 ? "nenhuma queda" : `${summary.falls} ${summary.falls === 1 ? "queda" : "quedas"}`,
    summary.false_alarms === 0
      ? "nenhum alarme falso"
      : `${summary.false_alarms} ${summary.false_alarms === 1 ? "alarme falso" : "alarmes falsos"}`,
    summary.symptoms.length === 0
      ? "nenhum sintoma relatado"
      : summary.symptoms.map((s) => `${s.name} (${s.count}x)`).join(", "),
  ];
  if (summary.note) parts.push(summary.note);
  return parts.join(" · ");
}
```

- [ ] **Step 4: Create `api/src/notifications/notifier.ts`**

```ts
import type { WhatsAppClient } from "../alerts/escalation/providers/whatsapp-client.js";
import type { Repository } from "../db/repository.js";
import type { SymptomAlert, WeeklySummary } from "./summary.js";
import { weeklySummaryText } from "./summary.js";

export interface NotifierDeps {
  repo: Repository;
  whatsapp: WhatsAppClient;
  /** Names of the approved templates. */
  templates: { symptom: string; weekly: string };
  language?: string;
}

export interface NotifyResult {
  caregiver_id: string;
  ok: boolean;
  error?: string;
}

/**
 * Messages that are not part of a fall: a symptom the voice side heard, and the weekly summary.
 * They go only to caregivers who listed WhatsApp as a channel (the same consent the fall alert uses).
 */
export class Notifier {
  constructor(private readonly deps: NotifierDeps) {}

  private async send(personId: string, template: string, params: (caregiverName: string) => string[]): Promise<NotifyResult[]> {
    const { repo, whatsapp, language = "pt_BR" } = this.deps;
    const memberships = (await repo.listMemberships(personId)).filter((m) => m.channels.includes("whatsapp_message"));
    const results: NotifyResult[] = [];
    for (const membership of memberships) {
      const caregiver = await repo.getCaregiver(membership.caregiver_id);
      if (!caregiver) continue;
      const sent = await whatsapp.sendTemplate({
        to: caregiver.phone,
        template,
        language,
        params: params(caregiver.name),
      });
      results.push(sent.ok ? { caregiver_id: caregiver.caregiver_id, ok: true } : { caregiver_id: caregiver.caregiver_id, ok: false, error: sent.error });
    }
    return results;
  }

  /** Template body: {{1}} person, {{2}} symptom and detail. */
  async symptomAlert(alert: SymptomAlert): Promise<NotifyResult[] | undefined> {
    const person = await this.deps.repo.getPerson(alert.person_id);
    if (!person) return undefined;
    const what = alert.detail ? `${alert.symptom} (${alert.detail})` : alert.symptom;
    return this.send(alert.person_id, this.deps.templates.symptom, () => [person.display_name, what]);
  }

  /** Template body: {{1}} person, {{2}} period, {{3}} the week in one line. */
  async weeklySummary(summary: WeeklySummary): Promise<NotifyResult[] | undefined> {
    const person = await this.deps.repo.getPerson(summary.person_id);
    if (!person) return undefined;
    const period = `${summary.period_start} a ${summary.period_end}`;
    return this.send(summary.person_id, this.deps.templates.weekly, () => [person.display_name, period, weeklySummaryText(summary)]);
  }
}
```

- [ ] **Step 5: Create `api/src/routes/notifications.ts`**

```ts
import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Notifier } from "../notifications/notifier.js";
import { symptomAlertSchema, weeklySummarySchema } from "../notifications/summary.js";

/**
 * Called by the voice side (and by a weekly job): "this symptom was heard", "send the week".
 * Needs `Authorization: Bearer <INTERNAL_TOKEN>`: these routes cause messages to real phones.
 */
export function registerNotificationRoutes(app: FastifyInstance, notifier: Notifier, internalToken: string): void {
  const authorized = (request: FastifyRequest): boolean => {
    const given = Buffer.from(request.headers.authorization ?? "");
    const expected = Buffer.from(`Bearer ${internalToken}`);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };

  app.post("/api/internal/notifications/symptom", async (request, reply) => {
    if (!authorized(request)) return reply.code(401).send({ error: "unauthorized" });
    const parsed = symptomAlertSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid body" });
    const results = await notifier.symptomAlert(parsed.data);
    if (!results) return reply.code(404).send({ error: "unknown person" });
    return { results };
  });

  app.post("/api/internal/notifications/weekly-summary", async (request, reply) => {
    if (!authorized(request)) return reply.code(401).send({ error: "unauthorized" });
    const parsed = weeklySummarySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid body" });
    const results = await notifier.weeklySummary(parsed.data);
    if (!results) return reply.code(404).send({ error: "unknown person" });
    return { results };
  });
}
```

- [ ] **Step 6: Edit `api/src/app.ts`**

Replace this exact text:

```ts
import { registerWebhookRoutes, type WebhookOptions } from "./routes/webhooks.js";
```

with:

```ts
import { registerWebhookRoutes, type WebhookOptions } from "./routes/webhooks.js";
import { registerNotificationRoutes } from "./routes/notifications.js";
import type { Notifier } from "./notifications/notifier.js";
```

- [ ] **Step 7: Edit `api/src/app.ts`**

Replace this exact text:

```ts
  webhooks?: WebhookOptions;
}
```

with:

```ts
  webhooks?: WebhookOptions;
  /** Sends symptom alerts and weekly summaries. Needs `internalToken` as well. */
  notifier?: Notifier;
  /** Secret for the internal notification routes. */
  internalToken?: string;
}
```

- [ ] **Step 8: Edit `api/src/app.ts`**

Replace this exact text:

```ts
  if (options.webhooks) registerWebhookRoutes(app, conductor, incidents, options.webhooks);
```

with:

```ts
  if (options.webhooks) registerWebhookRoutes(app, conductor, incidents, options.webhooks);
  if (options.notifier && options.internalToken) registerNotificationRoutes(app, options.notifier, options.internalToken);
```

- [ ] **Step 9: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/providers/notifications.test.ts
```

Expected: **11 tests pass**.

- [ ] **Step 10: Run**

```bash
pnpm -r typecheck
```

Expected: no errors.

- [ ] **Step 11: Commit**

```bash
git add api/src api/test/providers
git commit -m "feat(api): symptom alerts and weekly summary by WhatsApp"
```

---

### Task 6: Configuration and wiring: real channels only when the settings are complete

**Files:**
- Create: `api/src/alerts/escalation/providers/registry.ts`
- Modify: `api/src/config.ts`, `api/src/db/seed.ts`, `api/src/scripts/seed.ts`, `api/src/server.ts`
- Test: `api/test/providers/wiring.test.ts`

**Interfaces:**
Consumes: everything above; `createSimulatedAdapters` (P4); `Config` (`api/src/config.ts`).
Produces:
- `buildProviders(config)` returning `{ adapters, whatsapp?, webhooks, real }`: simulated for every channel, and a real adapter wherever its settings are complete (Twilio needs `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` and `PUBLIC_BASE_URL`; WhatsApp needs `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID`, plus `WHATSAPP_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN` for the webhook).
- `seedDemoData(repo, phones?)` takes real numbers for the demo caregivers; the server reads `DEMO_PHONE_MARIA`, `DEMO_PHONE_PEDRO`, `DEMO_PHONE_ANA`.
- Environment variables: see the table in Task 6.

- [ ] **Step 1: Write the failing test `api/test/providers/wiring.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { buildProviders } from "../../src/alerts/escalation/providers/registry.js";
import { loadConfig } from "../../src/config.js";
import { InMemoryRepository } from "../../src/db/memory.js";
import { DEMO_CAREGIVERS, seedDemoData } from "../../src/db/seed.js";

describe("buildProviders", () => {
  it("keeps every channel simulated with no settings", () => {
    const providers = buildProviders(loadConfig({}));
    expect(providers.real).toEqual([]);
    expect(providers.webhooks).toEqual({});
    expect(providers.whatsapp).toBeUndefined();
  });

  it("turns on the real call only when all four Twilio settings are present", () => {
    const partial = buildProviders(loadConfig({ TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TWILIO_FROM: "+15005550006" }));
    expect(partial.real).toEqual([]);
    const full = buildProviders(
      loadConfig({ TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TWILIO_FROM: "+15005550006", PUBLIC_BASE_URL: "https://x.example" }),
    );
    expect(full.real).toEqual(["phone_call (Twilio)"]);
    expect(full.webhooks.twilio).toEqual({ authToken: "t", publicBaseUrl: "https://x.example" });
  });

  it("turns on WhatsApp with a token and a phone number id, and the webhook only with the app secret", () => {
    const sending = buildProviders(loadConfig({ WHATSAPP_ACCESS_TOKEN: "T", WHATSAPP_PHONE_NUMBER_ID: "1055" }));
    expect(sending.real).toEqual(["whatsapp_message (WhatsApp Cloud API)"]);
    expect(sending.webhooks.whatsapp).toBeUndefined();
    expect(sending.whatsapp).toBeDefined();
    const full = buildProviders(
      loadConfig({ WHATSAPP_ACCESS_TOKEN: "T", WHATSAPP_PHONE_NUMBER_ID: "1055", WHATSAPP_APP_SECRET: "s", WHATSAPP_VERIFY_TOKEN: "verify-123" }),
    );
    expect(full.webhooks.whatsapp).toEqual({ appSecret: "s", verifyToken: "verify-123" });
  });

  it("treats empty settings as not set", () => {
    expect(buildProviders(loadConfig({ TWILIO_ACCOUNT_SID: "", WHATSAPP_ACCESS_TOKEN: "" })).real).toEqual([]);
  });
});

describe("seed phones", () => {
  it("uses the given real numbers and keeps the fake one for the rest", async () => {
    const repo = new InMemoryRepository();
    await seedDemoData(repo, { maria: "+55 11 90000-0001", ana: "+55 11 90000-0003" });
    expect((await repo.getCaregiver(DEMO_CAREGIVERS.maria))!.phone).toBe("+55 11 90000-0001");
    expect((await repo.getCaregiver(DEMO_CAREGIVERS.pedro))!.phone).toBe("+55 00 00000-0002");
  });
});
```

- [ ] **Step 2: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/providers/wiring.test.ts
```

Expected (it must fail first): FAIL: cannot resolve `providers/registry.js`.

- [ ] **Step 3: Edit `api/src/config.ts`**

Replace this exact text:

```ts
  /** Folder where the 30 s clips are saved
```

with:

```ts
  /** Public address of this server (https://..., no trailing slash). Twilio and Meta call it back. */
  PUBLIC_BASE_URL: emptyAsUnset(z.string().url().optional()),
  /** Twilio account for the real phone call. All three, or the call stays simulated. */
  TWILIO_ACCOUNT_SID: emptyAsUnset(z.string().min(1).optional()),
  TWILIO_AUTH_TOKEN: emptyAsUnset(z.string().min(1).optional()),
  /** The Twilio number the call comes from, in international format. */
  TWILIO_FROM: emptyAsUnset(z.string().min(1).optional()),
  /** WhatsApp Cloud API. Token and phone number id, or the message stays simulated. */
  WHATSAPP_ACCESS_TOKEN: emptyAsUnset(z.string().min(1).optional()),
  WHATSAPP_PHONE_NUMBER_ID: emptyAsUnset(z.string().min(1).optional()),
  /** Needed for the webhook that reports delivered and read. */
  WHATSAPP_APP_SECRET: emptyAsUnset(z.string().min(1).optional()),
  WHATSAPP_VERIFY_TOKEN: emptyAsUnset(z.string().min(8).optional()),
  WHATSAPP_API_VERSION: z.string().default("v21.0"),
  WHATSAPP_TEMPLATE_FALL: z.string().default("queda_detectada"),
  WHATSAPP_TEMPLATE_SYMPTOM: z.string().default("sintoma_detectado"),
  WHATSAPP_TEMPLATE_WEEKLY: z.string().default("resumo_semanal"),
  /** Secret for the internal notification routes (at least 8 characters). Unset = the routes do not exist. */
  INTERNAL_TOKEN: emptyAsUnset(z.string().min(8).optional()),
  /** Real phone numbers for the demo caregivers, international format. Unset = the fake seed numbers. */
  DEMO_PHONE_MARIA: emptyAsUnset(z.string().optional()),
  DEMO_PHONE_PEDRO: emptyAsUnset(z.string().optional()),
  DEMO_PHONE_ANA: emptyAsUnset(z.string().optional()),
  /** Folder where the 30 s clips are saved
```

- [ ] **Step 4: Create `api/src/alerts/escalation/providers/registry.ts`**

```ts
import type { Config } from "../../../config.js";
import { createSimulatedAdapters } from "../adapters/simulated.js";
import type { AdapterRegistry } from "../types.js";
import { createTwilioCallAdapter } from "./twilio-call.js";
import { createWhatsAppClient, type WhatsAppClient } from "./whatsapp-client.js";
import { createWhatsAppMessageAdapter } from "./whatsapp-message.js";
import type { WebhookOptions } from "../../../routes/webhooks.js";

export interface Providers {
  adapters: AdapterRegistry;
  whatsapp?: WhatsAppClient;
  webhooks: WebhookOptions;
  /** What is real, for the startup log. */
  real: string[];
}

/** Simulated for every channel, and a real adapter wherever the configuration is complete. */
export function buildProviders(config: Config): Providers {
  const adapters = createSimulatedAdapters();
  const webhooks: WebhookOptions = {};
  const real: string[] = [];
  let whatsapp: WhatsAppClient | undefined;

  if (config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN && config.TWILIO_FROM && config.PUBLIC_BASE_URL) {
    adapters.phone_call = createTwilioCallAdapter({
      accountSid: config.TWILIO_ACCOUNT_SID,
      authToken: config.TWILIO_AUTH_TOKEN,
      from: config.TWILIO_FROM,
      publicBaseUrl: config.PUBLIC_BASE_URL,
    });
    webhooks.twilio = { authToken: config.TWILIO_AUTH_TOKEN, publicBaseUrl: config.PUBLIC_BASE_URL };
    real.push("phone_call (Twilio)");
  }

  if (config.WHATSAPP_ACCESS_TOKEN && config.WHATSAPP_PHONE_NUMBER_ID) {
    whatsapp = createWhatsAppClient({
      accessToken: config.WHATSAPP_ACCESS_TOKEN,
      phoneNumberId: config.WHATSAPP_PHONE_NUMBER_ID,
      apiVersion: config.WHATSAPP_API_VERSION,
    });
    adapters.whatsapp_message = createWhatsAppMessageAdapter({ client: whatsapp, template: config.WHATSAPP_TEMPLATE_FALL });
    if (config.WHATSAPP_APP_SECRET && config.WHATSAPP_VERIFY_TOKEN) {
      webhooks.whatsapp = { appSecret: config.WHATSAPP_APP_SECRET, verifyToken: config.WHATSAPP_VERIFY_TOKEN };
    }
    real.push("whatsapp_message (WhatsApp Cloud API)");
  }

  return { adapters, whatsapp, webhooks, real };
}
```

- [ ] **Step 5: Edit `api/src/db/seed.ts`**

Replace this exact text:

```ts
export async function seedDemoData(repo: Repository): Promise<void> {
```

with:

```ts
export async function seedDemoData(
  repo: Repository,
  phones: Partial<Record<keyof typeof DEMO_CAREGIVERS, string>> = {},
): Promise<void> {
```

- [ ] **Step 6: Edit `api/src/db/seed.ts`**

Replace this exact text:

```ts
phone: "+55 00 00000-0001" }
```

with:

```ts
phone: phones.maria ?? "+55 00 00000-0001" }
```

- [ ] **Step 7: Edit `api/src/db/seed.ts`**

Replace this exact text:

```ts
phone: "+55 00 00000-0002" }
```

with:

```ts
phone: phones.pedro ?? "+55 00 00000-0002" }
```

- [ ] **Step 8: Edit `api/src/db/seed.ts`**

Replace this exact text:

```ts
phone: "+55 00 00000-0003" }
```

with:

```ts
phone: phones.ana ?? "+55 00 00000-0003" }
```

- [ ] **Step 9: Edit `api/src/db/seed.ts`**

Replace this exact text:

```ts
 * Safe to run many times: everything is an upsert. Phone numbers are fake on purpose.
```

with:

```ts
 * Safe to run many times: everything is an upsert. Phone numbers are fake unless `phones` gives real ones
 * (the server reads them from DEMO_PHONE_MARIA, DEMO_PHONE_PEDRO and DEMO_PHONE_ANA).
```

- [ ] **Step 10: Edit `api/src/scripts/seed.ts`**

Replace this exact text:

```ts
await seedDemoData(repo);
```

with:

```ts
await seedDemoData(repo, {
  maria: config.DEMO_PHONE_MARIA,
  pedro: config.DEMO_PHONE_PEDRO,
  ana: config.DEMO_PHONE_ANA,
});
```

- [ ] **Step 11: Edit `api/src/server.ts`**

Replace this exact text:

```ts
import { seedDemoData } from "./db/seed.js";
```

with:

```ts
import { seedDemoData } from "./db/seed.js";
import { buildProviders } from "./alerts/escalation/providers/registry.js";
import { Notifier } from "./notifications/notifier.js";
```

- [ ] **Step 12: Edit `api/src/server.ts`**

Replace this exact text:

```ts
await seedDemoData(repo);
```

with:

```ts
await seedDemoData(repo, {
  maria: config.DEMO_PHONE_MARIA,
  pedro: config.DEMO_PHONE_PEDRO,
  ana: config.DEMO_PHONE_ANA,
});
const providers = buildProviders(config);
const notifier = providers.whatsapp
  ? new Notifier({
      repo,
      whatsapp: providers.whatsapp,
      templates: { symptom: config.WHATSAPP_TEMPLATE_SYMPTOM, weekly: config.WHATSAPP_TEMPLATE_WEEKLY },
    })
  : undefined;
```

- [ ] **Step 13: Edit `api/src/server.ts`**

Replace this exact text:

```ts
  repository: repo,
});
```

with:

```ts
  repository: repo,
  adapters: providers.adapters,
  webhooks: providers.webhooks,
  notifier,
  internalToken: config.INTERNAL_TOKEN,
});
```

- [ ] **Step 14: Edit `api/src/server.ts`**

Replace this exact text:

```ts
app.log.info(`storage: ${kind}`);
```

with:

```ts
app.log.info(`storage: ${kind}`);
app.log.info(`real channels: ${providers.real.length ? providers.real.join(", ") : "none (all simulated)"}`);
if (providers.real.length && !config.DEMO_PHONE_MARIA && !config.DEMO_PHONE_PEDRO) {
  app.log.warn("real channels are on but the demo caregivers still have fake phone numbers (DEMO_PHONE_*)");
}
```

- [ ] **Step 15: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/providers/wiring.test.ts
```

Expected: **5 tests pass**.

- [ ] **Step 16: Run**

```bash
pnpm -r typecheck
MONGO_MEMORY=1 pnpm --filter @nolie/api test
```

Expected: no type errors and the whole suite passes (**239 tests**).

- [ ] **Step 17: Commit**

```bash
git add api/src api/test/providers
git commit -m "feat(api): turn on the real channels from configuration, real demo phone numbers"
```

---

### Task 7: Document the real channels

**Files:**
- Modify: `api/README.md`

**Interfaces:**
Consumes: everything above. Produces: the environment variables and a short guide in the API README.

- [ ] **Step 1: Edit `api/README.md`**

Replace this exact text:

```markdown
Not built: real authentication, speech-to-text, real message and call channels, the voice pipeline.
```

with:

```markdown
Not built: real authentication, speech-to-text, the voice pipeline. The real phone call (Twilio) and WhatsApp message exist but stay off until configured (see Real channels).
```

- [ ] **Step 2: Edit `api/README.md`**

Replace this exact text:

```markdown
| `ESCALATION_TIME_SCALE` | `1` | Multiplies every escalation wait; `0.05` makes 120 s last 6 s |
```

with:

```markdown
| `ESCALATION_TIME_SCALE` | `1` | Multiplies every escalation wait; `0.05` makes 120 s last 6 s |
| `PUBLIC_BASE_URL` | unset | Public https address of this server, no trailing slash (Twilio and Meta call it back) |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | unset | Real phone call. All three plus `PUBLIC_BASE_URL`, or the call stays simulated |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | unset | Real WhatsApp message. Both, or the message stays simulated |
| `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | unset | Needed for the delivered and read receipts webhook (the token has at least 8 characters) |
| `WHATSAPP_API_VERSION` | `v21.0` | Graph API version |
| `WHATSAPP_TEMPLATE_FALL`, `WHATSAPP_TEMPLATE_SYMPTOM`, `WHATSAPP_TEMPLATE_WEEKLY` | `queda_detectada`, `sintoma_detectado`, `resumo_semanal` | Names of the approved templates |
| `INTERNAL_TOKEN` | unset | Secret (at least 8 characters) for the internal notification routes. Unset = those routes do not exist |
| `DEMO_PHONE_MARIA`, `DEMO_PHONE_PEDRO`, `DEMO_PHONE_ANA` | fake numbers | Real numbers (international format, `+55...`) for the demo caregivers |
```

- [ ] **Step 3: Edit `api/README.md`**

Replace this exact text:

```markdown
## Escalation demo
```

with:

```markdown
## Real channels

By default every channel is simulated. A real channel turns on only when its settings are complete (see the table above); the server logs which ones are real at startup.

- **Phone call** (Twilio): the call plays a message in Portuguese and asks the caregiver to press 1. Pressing 1 marks the step answered and acknowledges the incident, which stops the rest of the chain. A call that ends unanswered marks the step failed.
- **WhatsApp message** (Cloud API): a template message with the person, the place and the time. Delivered and read receipts come back to `POST /api/webhooks/whatsapp` and appear in the timeline.
- **Symptom alert and weekly summary**: `POST /api/internal/notifications/symptom` and `POST /api/internal/notifications/weekly-summary`, with `Authorization: Bearer <INTERNAL_TOKEN>`. They go to caregivers who list WhatsApp as a channel.
- Twilio and Meta call back to `PUBLIC_BASE_URL`, so the server needs a public https address (for a demo, a tunnel such as ngrok). Every webhook checks the provider's signature.
- Put the settings in `api/.env.real` (git-ignored by `.env.*`) and load them with `set -a; source api/.env.real; set +a`. Never commit tokens.

Step by step: [`../docs/superpowers/plans/2026-11-21-p7-real-channels.md`](../docs/superpowers/plans/2026-11-21-p7-real-channels.md), Task 8.

## Escalation demo
```

- [ ] **Step 4: Run**

```bash
git diff --stat api/README.md
```

Expected: only `api/README.md` changed.

- [ ] **Step 5: Commit**

```bash
git add api/README.md
git commit -m "docs(api): real channels, environment variables"
```

---

### Task 8: Create the accounts and try it by hand (needs real accounts; not run)

**Files:**
- Create (git-ignored): `api/.env.real`

**Interfaces:**
Consumes: Tasks 1 to 7 merged. Produces: a server that really calls and writes to the demo caregivers' phones.

- [ ] **Step 1: Twilio: account, number, and the phone to call**

1. Create a free account at twilio.com. From the console copy the **Account SID** and the **Auth Token**.
2. Get a trial phone number that can make voice calls (Console, *Phone Numbers*). This is `TWILIO_FROM`, in international format (`+1...`).
3. A trial account can only call **verified** numbers: Console, *Phone Numbers*, *Verified Caller IDs*, add the number of whoever plays Pedro and confirm the SMS code.
4. Twilio's own pages say a trial call comes from your Twilio number, trials last 30 days and the voice limit is 75 minutes in total. Check the current limits when you sign up: this plan did not call anything.

- [ ] **Step 2: A public address for the webhooks**

Twilio and Meta call back to this server, so it needs an https address on the internet. With ngrok:

```bash
ngrok http 4010
```

Copy the `https://...` address it prints. That is `PUBLIC_BASE_URL` (no trailing slash). **It must be exactly the address Twilio calls**, because it is part of the signature check. A free ngrok address changes every time ngrok restarts: restart the server with the new value. If a webhook never arrives, open ngrok's inspector at `http://127.0.0.1:4040` to see the request.

- [ ] **Step 3: Meta: the WhatsApp test number and the three templates**

1. At developers.facebook.com create an app of type *Business* and add the *WhatsApp* product. The *API Setup* page shows a **test number**, its **Phone number ID** (`WHATSAPP_PHONE_NUMBER_ID`) and a **temporary access token** (`WHATSAPP_ACCESS_TOKEN`, valid for 24 hours).
2. In the same page add up to **5 recipient numbers** (the people who play Maria and Ana) and confirm each with its code. The test number cannot message anyone else.
3. In WhatsApp Manager, *Message templates*, create three templates in Portuguese (`pt_BR`), category *Utility*. The names must match the settings below, and the numbers `{{1}}`, `{{2}}`, `{{3}}` are the parameters the code fills in:

| Name | Body | Sample values to give Meta |
|---|---|---|
| `queda_detectada` | `Atenção: {{1}} pode ter caído ({{2}}) às {{3}}. Verifique se está tudo bem.` | Seu José, na sala, 14:32 |
| `sintoma_detectado` | `O Nolie ouviu {{1}} relatar um sintoma: {{2}}. Vale conferir como está.` | Seu José, tontura ao levantar |
| `resumo_semanal` | `Resumo da semana de {{1}} ({{2}}): {{3}}.` | Seu José, 10/11 a 16/11, nenhuma queda · tontura (3x) |

4. Approval can take from minutes to a day. Until a template is approved only Meta's own `hello_world` works, and the adapter fails with Meta's message (the escalation simply goes on to the next step).
5. **App secret** (`WHATSAPP_APP_SECRET`): *App settings*, *Basic*. Invent a **verify token** of at least 8 characters (`WHATSAPP_VERIFY_TOKEN`).
6. *WhatsApp*, *Configuration*, *Webhook*: callback URL `<PUBLIC_BASE_URL>/api/webhooks/whatsapp`, the verify token above, and subscribe to the **`messages`** field (delivery and read receipts arrive on it). Meta calls the URL once to check it, so the server must already be running with `WHATSAPP_VERIFY_TOKEN` set.
7. The temporary token stops working after 24 hours. A permanent one needs a system user in Business Settings and may ask for business verification: for the hackathon, make a new temporary token the day before.

- [ ] **Step 4: Write the settings file**

Create `api/.env.real` (it is git-ignored by `.env.*`; never commit it or paste it in chat). Fill the values you collected; leave out a whole group to keep that channel simulated:

```bash
PUBLIC_BASE_URL=https://xxxx.ngrok-free.app
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
TWILIO_FROM=+1
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_APP_SECRET=
WHATSAPP_VERIFY_TOKEN=
INTERNAL_TOKEN=
DEMO_PHONE_MARIA=+55
DEMO_PHONE_PEDRO=+55
DEMO_PHONE_ANA=+55
```

Use the real numbers of the people playing the caregivers, in international format. Maria and Ana get WhatsApp; Pedro gets the call (see the seeded policy in `api/src/db/seed.ts`).

- [ ] **Step 5: Start the server with the real channels**

```bash
set -a; source api/.env.real; set +a
PORT=4010 ESCALATION_TIME_SCALE=0.05 pnpm --filter @nolie/api dev
```

Expected in the log: `real channels: phone_call (Twilio), whatsapp_message (WhatsApp Cloud API)` and **no** warning about fake phone numbers. If the warning shows, the `DEMO_PHONE_*` values were not read. `ESCALATION_TIME_SCALE=0.05` shortens the waits for the test (the call comes about 6 s after the message). Use `1` for the real timing.

- [ ] **Step 6: Try a fall**

```bash
pnpm --filter @nolie/api fake confirmed --clip-seconds 2
```

| What you should see | Where |
|---|---|
| Maria's phone gets the WhatsApp template within seconds | Maria's phone |
| The timeline shows `step_sent`, then `step_delivered` (and `step_read` when she opens it) | `curl http://127.0.0.1:4010/api/persons/person_seu_jose/incidents` |
| About 6 s later Pedro's phone rings and a voice says that Seu José may have fallen and to press 1 | Pedro's phone |
| Pressing 1: the voice says thanks, the timeline shows `step_answered`, the status becomes `acknowledged`, and nothing more is sent | timeline |
| Not answering: the timeline shows `step_failed` (`Ligação não completada (no-answer)`) and then the SAMU 192 guidance | timeline |

- [ ] **Step 7: Try the symptom alert and the weekly summary**

```bash
curl -s -X POST http://127.0.0.1:4010/api/internal/notifications/symptom -H "authorization: Bearer $INTERNAL_TOKEN" -H 'content-type: application/json' -d '{"person_id":"person_seu_jose","symptom":"tontura","detail":"ao levantar"}'
```

```bash
curl -s -X POST http://127.0.0.1:4010/api/internal/notifications/weekly-summary -H "authorization: Bearer $INTERNAL_TOKEN" -H 'content-type: application/json' -d '{"person_id":"person_seu_jose","period_start":"10/11","period_end":"16/11","falls":0,"false_alarms":1,"symptoms":[{"name":"tontura","count":3}]}'
```

Each answers `{"results":[...]}` with one entry per caregiver that lists WhatsApp, `ok: true` when Meta accepted it, and the phone receives the template.

- [ ] **Step 8: What may differ from this plan (none of this was run against Twilio or Meta)**

- **Twilio trial greeting.** A trial call may play a notice before our message, and the 10 s `Gather` window may start while it plays. If pressing 1 does nothing, check the call in Twilio's console logs first.
- **Voice.** `<Say language="pt-BR">` uses Twilio's default voice; how natural it sounds was not checked. Twilio offers other voices, which is a one-word change in `buildCallTwiml`.
- **Receipts.** The code sends `biz_opaque_callback_data` and expects Meta to return it in each status, which is how a receipt finds its step. If receipts do not arrive, nothing breaks: the timeline just lacks `step_delivered` and `step_read`.
- **Templates.** A template that is not approved yet, or whose number of parameters differs from the body, is refused by Meta. The refusal text is shown in the timeline.
- **API version.** `WHATSAPP_API_VERSION` defaults to `v21.0`. Change it if Meta has retired that version.
