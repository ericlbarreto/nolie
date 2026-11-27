# Plan B: WhatsApp channel (the caregiver talks to the same agent)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A caregiver writes to the Nolie WhatsApp number (text or a voice note) and gets the answer of the same agent core as the web chat, in the same conversation history. Delivery receipts keep working.

**Architecture:** The existing signed webhook (`POST /api/webhooks/whatsapp`) also parses `messages` and hands them, after answering 200 at once, to a channel router. The router de-duplicates by message id, finds the caregiver by phone (Brazilian ninth-digit tolerant), continues the caregiver's conversation of the last 24 hours (or opens one), calls `agent.reply` (Plan A), renders the reply for WhatsApp, and sends it through a `WhatsAppGateway`. A voice note is downloaded, transcribed with the voice module's speech-to-text interface, and handled as text; the audio is never stored.

**Tech Stack:** TypeScript (ESM, `.js` suffixes), Fastify 5, Zod 4, MongoDB (`agent_` collections through the driver the voice `Store` already uses), Vitest (`MONGO_MEMORY=1` for store and HTTP integration tests), no new dependency.

**Spec:** `docs/superpowers/specs/2026-11-27-family-agent-whatsapp-proactive-design.md` (sections 5 and 8).

## Global Constraints

- Plan A is merged on this branch: `api/src/agent/{agent,claude,data,loop,tools,guardrails,blocks,time,index}.ts` exist and `ConversationMessage` has `blocks`.
- Repository text in English; every message a person reads in pt-BR. **Report, never diagnose** applies to every WhatsApp text.
- **No test touches Meta, Anthropic or any network**: fake `fetch`, fake gateway, scripted `Complete`.
- Secrets only from the environment; logs carry **masked phones and no message bodies**. Phones in logs: `+55…25` style (`maskPhone`).
- The gateway keeps the safety of the existing voice notifier: only numbers in an allow-list receive anything, at most `maxSends` messages per process, text cut to 1500 characters, a `[TESTE]`-style optional prefix.
- The Meta test number delivers only to allow-listed recipients. `AGENT_WHATSAPP_ALLOW_TO` (comma separated E.164) is **mandatory** for the real gateway; without it the gateway is not built and nothing is sent.
- The webhook must answer 200 within a second: processing happens after the answer and never throws into the request.
- Meta retries deliveries: every inbound message id is processed **once**.
- Free text is only sent as the answer to an inbound message (inside Meta's 24 h window). Outside the window the agent module sends nothing in this plan (templates arrive with Plan C).
- Files this plan may edit outside `api/src/agent`: `api/src/routes/webhooks.ts`, `api/src/app.ts`, `api/src/voice/index.ts`, `api/src/config.ts` (one block), `api/src/server.ts`, and the docs named in Task 7.
- Unit tests of `api/test/agent/*` run without Mongo; store and HTTP tests run with `MONGO_MEMORY=1`.

## File Structure

| File | Responsibility |
|---|---|
| `api/src/agent/channels/whatsapp/phone.ts` | Phone keys and masking |
| `api/src/agent/channels/whatsapp/inbound.ts` | Parse Meta `messages` into `InboundMessage[]` |
| `api/src/agent/channels/whatsapp/gateway.ts` | `WhatsAppGateway` port and its Meta Cloud API implementation |
| `api/src/agent/store.ts` | `AgentStore`: `agent_` collections (inbound ids, unknown-sender throttle) |
| `api/src/agent/channels/whatsapp/render.ts` | Reply blocks to WhatsApp text |
| `api/src/agent/channels/whatsapp/router.ts` | `createChannelRouter`: identity, conversation, agent, reply |
| `api/src/agent/channels/whatsapp/stt.ts` | Speech-to-text choice from the voice config |
| `api/src/agent/channels/whatsapp/conversation-port.ts` | `storeConversations(store)`: the `ConversationPort` over the voice `Store` |
| `api/test/agent/channels/*.test.ts`, `api/test/voice/agent-whatsapp.test.ts` | Tests |
| `api/tools/agent-whatsapp-check.ts` | Manual acceptance against the real Meta number |

---

### Task 1: Phone keys and masking

**Files:** Create `api/src/agent/channels/whatsapp/phone.ts`; Test `api/test/agent/channels/phone.test.ts`.

**Interfaces:** Produces `phoneKey(raw: string): string`, `samePhone(a: string, b: string): boolean`, `maskPhone(p: string): string`, `toE164(waId: string): string`.

- [ ] **Step 1: Write the failing test**
```ts
import { describe, expect, it } from "vitest";
import { maskPhone, phoneKey, samePhone, toE164 } from "../../../src/agent/channels/whatsapp/phone.js";

describe("phoneKey", () => {
  it("is the digits of a Brazilian number without the ninth digit", () => {
    expect(phoneKey("+55 89 98816-1225")).toBe("558988161225");
    expect(phoneKey("558988161225")).toBe("558988161225"); // WhatsApp may send the number without the 9
    expect(phoneKey("5589988161225")).toBe("558988161225");
  });
  it("keeps other numbers as plain digits", () => {
    expect(phoneKey("+1 (737) 221-2163")).toBe("17372212163");
  });
});

describe("samePhone", () => {
  it("matches the same person with or without the ninth digit and any formatting", () => {
    expect(samePhone("+5589988161225", "558988161225")).toBe(true);
    expect(samePhone("+55 89 98816-1225", "5589988161225")).toBe(true);
    expect(samePhone("+5589988161225", "+5589988161226")).toBe(false);
    expect(samePhone("+5511988161225", "+5589988161225")).toBe(false);
  });
});

describe("maskPhone and toE164", () => {
  it("masks all but the edges", () => {
    expect(maskPhone("+5589988161225")).toBe("+55…25");
    expect(maskPhone("123")).toBe("…");
  });
  it("adds the plus of a WhatsApp id", () => {
    expect(toE164("5589988161225")).toBe("+5589988161225");
  });
});
```
- [ ] **Step 2: Run, see it fail.** `pnpm --filter @nolie/api exec vitest run test/agent/channels/phone.test.ts` → FAIL.
- [ ] **Step 3: Write `phone.ts`**
```ts
const digits = (raw: string): string => raw.replace(/\D/g, "");

/**
 * The key two spellings of the same person share. A Brazilian mobile is 55 + area code + 9 + eight digits, but
 * WhatsApp often delivers it without the extra 9, so the key drops it.
 */
export function phoneKey(raw: string): string {
  const d = digits(raw);
  if (d.startsWith("55") && d.length === 13 && d[4] === "9") return `${d.slice(0, 4)}${d.slice(5)}`;
  return d;
}

export const samePhone = (a: string, b: string): boolean => phoneKey(a) === phoneKey(b);

/** `+55…25`: enough to recognise the number in a log, not enough to use it. */
export const maskPhone = (p: string): string => (p.length > 6 ? `${p.slice(0, 3)}…${p.slice(-2)}` : "…");

/** WhatsApp ids come as digits only. */
export const toE164 = (waId: string): string => `+${digits(waId)}`;
```
- [ ] **Step 4: Run, see it pass; typecheck.** `pnpm --filter @nolie/api exec vitest run test/agent/channels/phone.test.ts && pnpm --filter @nolie/api typecheck`
- [ ] **Step 5: Commit** `git add api/src/agent/channels api/test/agent/channels && git commit -m "feat(agent): phone keys and masking for the WhatsApp channel"`

---

### Task 2: Parse inbound WhatsApp messages

**Files:** Create `api/src/agent/channels/whatsapp/inbound.ts`; Test `api/test/agent/channels/inbound.test.ts`.

**Interfaces:** Produces `InboundMessage` and `parseInbound(payload: unknown): InboundMessage[]`.

`InboundMessage = { id: string; from: string; at: string; kind: "text" | "audio" | "button" | "unsupported"; text?: string; mediaId?: string; mime?: string; replyId?: string }` (`from` is the WhatsApp id, digits only; `at` is an ISO time).

- [ ] **Step 1: Write the failing test**
```ts
import { describe, expect, it } from "vitest";
import { parseInbound } from "../../../src/agent/channels/whatsapp/inbound.js";

const wrap = (messages: unknown[]) => ({ object: "whatsapp_business_account", entry: [{ id: "w1", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "1313" }, messages } }] }] });

describe("parseInbound", () => {
  it("reads a text message", () => {
    expect(parseInbound(wrap([{ from: "5589988161225", id: "wamid.A", timestamp: "1795400000", type: "text", text: { body: "Como foi a semana?" } }]))).toEqual([
      { id: "wamid.A", from: "5589988161225", at: new Date(1795400000 * 1000).toISOString(), kind: "text", text: "Como foi a semana?" },
    ]);
  });
  it("reads a voice note", () => {
    expect(parseInbound(wrap([{ from: "5589988161225", id: "wamid.B", timestamp: "1795400001", type: "audio", audio: { id: "media1", mime_type: "audio/ogg; codecs=opus", voice: true } }]))[0]).toMatchObject({ kind: "audio", mediaId: "media1", mime: "audio/ogg; codecs=opus" });
  });
  it("reads a quick-reply button and an interactive reply", () => {
    const out = parseInbound(wrap([
      { from: "5589988161225", id: "wamid.C", timestamp: "1", type: "button", button: { payload: "ver", text: "Ver detalhes" } },
      { from: "5589988161225", id: "wamid.D", timestamp: "2", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "sim", title: "Sim" } } },
    ]));
    expect(out.map((m) => [m.kind, m.replyId, m.text])).toEqual([["button", "ver", "Ver detalhes"], ["button", "sim", "Sim"]]);
  });
  it("marks other types as unsupported and keeps the id", () => {
    expect(parseInbound(wrap([{ from: "55", id: "wamid.E", timestamp: "1", type: "image", image: { id: "x" } }]))).toEqual([{ id: "wamid.E", from: "55", at: new Date(1000).toISOString(), kind: "unsupported" }]);
  });
  it("ignores status-only payloads, malformed shapes and messages without an id or sender", () => {
    expect(parseInbound({ entry: [{ changes: [{ value: { statuses: [{ id: "x", status: "read" }] } }] }] })).toEqual([]);
    expect(parseInbound(null)).toEqual([]);
    expect(parseInbound({ entry: "no" })).toEqual([]);
    expect(parseInbound(wrap([{ type: "text", text: { body: "x" } }]))).toEqual([]);
  });
});
```
- [ ] **Step 2: Run, see it fail.**
- [ ] **Step 3: Write `inbound.ts`**
```ts
export interface InboundMessage {
  id: string;
  /** The WhatsApp id of the sender: digits only. */
  from: string;
  at: string;
  kind: "text" | "audio" | "button" | "unsupported";
  text?: string;
  mediaId?: string;
  mime?: string;
  replyId?: string;
}

type Raw = Record<string, any>;
const obj = (x: unknown): Raw | undefined => (x && typeof x === "object" && !Array.isArray(x) ? (x as Raw) : undefined);
const str = (x: unknown): string | undefined => (typeof x === "string" && x ? x : undefined);

/** The messages inside a Meta webhook payload (`entry[].changes[].value.messages[]`). Never throws. */
export function parseInbound(payload: unknown): InboundMessage[] {
  const out: InboundMessage[] = [];
  const entries = obj(payload)?.entry;
  if (!Array.isArray(entries)) return out;
  for (const entry of entries) {
    const changes = obj(entry)?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const messages = obj(obj(change)?.value)?.messages;
      if (!Array.isArray(messages)) continue;
      for (const raw of messages) {
        const m = obj(raw);
        const id = str(m?.id);
        const from = str(m?.from);
        if (!m || !id || !from) continue;
        const seconds = Number(m.timestamp);
        const at = new Date(Number.isFinite(seconds) ? seconds * 1000 : Date.now()).toISOString();
        const base = { id, from, at };
        if (m.type === "text" && str(obj(m.text)?.body)) out.push({ ...base, kind: "text", text: str(obj(m.text)?.body) });
        else if (m.type === "audio" && str(obj(m.audio)?.id)) out.push({ ...base, kind: "audio", mediaId: str(obj(m.audio)?.id), mime: str(obj(m.audio)?.mime_type) });
        else if (m.type === "button") out.push({ ...base, kind: "button", replyId: str(obj(m.button)?.payload), text: str(obj(m.button)?.text) });
        else if (m.type === "interactive" && obj(m.interactive)?.type === "button_reply") {
          const r = obj(obj(m.interactive)?.button_reply);
          out.push({ ...base, kind: "button", replyId: str(r?.id), text: str(r?.title) });
        } else out.push({ ...base, kind: "unsupported" });
      }
    }
  }
  return out;
}
```
- [ ] **Step 4: Run, pass, typecheck.** If TypeScript rejects `any` use under the repo's lint rules, replace `Raw` with `Record<string, unknown>` and cast at the leaves.
- [ ] **Step 5: Commit** `git commit -am "feat(agent): parse inbound WhatsApp messages"` (stage the new files first).

---

### Task 3: The WhatsApp gateway (Meta Cloud API) with the safety limits

**Files:** Create `api/src/agent/channels/whatsapp/gateway.ts`; Test `api/test/agent/channels/gateway.test.ts`.

**Interfaces:** Produces
```ts
export type SendResult = { ok: true; id: string } | { ok: false; error: string };
export interface WhatsAppGateway {
  sendText(to: string, text: string): Promise<SendResult>;
  sendTemplate(to: string, template: string, language: string, params: string[]): Promise<SendResult>;
  downloadMedia(mediaId: string): Promise<{ ok: true; data: Buffer; mime: string } | { ok: false; error: string }>;
  sent(): number;
}
export function metaGateway(o: MetaGatewayOptions): WhatsAppGateway;
```
`MetaGatewayOptions = { accessToken; phoneNumberId; apiVersion?; allowTo: string[]; maxSends?: number (default 50); prefix?: string; maxMediaBytes?: number (default 16 MB); fetch?; log? }`.

- [ ] **Step 1: Write the failing test**
```ts
import { describe, expect, it, vi } from "vitest";
import { metaGateway } from "../../../src/agent/channels/whatsapp/gateway.js";

const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const make = (handler: (url: string, init?: RequestInit) => Response | Promise<Response>, over = {}) => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => { calls.push({ url, init }); return handler(url, init); }) as unknown as typeof fetch;
  const log = vi.fn();
  return { gw: metaGateway({ accessToken: "T", phoneNumberId: "1313", allowTo: ["+5589988161225"], fetch: fetchImpl, log, ...over }), calls, log };
};

describe("sendText", () => {
  it("posts a text message to an allowed number", async () => {
    const { gw, calls } = make(() => ok({ messages: [{ id: "wamid.1" }] }));
    expect(await gw.sendText("+5589988161225", "Olá")).toEqual({ ok: true, id: "wamid.1" });
    expect(calls[0]!.url).toBe("https://graph.facebook.com/v21.0/1313/messages");
    expect((calls[0]!.init!.headers as Record<string, string>).Authorization).toBe("Bearer T");
    expect(JSON.parse(calls[0]!.init!.body as string)).toEqual({ messaging_product: "whatsapp", to: "5589988161225", type: "text", text: { body: "Olá", preview_url: false } });
    expect(gw.sent()).toBe(1);
  });
  it("accepts the number without the ninth digit as the same allowed person", async () => {
    const { gw } = make(() => ok({ messages: [{ id: "wamid.2" }] }));
    expect((await gw.sendText("558988161225", "Oi")).ok).toBe(true);
  });
  it("refuses a number outside the allow-list and sends nothing", async () => {
    const { gw, calls, log } = make(() => ok({}));
    expect(await gw.sendText("+5511999990000", "x")).toEqual({ ok: false, error: "recipient_not_allowed" });
    expect(calls).toHaveLength(0);
    expect(JSON.stringify(log.mock.calls)).not.toContain("5511999990000");
  });
  it("stops at the per-process cap", async () => {
    const { gw } = make(() => ok({ messages: [{ id: "w" }] }), { maxSends: 1 });
    await gw.sendText("+5589988161225", "1");
    expect(await gw.sendText("+5589988161225", "2")).toEqual({ ok: false, error: "send_limit_reached" });
  });
  it("cuts the text to 1500 characters and adds the prefix", async () => {
    const { gw, calls } = make(() => ok({ messages: [{ id: "w" }] }), { prefix: "[TESTE]" });
    await gw.sendText("+5589988161225", "a".repeat(2000));
    const text = JSON.parse(calls[0]!.init!.body as string).text.body as string;
    expect(text.startsWith("[TESTE] a")).toBe(true);
    expect(text).toHaveLength(1500);
  });
  it("returns Meta's error masked, and a network error without throwing", async () => {
    const a = make(() => ok({ error: { code: 131047, message: "Re-engagement message for 5589988161225" } }, 400));
    const r = await a.gw.sendText("+5589988161225", "x");
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).toContain("131047");
    expect(JSON.stringify(r)).not.toContain("5589988161225");
    const b = make(() => { throw new Error("offline"); });
    expect(await b.gw.sendText("+5589988161225", "x")).toEqual({ ok: false, error: "network_error" });
  });
});

describe("sendTemplate", () => {
  it("posts a template with its parameters", async () => {
    const { gw, calls } = make(() => ok({ messages: [{ id: "wamid.T" }] }));
    expect(await gw.sendTemplate("+5589988161225", "agente_novidade", "pt_BR", ["Seu José falou de dor."])).toEqual({ ok: true, id: "wamid.T" });
    expect(JSON.parse(calls[0]!.init!.body as string)).toMatchObject({ type: "template", template: { name: "agente_novidade", language: { code: "pt_BR" }, components: [{ type: "body", parameters: [{ type: "text", text: "Seu José falou de dor." }] }] } });
  });
});

describe("downloadMedia", () => {
  it("resolves the media url and downloads it with the token", async () => {
    const { gw, calls } = make((url) => (url.includes("graph.facebook.com") ? ok({ url: "https://lookaside.example/m1", mime_type: "audio/ogg" }) : new Response(Buffer.from("abc"), { status: 200 })));
    const r = await gw.downloadMedia("m1");
    expect(r).toEqual({ ok: true, data: Buffer.from("abc"), mime: "audio/ogg" });
    expect(calls[0]!.url).toBe("https://graph.facebook.com/v21.0/m1");
    expect((calls[1]!.init!.headers as Record<string, string>).Authorization).toBe("Bearer T");
  });
  it("refuses a file larger than the limit", async () => {
    const { gw } = make((url) => (url.includes("graph.facebook.com") ? ok({ url: "https://x/m", mime_type: "audio/ogg" }) : new Response(Buffer.alloc(20), { status: 200 })), { maxMediaBytes: 10 });
    expect(await gw.downloadMedia("m1")).toEqual({ ok: false, error: "media_too_large" });
  });
});
```
- [ ] **Step 2: Run, see it fail.**
- [ ] **Step 3: Write `gateway.ts`**
```ts
import { maskPhone, phoneKey } from "./phone.js";

export type SendResult = { ok: true; id: string } | { ok: false; error: string };
export type MediaResult = { ok: true; data: Buffer; mime: string } | { ok: false; error: string };

export interface WhatsAppGateway {
  sendText(to: string, text: string): Promise<SendResult>;
  sendTemplate(to: string, template: string, language: string, params: string[]): Promise<SendResult>;
  downloadMedia(mediaId: string): Promise<MediaResult>;
  /** How many messages this process has handed to Meta. */
  sent(): number;
}

export interface MetaGatewayOptions {
  accessToken: string;
  phoneNumberId: string;
  apiVersion?: string;
  /** E.164 numbers that may receive anything. Mandatory while the Meta test number is used. */
  allowTo: string[];
  maxSends?: number;
  prefix?: string;
  maxMediaBytes?: number;
  fetch?: typeof fetch;
  log?: (message: string) => void;
}

const MAX_TEXT = 1500;

/**
 * WhatsApp Cloud API (Meta). Safe by construction: only allow-listed recipients, a cap per process, masked phones in
 * every log line and error, text cut to 1500 characters. Never throws: failures come back as `{ ok: false }`.
 */
export function metaGateway(o: MetaGatewayOptions): WhatsAppGateway {
  const doFetch = o.fetch ?? fetch;
  const log = o.log ?? (() => {});
  const version = o.apiVersion ?? "v21.0";
  const allowed = new Set(o.allowTo.map(phoneKey));
  const max = o.maxSends ?? 50;
  const maxMedia = o.maxMediaBytes ?? 16 * 1024 * 1024;
  let count = 0;

  const scrub = (text: string, to: string): string => text.replaceAll(to.replace(/\D/g, ""), maskPhone(to)).slice(0, 220);

  async function post(to: string, body: Record<string, unknown>): Promise<SendResult> {
    if (!allowed.has(phoneKey(to))) {
      log(`whatsapp: refused, ${maskPhone(to)} is not in the allowed list`);
      return { ok: false, error: "recipient_not_allowed" };
    }
    if (count >= max) {
      log(`whatsapp: refused, limit of ${max} messages reached`);
      return { ok: false, error: "send_limit_reached" };
    }
    try {
      const res = await doFetch(`https://graph.facebook.com/${version}/${o.phoneNumberId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${o.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", to: to.replace(/\D/g, ""), ...body }),
        signal: AbortSignal.timeout(15_000),
      });
      const json = (await res.json().catch(() => ({}))) as { messages?: { id?: string }[]; error?: { code?: number; error_subcode?: number; message?: string } };
      if (!res.ok || !json.messages?.[0]?.id) {
        const e = json.error ?? {};
        const why = scrub(`${e.code ?? res.status}${e.error_subcode ? `/${e.error_subcode}` : ""}: ${e.message ?? ""}`, to);
        log(`whatsapp: Meta refused (${why})`);
        return { ok: false, error: why };
      }
      count++;
      log(`whatsapp: accepted by Meta for ${maskPhone(to)}`);
      return { ok: true, id: json.messages[0].id };
    } catch (error) {
      log(`whatsapp: network error (${String(error).slice(0, 80)})`);
      return { ok: false, error: "network_error" };
    }
  }

  return {
    sent: () => count,
    sendText: (to, text) => post(to, { type: "text", text: { body: `${o.prefix ? `${o.prefix} ` : ""}${text}`.slice(0, MAX_TEXT), preview_url: false } }),
    sendTemplate: (to, template, language, params) =>
      post(to, { type: "template", template: { name: template, language: { code: language }, components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }] } }),
    async downloadMedia(mediaId) {
      try {
        const meta = await doFetch(`https://graph.facebook.com/${version}/${encodeURIComponent(mediaId)}`, { headers: { Authorization: `Bearer ${o.accessToken}` }, signal: AbortSignal.timeout(15_000) });
        const info = (await meta.json().catch(() => ({}))) as { url?: string; mime_type?: string };
        if (!meta.ok || !info.url) return { ok: false, error: "media_unavailable" };
        const file = await doFetch(info.url, { headers: { Authorization: `Bearer ${o.accessToken}` }, signal: AbortSignal.timeout(30_000) });
        if (!file.ok) return { ok: false, error: "media_unavailable" };
        const data = Buffer.from(await file.arrayBuffer());
        if (data.length > maxMedia) return { ok: false, error: "media_too_large" };
        return { ok: true, data, mime: info.mime_type ?? "application/octet-stream" };
      } catch {
        return { ok: false, error: "network_error" };
      }
    },
  };
}
```
- [ ] **Step 4: Run, pass, typecheck.**
- [ ] **Step 5: Commit** `git add ... && git commit -m "feat(agent): WhatsApp gateway over the Meta Cloud API with allow-list and cap"`

---

### Task 4: The agent store (inbound ids, unknown senders)

**Files:** Create `api/src/agent/store.ts`; Test `api/test/agent/store.test.ts` (Mongo, `MONGO_MEMORY=1`; use the `suite`/`RUN` helpers from `api/test/voice/harness.ts` and a fresh database per test with `mongoose` like `api/test/voice/agent-chat.test.ts` of Plan A, or the `useMongo()` helper).

**Interfaces:** Produces `createAgentStore(db: Db): Promise<AgentStore>` with
```ts
interface AgentStore {
  /** True the first time a WhatsApp message id is seen (idempotency); false for a repeat. */
  claimInbound(messageId: string, at: Date): Promise<boolean>;
  /** True when this sender was not answered as "unknown" in the last `windowMs`; records the answer. */
  claimUnknownReply(waId: string, now: Date, windowMs: number): Promise<boolean>;
}
```
Collections: `agent_inbound` (`_id` = message id, `at`, TTL index of 7 days on `at`), `agent_unknown` (`_id` = sender key, `at`).

- [ ] **Step 1: Write the failing test** (Mongo; skip when `MONGO_MEMORY` is not `1`):
```ts
import { MongoMemoryServer } from "mongodb-memory-server";
import { MongoClient } from "mongodb";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createAgentStore } from "../../src/agent/store.js";
import { RUN, suite } from "../voice/harness.js";

