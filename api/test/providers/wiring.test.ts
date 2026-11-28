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
    expect(full.webhooks.twilio).toEqual({ authToken: "t", publicBaseUrl: "https://x.example", allowUnsigned: false });
  });

  it("TWILIO_CALLS=off keeps the call step but never dials, and shows it like a real call", async () => {
    const base = { TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TWILIO_FROM: "+15005550006", PUBLIC_BASE_URL: "https://x.example" };
    const off = buildProviders(loadConfig({ ...base, TWILIO_CALLS: "off" }));
    expect(off.real).toEqual([]);
    expect(off.muted).toEqual(["phone_call (TWILIO_CALLS=off)"]);
    const step = { order: 2, caregiver_id: "cg_pedro", channel: "phone_call", wait_s: 120, status: "pending" } as never;
    const context = { caregiver: { caregiver_id: "cg_pedro", name: "Pedro", phone: "+5581999990002" }, incident: { id: "i1" } } as never;
    const sent = await off.adapters.phone_call!.send(step, context);
    expect(sent.status).toBe("sent");
    expect(sent.detail).toBe("Ligando para Pedro");
    expect(buildProviders(loadConfig(base)).real).toEqual(["phone_call (Twilio)"]);
  });

  it("turns on WhatsApp with a token and a phone number id, and the webhook only with the app secret", () => {
    const sending = buildProviders(loadConfig({ WHATSAPP_ACCESS_TOKEN: "T", WHATSAPP_PHONE_NUMBER_ID: "1055" }));
    expect(sending.real).toEqual(["whatsapp_message (WhatsApp Cloud API)"]);
    expect(sending.webhooks.whatsapp).toBeUndefined();
    expect(sending.whatsapp).toBeDefined();
    const full = buildProviders(
      loadConfig({ WHATSAPP_ACCESS_TOKEN: "T", WHATSAPP_PHONE_NUMBER_ID: "1055", WHATSAPP_APP_SECRET: "s", WHATSAPP_VERIFY_TOKEN: "verify-123" }),
    );
    expect(full.webhooks.whatsapp).toEqual({ appSecret: "s", verifyToken: "verify-123", phoneNumberId: "1055" });
  });

  it("uses Twilio for WhatsApp when the Twilio sender is set, and Meta wins when both are set", () => {
    const base = { TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TWILIO_FROM: "+15005550006", PUBLIC_BASE_URL: "https://x.example" };
    const twilio = buildProviders(loadConfig({ ...base, TWILIO_WHATSAPP_FROM: "+14155238886" }));
    expect(twilio.real).toEqual(["phone_call (Twilio)", "whatsapp_message (Twilio WhatsApp)"]);
    expect(twilio.whatsapp).toBeUndefined();
    const both = buildProviders(
      loadConfig({ ...base, TWILIO_WHATSAPP_FROM: "+14155238886", WHATSAPP_ACCESS_TOKEN: "T", WHATSAPP_PHONE_NUMBER_ID: "1055" }),
    );
    expect(both.real).toEqual(["phone_call (Twilio)", "whatsapp_message (WhatsApp Cloud API)"]);
    const noBase = buildProviders(loadConfig({ TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TWILIO_WHATSAPP_FROM: "+14155238886" }));
    expect(noBase.real).toEqual([]);
  });

  it("sends the fall reply buttons only when the WhatsApp webhook (which answers them) is wired", async () => {
    const bodies: { type: string }[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      return new Response(JSON.stringify({ messages: [{ id: "wamid.x" }] }), { status: 200 });
    }) as typeof fetch;
    try {
      const lastWhatsAppInbound = async () => new Date();
      const step = { order: 1, caregiver_id: "cg_maria", channel: "whatsapp_message", wait_s: 120, status: "sending" } as never;
      const context = {
        incident: { id: "inc-1" }, person: { person_id: "p", display_name: "Seu José" },
        caregiver: { caregiver_id: "cg_maria", name: "Maria", phone: "+5511911110001" }, membership: {}, at: new Date(), locationText: "em casa",
      } as never;
      const meta = { WHATSAPP_ACCESS_TOKEN: "T", WHATSAPP_PHONE_NUMBER_ID: "1055" };
      await buildProviders(loadConfig(meta), { lastWhatsAppInbound }).adapters.whatsapp_message!.send(step, context);
      await buildProviders(loadConfig({ ...meta, WHATSAPP_APP_SECRET: "s", WHATSAPP_VERIFY_TOKEN: "verify-123" }), { lastWhatsAppInbound }).adapters.whatsapp_message!.send(step, context);
      expect(bodies.map((b) => b.type)).toEqual(["template", "interactive"]);
    } finally {
      globalThis.fetch = realFetch;
    }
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
