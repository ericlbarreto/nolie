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
  it("evaluator mode (allowAny): no allow-list, the evaluator gate has checked the recipient already", async () => {
    const { gw, calls } = make(() => ok({ messages: [{ id: "w" }] }), { allowTo: [], allowAny: true });
    expect((await gw.sendText("+5511999990000", "x")).ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(await gw.sendText("", "x")).toEqual({ ok: false, error: "recipient_not_allowed" });
  });
  it("stops at the per-process cap", async () => {
    const { gw } = make(() => ok({ messages: [{ id: "w" }] }), { maxSends: 1 });
    await gw.sendText("+5589988161225", "1");
    expect(await gw.sendText("+5589988161225", "2")).toEqual({ ok: false, error: "send_limit_reached" });
  });
  it("holds the cap under concurrent sends", async () => {
    const { gw, calls } = make(() => ok({ messages: [{ id: "w" }] }), { maxSends: 2 });
    const rs = await Promise.all([1, 2, 3, 4].map((i) => gw.sendText("+5589988161225", String(i))));
    expect(rs.filter((r) => r.ok)).toHaveLength(2);
    expect(calls).toHaveLength(2);
  });
  it("never allows anything when the allow-list is empty or has blanks", async () => {
    const { gw, calls } = make(() => ok({}), { allowTo: ["", " "] });
    expect(await gw.sendText("", "x")).toEqual({ ok: false, error: "recipient_not_allowed" });
    expect(calls).toHaveLength(0);
  });
  it("cuts the text to 1500 characters and adds the prefix", async () => {
    const { gw, calls } = make(() => ok({ messages: [{ id: "w" }] }), { prefix: "[TESTE]" });
    await gw.sendText("+5589988161225", "a".repeat(2000));
    const text = JSON.parse(calls[0]!.init!.body as string).text.body as string;
    expect(text.startsWith("[TESTE] a")).toBe(true);
    expect(text).toHaveLength(1500);
  });
  it("returns Meta's error masked, and a network error without throwing", async () => {
    const a = make(() => ok({ error: { code: 131047, message: "Re-engagement message for 5589988161225 and 558988161225" } }, 400));
    const r = await a.gw.sendText("+5589988161225", "x");
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).toContain("131047");
    expect(JSON.stringify(r)).not.toContain("5589988161225");
    expect(JSON.stringify(r)).not.toContain("558988161225");
    expect(JSON.stringify(a.log.mock.calls)).not.toContain("88161225");
    const b = make(() => { throw new Error("offline 5589988161225 secret body"); });
    expect(await b.gw.sendText("+5589988161225", "secret body")).toEqual({ ok: false, error: "network_error" });
    expect(JSON.stringify(b.log.mock.calls)).not.toContain("88161225");
    expect(JSON.stringify(b.log.mock.calls)).not.toContain("secret body");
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
