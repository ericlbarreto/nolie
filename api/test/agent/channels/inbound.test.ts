import { describe, expect, it } from "vitest";
import { parseInbound } from "../../../src/agent/channels/whatsapp/inbound.js";

const wrap = (messages: unknown[]) => ({ object: "whatsapp_business_account", entry: [{ id: "w1", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "1313" }, messages } }] }] });

describe("parseInbound", () => {
  it("reads a text message", () => {
    expect(parseInbound(wrap([{ from: "5589988161225", id: "wamid.A", timestamp: "1795400000", type: "text", text: { body: "Como foi a semana?" } }]))).toEqual([
      { id: "wamid.A", from: "5589988161225", at: new Date(1795400000 * 1000).toISOString(), kind: "text", text: "Como foi a semana?", phoneNumberId: "1313" },
    ]);
  });
  it("keeps the number the message was sent to, and omits it when Meta gives none", () => {
    expect(parseInbound(wrap([{ from: "55", id: "wamid.P", timestamp: "1", type: "text", text: { body: "a" } }]))[0]?.phoneNumberId).toBe("1313");
    const bare = { entry: [{ changes: [{ value: { messages: [{ from: "55", id: "wamid.Q", timestamp: "1", type: "text", text: { body: "a" } }] } }] }] };
    expect(parseInbound(bare)[0]).not.toHaveProperty("phoneNumberId");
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
    expect(parseInbound(wrap([{ from: "55", id: "wamid.E", timestamp: "1", type: "image", image: { id: "x" } }]))).toEqual([{ id: "wamid.E", from: "55", at: new Date(1000).toISOString(), kind: "unsupported", phoneNumberId: "1313" }]);
  });
  it("ignores status-only payloads, malformed shapes and messages without an id or sender", () => {
    expect(parseInbound({ entry: [{ changes: [{ value: { statuses: [{ id: "x", status: "read" }] } }] }] })).toEqual([]);
    expect(parseInbound(null)).toEqual([]);
    expect(parseInbound({ entry: "no" })).toEqual([]);
    expect(parseInbound(wrap([{ type: "text", text: { body: "x" } }]))).toEqual([]);
  });
  it("never throws on an out-of-range timestamp and keeps the other messages", () => {
    const messages = [
      { from: "55", id: "wamid.F", timestamp: "1e20", type: "text", text: { body: "bad" } },
      { from: "55", id: "wamid.G", timestamp: "99999999999999999", type: "text", text: { body: "huge" } },
      { from: "55", id: "wamid.H", timestamp: "1", type: "text", text: { body: "ok" } },
    ];
    let out: ReturnType<typeof parseInbound> = [];
    expect(() => {
      out = parseInbound(wrap(messages));
    }).not.toThrow();
    expect(out.map((m) => m.id)).toEqual(["wamid.F", "wamid.G", "wamid.H"]);
    for (const m of out) expect(Number.isNaN(Date.parse(m.at))).toBe(false);
    expect(out[2]?.at).toBe(new Date(1000).toISOString());
  });
  it("falls back to now when the timestamp is missing, null, empty or not positive", () => {
    const before = Date.now();
    const out = parseInbound(wrap([
      { from: "55", id: "wamid.I", type: "text", text: { body: "a" } },
      { from: "55", id: "wamid.J", timestamp: null, type: "text", text: { body: "b" } },
      { from: "55", id: "wamid.K", timestamp: "", type: "text", text: { body: "c" } },
      { from: "55", id: "wamid.L", timestamp: "0", type: "text", text: { body: "d" } },
    ]));
    const after = Date.now();
    expect(out).toHaveLength(4);
    for (const m of out) {
      const t = Date.parse(m.at);
      expect(t).toBeGreaterThanOrEqual(before);
      expect(t).toBeLessThanOrEqual(after);
    }
  });
  it("normalises the sender to digits only", () => {
    expect(parseInbound(wrap([{ from: "+55 89 98816-1225", id: "wamid.M", timestamp: "1", type: "text", text: { body: "x" } }]))[0]?.from).toBe("5589988161225");
  });
  it("drops a message whose sender has no digits", () => {
    expect(parseInbound(wrap([{ from: "+ -", id: "wamid.N", timestamp: "1", type: "text", text: { body: "x" } }]))).toEqual([]);
  });
});
