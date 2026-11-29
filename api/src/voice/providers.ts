/**
 * Adaptadores externos atras de interfaces pequenas. Trocar de provedor = trocar a implementacao.
 * Estado honesto: so as versoes "demo/mock" foram testadas. O adaptador OpenAI nao foi chamado (sem chave).
 */

// ---------- Transcricao (STT) ----------
export interface Transcriber {
  /** mime: tipo do audio enviado (audio/wav, audio/webm...). hints: vocabulario (remedios do cadastro). */
  transcribe(audio: Buffer, opts: { hints: string[]; mime?: string; mockText?: string }): Promise<string>;
}

export const mockTranscriber: Transcriber = {
  async transcribe(_wav, opts) {
    return opts.mockText ?? "";
  },
};

export function openaiTranscriber(o: { apiKey: string; model?: string; fetchImpl?: typeof fetch }): Transcriber {
  const f = o.fetchImpl ?? fetch;
  return {
    async transcribe(wav, { hints }) {
      const fd = new FormData();
      fd.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "janela.wav");
      fd.append("model", o.model ?? "gpt-4o-transcribe");
      fd.append("language", "pt");
      if (hints.length) fd.append("prompt", `Vocabulario: ${hints.join(", ")}.`);
      const res = await f("https://api.openai.com/v1/audio/transcriptions", {
        method: "POST",
        headers: { authorization: `Bearer ${o.apiKey}` },
        body: fd,
      });
      if (!res.ok) throw new Error(`stt_http_${res.status}`);
      const data = (await res.json()) as { text?: string };
      return (data.text ?? "").trim();
    },
  };
}

/** Deepgram (pre-gravado). Tenta com termos-chave dos remedios; se a API recusar, repete sem eles. */
export function deepgramTranscriber(o: { apiKey: string; model?: string; fetchImpl?: typeof fetch }): Transcriber {
  const f = o.fetchImpl ?? fetch;
  const model = o.model ?? "nova-3";
  return {
    async transcribe(audio, { hints, mime }) {
      const call = async (withTerms: boolean) => {
        // sem smart_format: ele troca "quinta" por "5º" e "tres" por "3"; queremos as palavras como foram ditas
        const q = new URLSearchParams({ model, language: "pt-BR", punctuate: "true" });
        if (withTerms) for (const h of hints.slice(0, 30)) q.append("keyterm", h);
        return f(`https://api.deepgram.com/v1/listen?${q.toString()}`, {
          method: "POST",
          headers: { authorization: `Token ${o.apiKey}`, "content-type": mime ?? "audio/wav" },
          body: new Uint8Array(audio),
        });
      };
      let res = await call(hints.length > 0);
      if (res.status === 400 && hints.length > 0) res = await call(false);
      if (!res.ok) throw new Error(`stt_deepgram_http_${res.status}`);
      const data = (await res.json()) as { results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string }> }> } };
      return (data.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "").trim();
    },
  };
}

/** ElevenLabs Scribe (speech-to-text). */
export function elevenlabsTranscriber(o: { apiKey: string; model?: string; fetchImpl?: typeof fetch }): Transcriber {
  const f = o.fetchImpl ?? fetch;
  return {
    async transcribe(audio, { mime }) {
      const fd = new FormData();
      fd.append("file", new Blob([new Uint8Array(audio)], { type: mime ?? "audio/wav" }), "janela");
      fd.append("model_id", o.model ?? "scribe_v1");
      fd.append("language_code", "por");
      fd.append("tag_audio_events", "false");
      const res = await f("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": o.apiKey }, body: fd });
      if (!res.ok) throw new Error(`stt_elevenlabs_http_${res.status}`);
      const data = (await res.json()) as { text?: string };
      return (data.text ?? "").trim();
    },
  };
}