let mongod: MongoMemoryServer | undefined;
let client: MongoClient | undefined;
beforeAll(async () => {
  if (!RUN) return;
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 90_000 } });
  client = await MongoClient.connect(mongod.getUri());
}, 180_000);
afterAll(async () => { await client?.close(); await mongod?.stop(); });

suite("agent store", () => {
  it("claims an inbound message id once", async () => {
    const store = await createAgentStore(client!.db("t_inbound"));
    const now = new Date("2026-11-27T12:00:00Z");
    expect(await store.claimInbound("wamid.1", now)).toBe(true);
    expect(await store.claimInbound("wamid.1", now)).toBe(false);
    expect(await store.claimInbound("wamid.2", now)).toBe(true);
  });
  it("answers an unknown sender once per window", async () => {
    const store = await createAgentStore(client!.db("t_unknown"));
    const t0 = new Date("2026-11-27T12:00:00Z");
    expect(await store.claimUnknownReply("558988161225", t0, 3600_000)).toBe(true);
    expect(await store.claimUnknownReply("558988161225", new Date(t0.getTime() + 60_000), 3600_000)).toBe(false);
    expect(await store.claimUnknownReply("558988161225", new Date(t0.getTime() + 3601_000), 3600_000)).toBe(true);
  });
});
```
- [ ] **Step 2: Run** `MONGO_MEMORY=1 pnpm --filter @nolie/api exec vitest run test/agent/store.test.ts` → FAIL.
- [ ] **Step 3: Write `store.ts`**
```ts
import type { Db } from "mongodb";

