import type { VoiceConfig } from "../../../voice/config.js";
import { deepgramTranscriber, elevenlabsTranscriber, mockTranscriber, openaiTranscriber, type Transcriber } from "../../../voice/providers.js";

/** The same speech-to-text choice the voice routes make, for a voice note that arrives on WhatsApp. */
export function transcriberFromConfig(cfg: VoiceConfig): Transcriber {
  if (cfg.sttProvider === "deepgram" && cfg.deepgramKey) return deepgramTranscriber({ apiKey: cfg.deepgramKey, model: cfg.sttModel });
  if (cfg.sttProvider === "elevenlabs" && cfg.elevenKey) return elevenlabsTranscriber({ apiKey: cfg.elevenKey, model: cfg.sttModel });
  if (cfg.sttProvider === "openai" && cfg.openaiKey) return openaiTranscriber({ apiKey: cfg.openaiKey, model: cfg.sttModel });
  return mockTranscriber;
}
