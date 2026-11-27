import type { Complete, ContentBlock } from "./loop.js";

/** The model through the Anthropic Messages API (tool use). Network only here; tests inject `fetchImpl`. */
export function claudeComplete(o: { apiKey: string; model: string; timeoutMs?: number; maxTokens?: number; fetchImpl?: typeof fetch }): Complete {
  const f = o.fetchImpl ?? fetch;
  return async (req) => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), o.timeoutMs ?? 15_000);
    try {
      const res = await f("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal: ac.signal,
        headers: { "content-type": "application/json", "x-api-key": o.apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: o.model, max_tokens: o.maxTokens ?? 600, system: req.system, tools: req.tools, messages: req.messages }),
      });
      if (!res.ok) throw new Error(`llm_http_${res.status}`);
      const data = (await res.json()) as { content?: ContentBlock[]; stop_reason?: string };
      return { content: data.content ?? [], stop_reason: data.stop_reason ?? "end_turn" };
    } finally {
      clearTimeout(timer);
    }
  };
}
