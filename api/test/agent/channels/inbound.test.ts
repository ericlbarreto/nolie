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
