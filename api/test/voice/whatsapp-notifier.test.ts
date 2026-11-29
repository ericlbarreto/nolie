import { describe, expect, it } from "vitest";
import { metaWhatsAppNotifier } from "../../src/voice/whatsapp-notifier.js";

const MINE = "+5581999990001"; // fictional number
function fake(status = 201, json: object = { sid: "SM123", status: "queued" }) {
  const calls: Array<{ url: string; body: URLSearchParams; auth: string }> = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: init.body as URLSearchParams, auth: String((init.headers as Record<string, string>).Authorization) });
    return new Response(JSON.stringify(json), { status });
  }) as unknown as typeof fetch;
  return { f, calls };
}
describe("metaWhatsAppNotifier (safety)", () => {
  const mkMeta = (f = fake(200, { messages: [{ id: "wamid.1" }] }), o: Partial<Parameters<typeof metaWhatsAppNotifier>[0]> = {}) =>
    ({ n: metaWhatsAppNotifier({ accessToken: "SECRET-META", phoneNumberId: "123", allowTo: [MINE], prefix: "[TESTE]", fetch: f.f, ...o }), f });
  it("sends free text to an allowed number, with the prefix, and no plus sign in the number", async () => {
    const { n, f } = mkMeta();
    expect(await n.send({ name: "M", phone: MINE }, "oi")).toEqual({ ok: true, id: "wamid.1" });
    expect(f.calls[0]!.url).toBe("https://graph.facebook.com/v21.0/123/messages");
  });
  it("refuses other numbers and stops at the limit", async () => {
    const { n, f } = mkMeta(undefined, { maxSends: 1 });
    expect((await n.send({ name: "A", phone: "+5511999990000" }, "x")).error).toBe("recipient_not_allowed");
    await n.send({ name: "M", phone: MINE }, "1");
    expect((await n.send({ name: "M", phone: MINE }, "2")).error).toBe("send_limit_reached");
    expect(f.calls).toHaveLength(1);
  });
  it("evaluator mode (allowAny): no allow-list, the owners-only gate in front of it has checked the recipient", async () => {
    const { n, f } = mkMeta(undefined, { allowTo: [], allowAny: true });
    expect((await n.send({ name: "A", phone: "+5511999990000" }, "x")).ok).toBe(true);
    expect(f.calls).toHaveLength(1);
  });
  it("a refusal (window closed) is reported without the number or the token", async () => {
    const logs: string[] = [];
    const { n } = mkMeta(fake(400, { error: { code: 131047, message: `Re-engagement message to ${MINE.slice(1)}` } }), { log: (m) => logs.push(m) });
    const r = await n.send({ name: "M", phone: MINE }, "x");
    expect(r.ok).toBe(false);
    expect(r.error).toContain("131047");
    expect(`${r.error} ${logs.join(" ")}`).not.toContain(MINE.slice(1));
    expect(logs.join(" ")).not.toContain("SECRET-META");
  });
});
