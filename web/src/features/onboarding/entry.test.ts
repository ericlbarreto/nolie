import { describe, expect, it } from "vitest";
import {
  agentChatLink,
  comecarRedirect,
  entrarPlan,
  isEmbeddedBrowser,
  prontoRedirect,
  pulseiraEntry,
  pulseiraLink,
  qrTarget,
  sameCode,
  withoutCode,
} from "./entry";

const CODE = "7K3M9Q2R8T4V6X1Z0A5B3C7D9E";

describe("comecarRedirect", () => {
  it("sends mode \"0\" to the Painel: there is no signup there", () => {
    expect(comecarRedirect(false)).toBe("/painel");
  });
  it("keeps the signup in evaluator mode", () => {
    expect(comecarRedirect(true)).toBeNull();
  });
});

describe("prontoRedirect", () => {
  it("sends mode \"0\" to the Painel", () => {
    expect(prontoRedirect(false, false)).toBe("/painel");
    expect(prontoRedirect(false, true)).toBe("/painel");
  });
  it("needs a session in evaluator mode", () => {
    expect(prontoRedirect(true, false)).toBe("/comecar");
    expect(prontoRedirect(true, true)).toBeNull();
  });
});

describe("entrarPlan", () => {
  it("sends mode \"0\" to the Painel, whatever the link carries", () => {
    expect(entrarPlan(false, CODE)).toEqual({ kind: "go", to: "/painel" });
    expect(entrarPlan(false, undefined)).toEqual({ kind: "go", to: "/painel" });
  });
  it("without a code there is nothing to restore: the signup", () => {
    expect(entrarPlan(true, undefined)).toEqual({ kind: "go", to: "/comecar" });
    expect(entrarPlan(true, "  ")).toEqual({ kind: "go", to: "/comecar" });
  });
  it("exchanges the code of the link", () => {
    expect(entrarPlan(true, ` ${CODE} `)).toEqual({ kind: "exchange", code: CODE });
  });
});

describe("pulseiraEntry", () => {
  const base = { hasApi: true, required: true, code: CODE, savedCode: undefined, embedded: false };

  it("mode \"0\" mounts the wristband as today, even with a stray ?c=", () => {
    expect(pulseiraEntry({ ...base, required: false })).toEqual({ kind: "mount" });
    expect(pulseiraEntry({ ...base, required: false, code: undefined })).toEqual({ kind: "mount" });
    expect(pulseiraEntry({ ...base, required: false, embedded: true })).toEqual({ kind: "mount" });
  });

  it("the local demo (no API) ignores the code", () => {
    expect(pulseiraEntry({ ...base, hasApi: false })).toEqual({ kind: "mount" });
  });

  it("without a code it mounts (the page then picks live or no-session)", () => {
    expect(pulseiraEntry({ ...base, code: undefined })).toEqual({ kind: "mount" });
    expect(pulseiraEntry({ ...base, code: "" })).toEqual({ kind: "mount" });
  });

  it("exchanges a new code in a real browser", () => {
    expect(pulseiraEntry(base)).toEqual({ kind: "exchange", code: CODE });
    expect(pulseiraEntry({ ...base, savedCode: "OTHERCODE" })).toEqual({ kind: "exchange", code: CODE });
  });

  it("only strips the code this browser already holds", () => {
    expect(pulseiraEntry({ ...base, savedCode: CODE })).toEqual({ kind: "strip" });
    expect(pulseiraEntry({ ...base, savedCode: CODE.toLowerCase() })).toEqual({ kind: "strip" });
  });

  it("never consumes the code inside an app's browser", () => {
    expect(pulseiraEntry({ ...base, embedded: true })).toEqual({ kind: "embedded" });
    expect(pulseiraEntry({ ...base, embedded: true, savedCode: CODE })).toEqual({ kind: "embedded" });
  });
});

describe("sameCode", () => {
  it("forgives case, spaces and dashes", () => {
    expect(sameCode("abcd-efgh", "ABCD EFGH")).toBe(true);
    expect(sameCode("ABCD", "ABCE")).toBe(false);
    expect(sameCode(undefined, "ABCD")).toBe(false);
  });
});

describe("withoutCode", () => {
  it("drops only c and keeps the rest of the query", () => {
    expect(withoutCode(`?c=${CODE}`)).toBe("");
    expect(withoutCode(`?debug=1&c=${CODE}`)).toBe("?debug=1");
    expect(withoutCode("?debug=1")).toBe("?debug=1");
    expect(withoutCode("")).toBe("");
  });
});

describe("pulseiraLink", () => {
  it("is the wristband page with the code", () => {
    expect(pulseiraLink("https://nolie.app", CODE)).toBe(`https://nolie.app/pulseira?c=${CODE}`);
    expect(pulseiraLink("https://nolie.app/", CODE)).toBe(`https://nolie.app/pulseira?c=${CODE}`);
  });
});

describe("qrTarget", () => {
  const session = { accessCode: CODE };
  it("mode \"0\" points to the plain wristband page, as today", () => {
    expect(qrTarget("https://x.test", { required: false, session: null })).toBe("https://x.test/pulseira");
  });
  it("carries the evaluator's code when there is a session", () => {
    expect(qrTarget("https://x.test", { required: true, session })).toBe(`https://x.test/pulseira?c=${CODE}`);
  });
  it("without a session in evaluator mode there is nothing to pair", () => {
    expect(qrTarget("https://x.test", { required: true, session: null })).toBe("https://x.test/pulseira");
  });
});

describe("agentChatLink", () => {
  it("opens WhatsApp on Nolie's number with Oi typed", () => {
    expect(agentChatLink("+55 11 99999-0000")).toBe("https://wa.me/5511999990000?text=Oi");
    expect(agentChatLink("5511999990000")).toBe("https://wa.me/5511999990000?text=Oi");
  });
  it("is absent without a number", () => {
    expect(agentChatLink(null)).toBeUndefined();
    expect(agentChatLink(undefined)).toBeUndefined();
    expect(agentChatLink("+")).toBeUndefined();
  });
});

describe("isEmbeddedBrowser", () => {
  it("spots the in-app browsers that keep their own storage", () => {
    expect(isEmbeddedBrowser("Mozilla/5.0 (iPhone) Instagram 300.0")).toBe(true);
    expect(isEmbeddedBrowser("Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 WhatsApp/2.24")).toBe(true);
    expect(isEmbeddedBrowser("Mozilla/5.0 (Linux; Android 13; Pixel 7; wv) AppleWebKit/537.36")).toBe(true);
    expect(isEmbeddedBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) WhatsApp")).toBe(true);
  });
  it("lets Safari and Chrome through", () => {
    expect(isEmbeddedBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1")).toBe(false);
    expect(isEmbeddedBrowser("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36")).toBe(false);
  });
});
