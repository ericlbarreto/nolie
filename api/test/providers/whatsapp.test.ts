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
  it("sends a template with the parameters and the callback data (the 24 h window is closed)", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const impl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return calls.length === 1
        ? new Response(JSON.stringify({ error: { code: 131047, message: "Re-engagement message" } }), { status: 400 })
        : new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const client = createWhatsAppClient({ accessToken: "T", phoneNumberId: "1055", fetch: impl });
    const adapter = createWhatsAppMessageAdapter({ client, template: "queda_detectada" });
    const result = await adapter.send({ ...step, order: 1, channel: "whatsapp_message" }, context("+55 11 91234-5678"));
    expect(result).toEqual({ status: "sent", provider_ref: "wamid.1", detail: "WhatsApp enviado para Pedro" });
    expect(calls[1]!.url).toBe("https://graph.facebook.com/v21.0/1055/messages");
    expect((calls[1]!.init.headers as Record<string, string>).Authorization).toBe("Bearer T");
    expect(JSON.parse(calls[1]!.init.body as string)).toEqual({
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

  it("sends an interactive message with the three buttons, the alert link and the callback data", async () => {
    const f = sequence({ status: 200, body: { messages: [{ id: "wamid.btn" }] } });
    const client = createWhatsAppClient({ accessToken: "T", phoneNumberId: "1055", fetch: f.impl });
    const adapter = createWhatsAppMessageAdapter({ client, template: "queda_detectada", webPublicUrl: LINK });
    const result = await adapter.send({ ...step, order: 1, channel: "whatsapp_message" }, context("+5511912345678"));
    expect(result).toEqual({ status: "sent", provider_ref: "wamid.btn", detail: "WhatsApp enviado para Pedro" });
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
    const f = sequence({ status: 200, body: { messages: [{ id: "wamid.btn" }] } });
    const client = createWhatsAppClient({ accessToken: "T", phoneNumberId: "1055", fetch: f.impl });
    await createWhatsAppMessageAdapter({ client, template: "t" }).send(step, context("+5511912345678"));
    expect(f.body(0).interactive.body.text).not.toContain("Ver o alerta");
  });

  it("falls back to the approved template when the 24 h window is closed", async () => {
    const f = sequence({ status: 400, body: windowClosed }, { status: 200, body: { messages: [{ id: "wamid.tpl" }] } });
    const client = createWhatsAppClient({ accessToken: "T", phoneNumberId: "1055", fetch: f.impl });
    const result = await createWhatsAppMessageAdapter({ client, template: "queda_detectada", webPublicUrl: LINK }).send(step, context("+5511912345678"));
    expect(result).toEqual({ status: "sent", provider_ref: "wamid.tpl", detail: "WhatsApp enviado para Pedro" });
    expect(f.calls).toHaveLength(2);
    expect(f.body(1)).toMatchObject({ type: "template", template: { name: "queda_detectada" }, biz_opaque_callback_data: "inc-1:2" });
  });

  it("fails on any other refusal, without trying the template", async () => {
    const f = sequence({ status: 400, body: { error: { code: 131030, message: "Recipient not in allowed list" } } });
    const client = createWhatsAppClient({ accessToken: "T", phoneNumberId: "1055", fetch: f.impl });
    const result = await createWhatsAppMessageAdapter({ client, template: "t" }).send(step, context("+5511912345678"));
    expect(result).toEqual({ status: "failed", detail: "WhatsApp recusou a mensagem para Pedro: Recipient not in allowed list" });
    expect(f.calls).toHaveLength(1);
  });
});
