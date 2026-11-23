import type { Offer, PriceProvider, PriceQuery, PriceResult } from "./providers.js";

/**
 * Preco por pesquisa na web (nao existe API publica de preco por farmacia).
 * Regras: a consulta leva SO remedio, dose e cidade; so entra oferta cujo link aparece nos resultados
 * da busca (anti-alucinacao); o resultado e rotulado como "web" com data e pode estar desatualizado.
 */
const HOW = `Responda SOMENTE com JSON valido neste formato, sem texto fora do JSON:
{"offers":[{"store":"nome da loja","price_brl":0.00,"url":"link da pagina onde o preco aparece"}]}
Regras: use apenas precos que voce viu nas paginas encontradas; no maximo 3 ofertas, as mais baratas do mesmo remedio e mesma dose; nao invente preco nem link; se nao achar, devolva {"offers":[]}. Nao sugira outro remedio.`;

const buildPrompt = (q: PriceQuery) =>
  `Pesquise o preco atual para comprar no Brasil (${q.city || "Brasil"}) o medicamento "${q.drug}"${q.dose ? ` ${q.dose}` : ""}, em farmacias online ou comparadores de preco.\n${HOW}`;

const norm = (u: string): string => {
  try {
    const x = new URL(u);
    return `${x.hostname.replace(/^www\./, "")}${x.pathname.replace(/\/$/, "")}`.toLowerCase();
  } catch {
    return u.toLowerCase();
  }
};
const hostOf = (u: string): string => {
  try {
    return new URL(u).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

/** Extrai o JSON de uma resposta de texto (tolera cerca de codigo). */
export function parseOffersJson(text: string): Array<{ store: string; price_brl: number; url: string }> {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return [];
  try {
    const j = JSON.parse(m[0]) as { offers?: Array<{ store?: unknown; price_brl?: unknown; url?: unknown }> };
    return (j.offers ?? [])
      .map((o) => ({ store: String(o.store ?? "").trim(), price_brl: Number(o.price_brl), url: String(o.url ?? "").trim() }))
      .filter((o) => o.store && o.url && Number.isFinite(o.price_brl) && o.price_brl > 0 && o.price_brl < 5000);
  } catch {
    return [];
  }
}

/** Mantem so ofertas cujo link veio dos resultados da busca (mesmo caminho ou mesma pagina). */
export function verifyOffers(offers: Offer[], sourceUrls: string[]): Offer[] {
  const set = sourceUrls.map(norm);
  return offers.filter((o) => {
    const n = norm(o.url);
    return set.some((s) => s === n || s.startsWith(n) || n.startsWith(s));
  });
}

function finish(offers: Offer[], now: Date): PriceResult {
  const best = [...offers].sort((a, b) => a.price_brl - b.price_brl).slice(0, 3);
  if (best.length === 0) throw new Error("no_verified_offers");
  return { offers: best, source: "web", found_at: now.toISOString() };
}

export function anthropicWebPrices(o: { apiKey: string; model: string; now: () => Date; fetchImpl?: typeof fetch; timeoutMs?: number }): PriceProvider {
  const f = o.fetchImpl ?? fetch;
  return {
    async search(q) {
      const res = await f("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": o.apiKey, "anthropic-version": "2023-06-01" },
        signal: AbortSignal.timeout(o.timeoutMs ?? 45000),
        body: JSON.stringify({
          model: o.model,
          max_tokens: 2048,
          tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 4, user_location: { type: "approximate", country: "BR", city: q.city || undefined, timezone: "America/Sao_Paulo" } }],
          messages: [{ role: "user", content: buildPrompt(q) }],
        }),
      });
      if (!res.ok) throw new Error(`price_anthropic_http_${res.status}`);
      const data = (await res.json()) as { content?: Array<{ type: string; text?: string; citations?: Array<{ url?: string }>; content?: unknown }> };
      const urls: string[] = [];
      let text = "";
      for (const b of data.content ?? []) {
        if (b.type === "text") {
          text += b.text ?? "";
          for (const c of b.citations ?? []) if (c.url) urls.push(c.url);
        } else if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
          for (const r of b.content as Array<{ url?: string }>) if (r.url) urls.push(r.url);
        }
      }
      return finish(verifyOffers(parseOffersJson(text), urls), o.now());
    },
  };
}

export function geminiWebPrices(o: { apiKey: string; model: string; now: () => Date; fetchImpl?: typeof fetch; timeoutMs?: number }): PriceProvider {
  const f = o.fetchImpl ?? fetch;
  return {
    async search(q) {
      const res = await f(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(o.model)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": o.apiKey },
        signal: AbortSignal.timeout(o.timeoutMs ?? 45000),
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: buildPrompt(q) }] }], tools: [{ google_search: {} }] }),
      });
      if (!res.ok) throw new Error(`price_gemini_http_${res.status}`);
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; groundingMetadata?: { groundingChunks?: Array<{ web?: { uri?: string; title?: string } }> } }>;
      };
      const cand = data.candidates?.[0];
      const text = (cand?.content?.parts ?? []).map((p) => p.text ?? "").join("");
      // Os links de grounding do Gemini sao redirecionadores; o titulo traz o dominio da fonte.
      const domains = (cand?.groundingMetadata?.groundingChunks ?? []).map((c) => (c.web?.title ?? "").toLowerCase()).filter(Boolean);
      const offers = parseOffersJson(text).filter((x) => {
        const h = hostOf(x.url);
        return h && domains.some((d) => d.includes(h) || h.includes(d));
      });
      return finish(offers, o.now());
    },
  };
}

/** Tenta em ordem; se todos falharem, propaga o ultimo erro (a acao fica "failed" e a mensagem avisa). */
export function firstWorking(providers: PriceProvider[]): PriceProvider {
  return {
    async search(q) {
      let last: unknown = new Error("no_price_provider");
      for (const p of providers) {
        try {
          return await p.search(q);
        } catch (e) {
          last = e;
        }
      }
      throw last;
    },
  };
}
