import { describe, expect, it } from "vitest";
import {
  buildWhatsAppText,
  createTwilioWhatsAppAdapter,
  toWhatsAppAddress,
} from "../../src/alerts/escalation/providers/twilio-whatsapp.js";
import type { IncidentContext } from "../../src/alerts/escalation/types.js";
import type { EscalationStep, Incident } from "../../src/db/types.js";

const step: EscalationStep = { order: 1, caregiver_id: "cg_maria", channel: "whatsapp_message", wait_s: 60, status: "sending" };
const context = (phone: string, locationLink?: string): IncidentContext => ({
  incident: { id: "inc-1" } as Incident,
  person: { person_id: "p", display_name: "Seu José" },
  caregiver: { caregiver_id: "cg_maria", name: "Maria", phone },
  membership: {} as IncidentContext["membership"],
  at: new Date("2026-11-19T15:30:00.000Z"), // 12:30 in Brasília
  locationText: "na sala",
  locationLink,
});

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("Twilio WhatsApp adapter", () => {
  const config = {
    accountSid: "AC123",
    authToken: "tok",
    from: "whatsapp:+14155238886",
    publicBaseUrl: "https://nolie.example/",
  };

  it("sends the alert as a WhatsApp message with a status callback", async () => {
    const { impl, calls } = fakeFetch(201, { sid: "SM999" });
    const adapter = createTwilioWhatsAppAdapter({ ...config, fetch: impl });
    const result = await adapter.send(step, context("+55 89 98816-1225"));
    expect(result).toEqual({ status: "sent", provider_ref: "SM999", detail: "WhatsApp enviado para Maria" });
    expect(adapter.channel).toBe("whatsapp_message");
    expect(calls[0]!.url).toBe("https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Basic ${Buffer.from("AC123:tok").toString("base64")}`);
    const body = new URLSearchParams(calls[0]!.init.body as URLSearchParams);
    expect(body.get("To")).toBe("whatsapp:+5589988161225");
    expect(body.get("From")).toBe("whatsapp:+14155238886");
    expect(body.get("Body")).toContain("Seu José pode ter caído, na sala");
    expect(body.get("Body")).toContain("12:30");
    expect(body.get("StatusCallback")).toBe("https://nolie.example/api/webhooks/twilio/whatsapp/status?incident=inc-1&order=1");
  });

  it("puts the map link in the text when there is one", () => {
    const text = buildWhatsAppText({
      personName: "Seu José",
      locationText: "na sala",
      locationLink: "https://maps.example/?q=1,2",
      time: "12:30",
    });
    expect(text).toContain("https://maps.example/?q=1,2");
  });

  it("fails with a readable detail when Twilio refuses", async () => {
    const { impl } = fakeFetch(400, { message: "Unverified recipient" });
    const result = await createTwilioWhatsAppAdapter({ ...config, fetch: impl }).send(step, context("+5589988161225"));
    expect(result).toEqual({ status: "failed", detail: "Twilio recusou o WhatsApp para Maria: Unverified recipient" });
  });

  it("fails without calling Twilio when the phone is not international", async () => {
    const { impl, calls } = fakeFetch(201, {});
    const result = await createTwilioWhatsAppAdapter({ ...config, fetch: impl }).send(step, context("89 98816-1225"));
    expect(result.status).toBe("failed");
    expect(calls).toHaveLength(0);
  });

  it("fails when the network fails", async () => {
    const broken = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    const result = await createTwilioWhatsAppAdapter({ ...config, fetch: broken }).send(step, context("+5589988161225"));
    expect(result).toMatchObject({ status: "failed" });
  });

  it("accepts the sender with or without the whatsapp: prefix", () => {
    expect(toWhatsAppAddress("+14155238886")).toBe("whatsapp:+14155238886");
    expect(toWhatsAppAddress("whatsapp:+14155238886")).toBe("whatsapp:+14155238886");
  });
});