export interface AgentStore {
  claimInbound(messageId: string, at: Date): Promise<boolean>;
  claimUnknownReply(waId: string, now: Date, windowMs: number): Promise<boolean>;
}

const PREFIX = "agent_";
const SEVEN_DAYS_S = 7 * 24 * 3600;

const isDuplicateKey = (e: unknown): boolean => (e as { code?: number })?.code === 11000;

/** The agent's own collections (prefix `agent_`), next to the voice and incident ones in the same database. */
export async function createAgentStore(db: Db): Promise<AgentStore> {
  const inbound = db.collection<{ _id: string; at: Date }>(`${PREFIX}inbound`);
  const unknown = db.collection<{ _id: string; at: Date }>(`${PREFIX}unknown`);
  await inbound.createIndex({ at: 1 }, { expireAfterSeconds: SEVEN_DAYS_S });
  return {
    async claimInbound(messageId, at) {
      try {
        await inbound.insertOne({ _id: messageId, at });
        return true;
      } catch (e) {
        if (isDuplicateKey(e)) return false;
        throw e;
      }
    },
    async claimUnknownReply(waId, now, windowMs) {
      const cutoff = new Date(now.getTime() - windowMs);
      const res = await unknown.findOneAndUpdate({ _id: waId, at: { $lte: cutoff } }, { $set: { at: now } });
      if (res) return true;
      try {
        await unknown.insertOne({ _id: waId, at: now });
        return true;
      } catch (e) {
        if (isDuplicateKey(e)) return false;
        throw e;
      }
    },
  };
}
```
  Note: `mongodb` is already a dependency of the API (the voice `Store` imports it); do not add one.
- [ ] **Step 4: Run, pass, typecheck.**
- [ ] **Step 5: Commit** `git commit -m "feat(agent): agent store for inbound idempotency and unknown senders"`

---

### Task 5: Rendering and the channel router

**Files:** Create `api/src/agent/channels/whatsapp/render.ts`, `api/src/agent/channels/whatsapp/router.ts`; Test `api/test/agent/channels/render.test.ts`, `api/test/agent/channels/router.test.ts`.

**Interfaces:**
- `renderForWhatsApp(reply: { paragraphs: string[]; blocks: Block[] }, webUrl?: string): string`
- `createChannelRouter(o: RouterOptions): { handle(messages: InboundMessage[]): Promise<void> }`
```ts
interface RouterOptions {
  agent: FamilyAgent;                       // Plan A
  gateway: WhatsAppGateway;                 // Task 3
  store: AgentStore;                        // Task 4
  directory: PeopleDirectory;               // voice/store.ts
  conversations: ConversationPort;          // below
  personIds: () => string[];                // the people this deployment serves (demo: one)
  transcribe?: (audio: Buffer, mime: string) => Promise<string>;
  webUrl?: string;
  now: () => Date;
  log?: (message: string) => void;
}
interface ConversationPort {
  /** The caregiver's conversation updated in the last 24 h, else a new one. */
  open(personId: string, caregiverId: string, now: Date): Promise<ConversationRow>;
  append(personId: string, conversationId: string, messages: ConversationMessage[], at: string, title?: string): Promise<void>;
}
```
The router never throws: every failure is logged (masked) and, when the sender is known, answered with a fixed apology.

- [ ] **Step 1: Write the failing tests.** `render.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { renderForWhatsApp } from "../../../src/agent/channels/whatsapp/render.js";

