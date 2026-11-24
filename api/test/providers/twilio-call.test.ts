import { describe, expect, it } from "vitest";
import { buildCallTwiml, createTwilioCallAdapter } from "../../src/alerts/escalation/providers/twilio-call.js";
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

describe("Twilio call adapter", () => {
  const config = { accountSid: "AC123", authToken: "tok", from: "+15005550006", publicBaseUrl: "https://nolie.example/" };

  it("places the call with the script and the callbacks", async () => {
    const { impl, calls } = fakeFetch(201, { sid: "CA999" });
    const adapter = createTwilioCallAdapter({ ...config, fetch: impl });
    const result = await adapter.send(step, context("+55 11 91234-5678"));
    expect(result).toEqual({ status: "sent", provider_ref: "CA999", detail: "Ligando para Pedro" });
    expect(calls[0]!.url).toBe("https://api.twilio.com/2010-04-01/Accounts/AC123/Calls.json");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Basic ${Buffer.from("AC123:tok").toString("base64")}`);
    const body = new URLSearchParams(calls[0]!.init.body as URLSearchParams);
    expect(body.get("To")).toBe("+5511912345678");
    expect(body.get("From")).toBe("+15005550006");
    expect(body.get("Twiml")).toBeNull(); // trial accounts refuse inline TwiML: Twilio fetches the script instead
    const url = new URL(body.get("Url")!);
    expect(url.origin + url.pathname).toBe("https://nolie.example/api/webhooks/twilio/voice/twiml");
    expect(url.searchParams.get("incident")).toBe("inc-1");
    expect(url.searchParams.get("order")).toBe("2");
    expect(url.searchParams.get("name")).toBe("Seu José");
    expect(url.searchParams.get("loc")).toBe("na sala");
    for (const refused of ["Method", "StatusCallbackMethod", "StatusCallbackEvent"]) expect(body.has(refused)).toBe(false); // trial
    expect(body.get("StatusCallback")).toBe("https://nolie.example/api/webhooks/twilio/voice/status?incident=inc-1&order=2");
  });

  it("fails with a readable detail when Twilio refuses", async () => {
    const { impl } = fakeFetch(400, { message: "The number is unverified" });
    const result = await createTwilioCallAdapter({ ...config, fetch: impl }).send(step, context("+5511912345678"));
    expect(result).toEqual({ status: "failed", detail: "Twilio recusou a ligação: The number is unverified" });
  });

  it("fails without calling Twilio when the phone is not international", async () => {
    const { impl, calls } = fakeFetch(201, {});
    const result = await createTwilioCallAdapter({ ...config, fetch: impl }).send(step, context("11 91234-5678"));
    expect(result.status).toBe("failed");
    expect(calls).toHaveLength(0);
  });

  it("fails when the network fails", async () => {
    const broken = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    const result = await createTwilioCallAdapter({ ...config, fetch: broken }).send(step, context("+5511912345678"));
    expect(result).toMatchObject({ status: "failed" });
  });

  it("escapes what goes into the script", () => {
    const xml = buildCallTwiml({ personName: "A & B <c>", locationText: "x", gatherUrl: "https://x/?a=1&b=2" });
    expect(xml).toContain("A &amp; B &lt;c&gt;");
    expect(xml).toContain('action="https://x/?a=1&amp;b=2"');
  });
});
