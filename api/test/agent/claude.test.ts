import { describe, expect, it } from "vitest";
import { claudeComplete } from "../../src/agent/claude.js";

const req = { system: "s", tools: [{ name: "t", description: "d", input_schema: { type: "object" } }], messages: [{ role: "user" as const, content: "oi" }] };

describe("claudeComplete", () => {
  it("posts the system, the tools and the messages and maps the answer", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify({ content: [{ type: "text", text: "Olá" }], stop_reason: "end_turn" }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await claudeComplete({ apiKey: "k", model: "claude-haiku-5-5", fetchImpl })(req);
    expect(r).toEqual({ content: [{ type: "text", text: "Olá" }], stop_reason: "end_turn" });
    expect(seen[0]!.url).toBe("https://api.anthropic.com/v1/messages");
    const headers = seen[0]!.init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("k");
    expect(headers["anthropic-version"]).toBe("2023-06-01");
    expect(JSON.parse(seen[0]!.init.body as string)).toMatchObject({ model: "claude-haiku-5-5", max_tokens: 600, system: "s", tools: req.tools, messages: req.messages });
  });

  it("throws on an HTTP error", async () => {
    const fetchImpl = (async () => new Response("{}", { status: 529 })) as unknown as typeof fetch;
    await expect(claudeComplete({ apiKey: "k", model: "m", fetchImpl })(req)).rejects.toThrow("llm_http_529");
  });
});