const chart = { type: "chart", kind: "bars", title: "Dor por dia", unit: "vezes", points: [{ label: "21/11", value: 1 }, { label: "22/11", value: 2 }, { label: "23/11", value: 0 }] } as const;

describe("renderForWhatsApp", () => {
  it("joins the paragraphs with a blank line", () => {
    expect(renderForWhatsApp({ paragraphs: ["a", "b"], blocks: [] })).toBe("a\n\nb");
  });
  it("turns a chart into a short series and a link to the web page", () => {
    const text = renderForWhatsApp({ paragraphs: ["Veja."], blocks: [chart] }, "https://nolie.example");
    expect(text).toBe("Veja.\n\nDor por dia (vezes por dia): 21/11 1, 22/11 2, 23/11 0\nVer o gráfico: https://nolie.example/agente");
  });
  it("leaves the link out when there is no web url", () => {
    expect(renderForWhatsApp({ paragraphs: ["x"], blocks: [chart] })).not.toContain("http");
  });
});
```
`router.test.ts` (all fakes, no Mongo): build the router with a fake agent (`reply` returns `{paragraphs:["Resposta."], blocks:[], source:"agent"}` and records its turn), a fake gateway recording `sendText`, an in-memory `AgentStore` (a `Set`), a fake `directory` (`caregivers(personId)` returns Maria `+5589988161225`, Pedro `+5511911112222`; `person()` returns Seu José), an in-memory `ConversationPort` (array of conversations), `personIds: () => ["p1"]`, `now` fixed. Tests:
  1. a text from Maria's number **without the ninth digit** (`558988161225`) → the agent receives `{ personId: "p1", text, history: [] }`, the gateway sends "Resposta." to `+5589988161225`, the conversation gets the user and agent messages and a title clipped to 40 characters;
  2. a second message within 24 h continues the same conversation: the agent receives the first two messages as `history`; after 25 h a new conversation opens;
  3. the same message id twice → answered once (the second `claimInbound` is false);
  4. an unknown sender → no agent call, one fixed reply ("Não reconheço este número…"), a second message within the window gets nothing;
  5. an audio message → `gateway.downloadMedia` then `transcribe` are called, the agent receives the transcript, and the reply starts with `Entendi: “<transcript>”`; a failing download → the fixed apology and no agent call; no transcriber configured → the apology;
  6. a `button` message with text → handled as text; an `unsupported` message (image) → the reply "Por enquanto eu só entendo texto e áudio." ;
  7. when the agent throws → the apology "Não consegui responder agora. Tente de novo em instantes." and the router does not throw;
  8. a gateway failure is logged with the masked phone and nothing else happens.
  Write them out in full in the file (each with its arrange/act/assert), reusing the fakes above.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Write `render.ts`**
```ts
import type { Block } from "../../blocks.js";

