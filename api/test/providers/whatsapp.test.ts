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