// ---------- Voz sintetica (TTS) ----------
export interface Speaker {
  speak(text: string, format?: "mp3" | "pcm16k"): Promise<Buffer>;
}
export function elevenlabsSpeaker(o: { apiKey: string; voiceId: string; fetchImpl?: typeof fetch }): Speaker {
  const f = o.fetchImpl ?? fetch;
  return {
    async speak(text, format = "mp3") {
      const out = format === "pcm16k" ? "pcm_16000" : "mp3_44100_128";
      const res = await f(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(o.voiceId)}?output_format=${out}`, {
        method: "POST",
        headers: { "xi-api-key": o.apiKey, "content-type": "application/json" },
        body: JSON.stringify({ text, model_id: "eleven_multilingual_v2" }),
      });
      if (!res.ok) throw new Error(`tts_http_${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
  };
}

// ---------- Notificacao (WhatsApp) ----------
export interface Notifier {
  /** `ctx.elderId`: the elder the message is about (evaluator mode sends only to that elder's verified owner). */
  send(to: { name: string; phone: string }, text: string, ctx?: { elderId: string }): Promise<{ ok: boolean; id?: string; error?: string }>;
}

/** Nao envia nada de verdade: a mensagem fica registrada no outbox (previa para o front/demo). */
export const mockNotifier: Notifier = {
  async send() {
    return { ok: true, id: "mock" };
  },
};

// ---------- Precos ----------
export interface Offer {
  store: string;
  price_brl: number;
  url: string;
}
export interface PriceResult {
  offers: Offer[];
  /** demo_recorded = resultado gravado para demonstracao; web = pesquisa ao vivo. */
  source: "demo_recorded" | "web";
  found_at: string;
}
/** Privacidade: a consulta de preco recebe SO remedio, dose e cidade. Nunca nome do idoso. */
export interface PriceQuery {
  drug: string;
  dose?: string | null;
  city: string;
}
export interface PriceProvider {
  search(q: PriceQuery): Promise<PriceResult>;
}

export function demoPrices(now: () => Date): PriceProvider {
  return {
    async search(q) {
      const slug = encodeURIComponent(`${q.drug} ${q.dose ?? ""}`.trim());
      return {
        source: "demo_recorded",
        found_at: now().toISOString(),
        offers: [
          { store: "Drogaria Exemplo A", price_brl: 18.9, url: `https://exemplo.invalid/a?q=${slug}` },
          { store: "Drogaria Exemplo B", price_brl: 21.5, url: `https://exemplo.invalid/b?q=${slug}` },
          { store: "Farmácia Exemplo C", price_brl: 24.0, url: `https://exemplo.invalid/c?q=${slug}` },
        ],
      };
    },
  };
}

// ---------- Farmacias perto ----------
export interface Pharmacy {
  name: string;
  address: string;
  distance_m: number;
  phone?: string;
  opening_hours?: string;
  /** Link para tracar a rota no mapa (so se houver coordenadas). */
  route_url?: string;
  /** Where the pharmacy is, so the panel can pin it on a map. */
  lat?: number;
  lon?: number;
}
export interface PharmacyProvider {
  nearby(q: { address: string; city: string }): Promise<{ pharmacies: Pharmacy[]; source: "demo_recorded" | "osm"; origin?: string; home?: { lat: number; lon: number } }>;
}
export const demoPharmacies: PharmacyProvider = {
  async nearby() {
    return {
      source: "demo_recorded",
      // A made-up home and three made-up pharmacies around it (synthetic data, as everywhere in the demo).
      home: { lat: -8.0476, lon: -34.877 },
      pharmacies: [
        { name: "Drogaria da Vila (exemplo)", address: "Rua das Acácias, 200", distance_m: 400, lat: -8.0449, lon: -34.8791 },
        { name: "Farmácia Central (exemplo)", address: "Av. Central, 55", distance_m: 700, lat: -8.0511, lon: -34.8722 },
        { name: "Droga Popular (exemplo)", address: "Rua Verde, 12", distance_m: 950, lat: -8.0402, lon: -34.8724 },
      ],
    };
  },
};