/** The reply as WhatsApp text: the paragraphs, then each chart as a short series with a link to the page that draws it. */
export function renderForWhatsApp(reply: { paragraphs: string[]; blocks: Block[] }, webUrl?: string): string {
  const parts = [...reply.paragraphs];
  for (const b of reply.blocks) {
    if (b.type !== "chart") continue;
    const series = b.points.map((p) => `${p.label} ${p.value}`).join(", ");
    parts.push(`${b.title} (${b.unit} por dia): ${series}${webUrl ? `\nVer o gráfico: ${webUrl.replace(/\/$/, "")}/agente` : ""}`);
  }
  return parts.join("\n\n");
}
```
- [ ] **Step 4: Write `router.ts`.** Behaviour, in this order for each message: (1) `store.claimInbound(m.id, now)`; if false, skip. (2) Resolve the sender: for each person of `personIds()`, `directory.caregivers(personId)` and the first contact with `samePhone(contact.phone, toE164(m.from))` gives `{ personId, caregiver }`; none → if `store.claimUnknownReply(m.from, now, 3_600_000)` send the fixed unknown reply, then continue. (3) Caregivers with `consents_whatsapp === false` get nothing (log and skip). (4) Turn text: `text` → `m.text`; `button` → `m.text`; `audio` → `gateway.downloadMedia`, `transcribe`, text = transcript and `prefix = Entendi: “…”`; `unsupported` → fixed reply. (5) `conversations.open`, `agent.reply({ personId, text, history: conversation.messages })`, `conversations.append` with the user message and the agent message (`paragraphs`, `blocks` when present), title = first 40 characters when the conversation has no user message yet. (6) `gateway.sendText(toE164(m.from), prefix + renderForWhatsApp(reply, webUrl))`. Wrap each message in try/catch: on error log `whatsapp-router: <name> (<masked phone>)` and, if a caregiver was resolved, send the apology (ignoring its result). Messages are processed sequentially. Use `newId("msg")` from `api/src/voice/store.ts` for message ids and `clip` of 40 characters as `conversation-routes.ts` does.
- [ ] **Step 5: Run the unit tests and typecheck:** `pnpm --filter @nolie/api exec vitest run test/agent && pnpm --filter @nolie/api typecheck`.
- [ ] **Step 6: Commit** `git commit -m "feat(agent): WhatsApp rendering and the channel router"`

---

### Task 6: Wire the webhook, the voice module and the configuration

**Files:** Modify `api/src/routes/webhooks.ts`, `api/src/app.ts`, `api/src/voice/index.ts`, `api/src/config.ts`, `api/src/server.ts`; Create `api/src/agent/channels/whatsapp/stt.ts`; Test `api/test/voice/agent-whatsapp.test.ts` (Mongo).

**Interfaces:**
- `WebhookOptions.whatsapp.onMessages?: (messages: InboundMessage[]) => Promise<void>`
- `VoiceHandle.inbound?: (messages: InboundMessage[]) => Promise<void>`
- `VoiceOptions.overrides.gateway?: WhatsAppGateway`, `overrides.transcribe?`
- Settings: `AGENT_WHATSAPP_ALLOW_TO` (comma list), `AGENT_WHATSAPP` (`"1"` turns the channel on; default `"0"`), reuse `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_API_VERSION`.

- [ ] **Step 1: Write the failing integration test** `api/test/voice/agent-whatsapp.test.ts`: boot the app like `agent-chat.test.ts` (Plan A) with `webhooks: { whatsapp: { appSecret: "s", verifyToken: "verify-123" } }`, `voice.overrides.complete` (scripted), `voice.overrides.gateway` (a recording fake) and the seed with `DEMO_PHONE_MARIA` equal to `+5589988161225` (`seedDemoData(repo, { maria: "+5589988161225" })`). Post a Meta-shaped payload to `/api/webhooks/whatsapp` signed with the header `x-hub-signature-256` set to `metaSignature("s", rawBody)` (exported by `api/src/alerts/escalation/providers/signatures.ts`; `api/test/providers/webhooks-whatsapp.test.ts` shows the `app.inject` call with the raw body and content type `application/json`). Assert: the response is 200 at once; after the router settles (poll the fake gateway for up to 2 s) the fake gateway received `sendText("+5589988161225", <the scripted answer>)`; `GET /api/persons/<id>/agent/conversations` lists a conversation for `cg_maria` whose messages hold the question and the answer; posting the same payload again sends nothing more; a payload with a wrong signature gets 403 and sends nothing.
- [ ] **Step 2: Run, see it fail.** `MONGO_MEMORY=1 pnpm --filter @nolie/api exec vitest run test/voice/agent-whatsapp.test.ts`
- [ ] **Step 3: `webhooks.ts`.** In the `WebhookOptions.whatsapp` type add `onMessages?: (messages: InboundMessage[]) => Promise<void>;` (import the type from `../agent/channels/whatsapp/inbound.js`). In the POST handler, after the existing statuses loop and **before** `return reply.code(200).send({ ok: true })`, add:
```ts
        const inbound = parseInbound(payload);
        if (inbound.length && whatsapp.onMessages) {
          // answer Meta at once; the agent can take seconds
          void whatsapp.onMessages(inbound).catch((error) => app.log.error({ err: error }, "whatsapp inbound failed"));
        }
