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
  it("sends a template with the parameters and the callback data when the 24 h window is not known to be open", async () => {
    const { impl, calls } = fakeFetch(200, { messages: [{ id: "wamid.1" }] });
    const client = createWhatsAppClient({ accessToken: "T", phoneNumberId: "1055", fetch: impl });
    const adapter = createWhatsAppMessageAdapter({ client, template: "queda_detectada" });
    const result = await adapter.send({ ...step, order: 1, channel: "whatsapp_message" }, context("+55 11 91234-5678"));
    expect(result).toEqual({ status: "sent", provider_ref: "wamid.1", detail: "WhatsApp enviado para Pedro" });
    expect(calls).toHaveLength(1);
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

describe("fall alert with reply buttons", () => {
  const LINK = "https://nolie.example";
  const NOW = new Date("2026-11-19T15:30:00.000Z");
  const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
  const windowClosed = {
    error: { code: 131047, message: "Re-engagement message", error_data: { details: "More than 24 hours have passed since the recipient last replied" } },
  };

  function sequence(...responses: { status: number; body: unknown }[]) {
    const calls: { url: string; init: RequestInit }[] = [];
    const impl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const next = responses[Math.min(calls.length - 1, responses.length - 1)]!;
      return new Response(JSON.stringify(next.body), { status: next.status });
    }) as unknown as typeof fetch;
    return { impl, calls, body: (i: number) => JSON.parse(calls[i]!.init.body as string) };
  }
  const ok = (id: string) => ({ status: 200, body: { messages: [{ id }] } });
  const keys: string[] = [];
  const adapterWith = (impl: typeof fetch, last: Date | undefined, extra: { webPublicUrl?: string } = {}) =>
    createWhatsAppMessageAdapter({
      client: createWhatsAppClient({ accessToken: "T", phoneNumberId: "1055", fetch: impl }),
      template: "queda_detectada",
      lastInboundAt: async (key) => { keys.push(key); return last; },
      now: () => NOW,
      ...extra,
    });

  it("sends an interactive message with the three buttons, the alert link and the callback data when the caregiver wrote in the last 24 h", async () => {
    const f = sequence(ok("wamid.btn"));
    const result = await adapterWith(f.impl, hoursAgo(1), { webPublicUrl: LINK }).send({ ...step, order: 1, channel: "whatsapp_message" }, context("+5511912345678"));
    expect(result).toEqual({ status: "sent", provider_ref: "wamid.btn", detail: "WhatsApp enviado para Pedro" });
    expect(keys.at(-1)).toBe("551112345678"); // phoneKey: the ninth digit dropped
    expect(f.calls).toHaveLength(1);
    const body = f.body(0);
    expect(body).toMatchObject({ messaging_product: "whatsapp", to: "5511912345678", type: "interactive", biz_opaque_callback_data: "inc-1:1" });
    expect(body.interactive.type).toBe("button");
    expect(body.interactive.body.text).toContain("Seu José");
    expect(body.interactive.body.text).toContain("na sala");
    expect(body.interactive.body.text).toContain("12:30");
    expect(body.interactive.body.text).toContain("Ver o alerta: https://nolie.example/alerta/inc-1");
    expect(body.interactive.action.buttons).toEqual([
      { type: "reply", reply: { id: "fall:inc-1:going", title: "Estou indo" } },
      { type: "reply", reply: { id: "fall:inc-1:false_alarm", title: "Alarme falso" } },
      { type: "reply", reply: { id: "fall:inc-1:resolved", title: "Já foi resolvido" } },
    ]);
    for (const b of body.interactive.action.buttons) expect(b.reply.title.length).toBeLessThanOrEqual(20);
  });

  it("leaves the link line out without WEB_PUBLIC_URL", async () => {
    const f = sequence(ok("wamid.btn"));
    await adapterWith(f.impl, hoursAgo(1)).send(step, context("+5511912345678"));
    expect(f.body(0).interactive.body.text).not.toContain("Ver o alerta");
  });

  it("sends the template directly when the caregiver never wrote, or wrote more than 23 h 30 ago", async () => {
    for (const last of [undefined, hoursAgo(23.75), hoursAgo(30)]) {
      const f = sequence(ok("wamid.tpl"));
      const result = await adapterWith(f.impl, last, { webPublicUrl: LINK }).send(step, context("+5511912345678"));
      expect(result).toMatchObject({ status: "sent", provider_ref: "wamid.tpl" });
      expect(f.calls).toHaveLength(1);
      expect(f.body(0)).toMatchObject({ type: "template", template: { name: "queda_detectada" }, biz_opaque_callback_data: "inc-1:2" });
    }
  });

  it("still falls back to the template when Meta refuses the buttons at once for the closed window", async () => {
    const f = sequence({ status: 400, body: windowClosed }, ok("wamid.tpl"));
    const result = await adapterWith(f.impl, hoursAgo(1), { webPublicUrl: LINK }).send(step, context("+5511912345678"));
    expect(result).toEqual({ status: "sent", provider_ref: "wamid.tpl", detail: "WhatsApp enviado para Pedro" });
    expect(f.calls).toHaveLength(2);
    expect(f.body(1)).toMatchObject({ type: "template", template: { name: "queda_detectada" }, biz_opaque_callback_data: "inc-1:2" });
  });

  it("fails on any other refusal, without trying the template", async () => {
    const f = sequence({ status: 400, body: { error: { code: 131030, message: "Recipient not in allowed list" } } });
    const result = await adapterWith(f.impl, hoursAgo(1)).send(step, context("+5511912345678"));
    expect(result).toEqual({ status: "failed", detail: "WhatsApp recusou a mensagem para Pedro: Recipient not in allowed list" });
    expect(f.calls).toHaveLength(1);
  });

  it("never cuts the alert link: a long place is trimmed instead", async () => {
    const f = sequence(ok("wamid.btn"));
    const long = { ...context("+5511912345678"), locationText: "perto de ".repeat(200) };
    await adapterWith(f.impl, hoursAgo(1), { webPublicUrl: LINK }).send(step, long);
    const text: string = f.body(0).interactive.body.text;
    expect(text.length).toBeLessThanOrEqual(1024);
    expect(text.endsWith("Ver o alerta: https://nolie.example/alerta/inc-1")).toBe(true);
    expect(text).toContain("Seu José");
    expect(text).toContain("12:30");
  });

  it("sends the template when the window lookup fails, and logs it", async () => {
    const f = sequence(ok("wamid.tpl"));
    const logs: string[] = [];
    const adapter = createWhatsAppMessageAdapter({
      client: createWhatsAppClient({ accessToken: "T", phoneNumberId: "1055", fetch: f.impl }),
      template: "queda_detectada",
      lastInboundAt: async () => { throw new Error("db down"); },
      now: () => NOW,
      log: (m) => logs.push(m),
    });
    const result = await adapter.send(step, context("+5511912345678"));
    expect(result).toMatchObject({ status: "sent", provider_ref: "wamid.tpl" });
    expect(f.body(0).type).toBe("template");
    expect(logs).toHaveLength(1);
    expect(logs[0]).not.toContain("5511912345678");
  });

  it("resends as the template for the safety net of a late window refusal", async () => {
    const f = sequence(ok("wamid.tpl2"));
    const result = await adapterWith(f.impl, hoursAgo(1)).resendOutsideWindow!(step, context("+5511912345678"));
    expect(result).toMatchObject({ status: "sent", provider_ref: "wamid.tpl2" });
    expect(f.body(0)).toMatchObject({ type: "template", biz_opaque_callback_data: "inc-1:2" });
  });
});