```
- [ ] **Step 4: `stt.ts`.**
```ts
import type { VoiceConfig } from "../../../voice/config.js";
import { deepgramTranscriber, elevenlabsTranscriber, mockTranscriber, openaiTranscriber, type Transcriber } from "../../../voice/providers.js";

/** The same speech-to-text choice the voice routes make, for a voice note that arrives on WhatsApp. */
export function transcriberFromConfig(cfg: VoiceConfig): Transcriber {
  if (cfg.sttProvider === "deepgram" && cfg.deepgramKey) return deepgramTranscriber({ apiKey: cfg.deepgramKey, model: cfg.sttModel });
  if (cfg.sttProvider === "elevenlabs" && cfg.elevenKey) return elevenlabsTranscriber({ apiKey: cfg.elevenKey, model: cfg.sttModel });
  if (cfg.sttProvider === "openai" && cfg.openaiKey) return openaiTranscriber({ apiKey: cfg.openaiKey, model: cfg.sttModel });
  return mockTranscriber;
}
```
- [ ] **Step 5: `config.ts`** add to the zod schema (next to the other `WHATSAPP_*`): `AGENT_WHATSAPP: z.enum(["0", "1"]).default("0")` and `AGENT_WHATSAPP_ALLOW_TO: z.string().default("")`.
- [ ] **Step 6: `voice/index.ts`.** Build the channel after the agent (Plan A) is built:
```ts
  let inbound: VoiceHandle["inbound"];
  const gateway = o.overrides?.gateway ?? o.whatsapp?.gateway;
  if (gateway) {
    const agentStore = await createAgentStore(o.db);
    const router = createChannelRouter({
      agent, gateway, store: agentStore, directory,
      conversations: storeConversations(store),
      personIds: () => (o.demoPersonId ? [o.demoPersonId] : []),
      transcribe: async (audio, mime) => (await transcribeWith(audio, mime)),
      webUrl: o.webOrigin, now: deps.now, log: o.log,
    });
    inbound = (messages) => router.handle(messages);
  }
```
  where `VoiceOptions` gains `whatsapp?: { gateway?: WhatsAppGateway }`, `transcribeWith` uses `o.overrides?.transcribe ?? transcriberFromConfig(o.config)` with `hints: []`, and `storeConversations(store)` is a small function in `router.ts`'s sibling `conversation-port.ts` implementing `ConversationPort` over the voice `Store` (`conversationsOf`, `insertConversation`, `appendConversationMessages`): `open` returns the caregiver's newest conversation whose `updated_at` is within 24 h of `now`, else inserts `{ id: newId("conv"), elder_id, caregiver_id, title: "Nova conversa", created_at, updated_at, messages: [] }`. Return `inbound` in the `VoiceHandle`.
- [ ] **Step 7: `app.ts`.** Where the webhooks are registered, wrap the WhatsApp options so the late-built voice module receives the messages:
```ts
  const webhooks = options.webhooks?.whatsapp
    ? { ...options.webhooks, whatsapp: { ...options.webhooks.whatsapp, onMessages: async (m: InboundMessage[]) => { await app.voice?.inbound?.(m); } } }
    : options.webhooks;
  if (webhooks) registerWebhookRoutes(app, conductor, incidents, webhooks);
```
  and pass `whatsapp: options.whatsappGateway ? { gateway: options.whatsappGateway } : undefined` through to `registerVoice` (add `whatsappGateway?: WhatsAppGateway` to `AppOptions`).
- [ ] **Step 8: `server.ts`.** When `config.AGENT_WHATSAPP === "1"` and `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` and a non-empty `AGENT_WHATSAPP_ALLOW_TO` are set, build `metaGateway({ accessToken, phoneNumberId, apiVersion, allowTo: AGENT_WHATSAPP_ALLOW_TO.split(","), log })` and pass it as `whatsappGateway`; log `agent whatsapp: on (N allowed numbers)`. When `AGENT_WHATSAPP=1` but a setting is missing, log a warning that says which one and do not start the channel.
- [ ] **Step 9: Run** the integration test, then the whole API suite: `MONGO_MEMORY=1 pnpm --filter @nolie/api test` and `pnpm -r typecheck`. Expected: PASS.
- [ ] **Step 10: Commit** `git commit -m "feat(agent): WhatsApp inbound wired to the agent through the signed webhook"`

---

### Task 7: Manual acceptance script, docs and final verification

**Files:** Create `api/tools/agent-whatsapp-check.ts`; Modify `docs/27-active-listening-api.md`, `api/README.md`.

- [ ] **Step 1: The acceptance script.** `api/tools/agent-whatsapp-check.ts`, dry run by default; with `--send` it sends **one** message through `metaGateway` (allow-list = `TEST_TO` only, `maxSends: 1`, prefix `[TESTE]`) saying "Teste do agente Nolie: se você leu isto, o canal de saída funciona. Responda com uma pergunta, por exemplo: como foi a semana?". It first reads the number with `GET /{phone_number_id}?fields=display_phone_number,verified_name` (read only) and prints it. Secrets come from the environment only; nothing secret is printed. Usage documented in the file header like `api/tools/whatsapp-test.ts` does on `main`.
- [ ] **Step 2: Docs.** In `docs/27-active-listening-api.md` add the WhatsApp channel (inbound parsing, identity by phone with the ninth-digit rule, the 24 h conversation continuity, the allow-list, the settings, receipts unchanged) and in `api/README.md` the environment variables and how to run the acceptance script.
- [ ] **Step 3: Full verification.** `MONGO_MEMORY=1 pnpm --filter @nolie/api test`, `pnpm --filter @nolie/web test`, `pnpm -r typecheck`. Report counts.
- [ ] **Step 4: Manual acceptance (controller, with the human's number).** With `AGENT_WHATSAPP=1`, `AGENT_WHATSAPP_ALLOW_TO=<the one number>`, the API behind the tunnel, the Meta webhook pointing at it: send "Como foi a semana?" from that phone and confirm the answer arrives and appears in the web chat list; send a voice note and confirm "Entendi: …" and an answer. Record what happened.
- [ ] **Step 5: Commit** `git commit -m "feat(agent): WhatsApp acceptance script and docs"`

## Definition of done for Plan B

- A caregiver's WhatsApp text or voice note reaches the same agent core and the answer comes back on WhatsApp and is stored in the same conversation the web chat lists.
- Unknown senders learn nothing; repeated deliveries answer once; the webhook answers at once.
- The gateway cannot send to a number outside the allow-list or beyond its cap, and never logs a full phone or a body.
- All tests pass without any network.
