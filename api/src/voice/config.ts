/**
 * Settings of the active-listening module (`api/src/voice`). Read from the environment in one place;
 * `src/config.ts` calls `loadVoiceConfig` so the rule "env is read only in config.ts" still holds.
 */
export interface VoiceConfig {
  /** Janela, em segundos, em que o idoso pode cortar (B) antes de a acao rodar. */
  commitWindowS: number;
  /** Abaixo disso a acao fica retida para conferencia. */
  minConfidence: number;
  baseUrl: string;
  /** MongoDB (Atlas ou local). Sem isso o servidor usa um Mongo local efemero (so desenvolvimento). */
  mongoUri?: string;
  /** embedded: a API tambem executa as acoes. external: so um processo "npm run worker" executa. */
  workerMode: "embedded" | "external";
  /** Minutos sem resposta do cuidador ate o lembrete de conferencia. */
  checkReminderMin: number;
  /** Horas antes da consulta para o aviso com o checklist. */
  eveHours: number;
  /** Acoes em "running" ha mais que isso (s) voltam para a fila. */
  stuckAfterS: number;
  sttProvider: "mock" | "deepgram" | "elevenlabs" | "openai";
  /** auto: Anthropic (web_search); gemini: so por escolha (fontes nao verificaveis); demo: precos gravados de exemplo. */
  priceSearch: "auto" | "anthropic" | "gemini" | "demo";
  osm: boolean;
  devTools: boolean;
  deepgramKey?: string;
  elevenKey?: string;
  elevenVoiceId?: string;
  geminiKey?: string;
  /** Tempo maximo da busca de preco; depois disso a mensagem sai sem ofertas. */
  priceTimeoutMs: number;
  /** agent: o Claude decide os passos entre as ferramentas permitidas; rules: passos padrao. */
  planner: "agent" | "rules";
  plannerModel: string;
  /** Google Agenda (conta de servico): caminho do arquivo ou JSON, e o id da agenda compartilhada. */
  googleServiceAccount?: string;
  googleCalendarId?: string;
  /** OAuth "Conectar com o Google": cliente criado no Google Cloud (Aplicativo da Web). O redirect e BASE_URL + /oauth/google/callback. */
  googleOAuthClientId?: string;
  googleOAuthClientSecret?: string;
  /** Chave que criptografa credenciais guardadas no banco (ex.: a chave da conta de servico do Google). */
  appSecret?: string;
  priceModel: string;
  geminiModel: string;
  extractor: "rules" | "llm";
  anthropicKey?: string;
  openaiKey?: string;
  llmModel: string;
  agentModel: string;
  /** Opcional: cada adaptador tem o seu padrao (deepgram nova-3, elevenlabs scribe_v1, openai gpt-4o-transcribe). */
  sttModel?: string;
  /** Development: also send each audio to the OTHER recogniser and log both texts (text only; the audio is still never kept). */
  sttCompare: boolean;
}

/**
 * `host` carries what the server already knows: the port and the public address (PUBLIC_BASE_URL, https when
 * Twilio/Meta/Google must call back). Without a public address the links point at localhost.
 */
export function loadVoiceConfig(env: NodeJS.ProcessEnv = process.env, host: { port?: number; publicBaseUrl?: string; mongoUri?: string } = {}): VoiceConfig {
  const anthropicKey = env.ANTHROPIC_API_KEY || undefined;
  const openaiKey = env.OPENAI_API_KEY || undefined;
  const deepgramKey = env.DEEPGRAM_API_KEY || undefined;
  const elevenKey = env.ELEVENLABS_API_KEY || undefined;
  const geminiKey = env.GEMINI_API_KEY || undefined;
  const autoStt: VoiceConfig["sttProvider"] = deepgramKey ? "deepgram" : elevenKey ? "elevenlabs" : openaiKey ? "openai" : "mock";
  return {
    commitWindowS: Number(env.COMMIT_WINDOW_S ?? 10),
    minConfidence: Number(env.MIN_CONFIDENCE ?? 0.7),
    baseUrl: (host.publicBaseUrl ?? `http://localhost:${host.port ?? Number(env.PORT ?? 4000)}`).replace(/\/$/, ""),
    mongoUri: host.mongoUri,
    workerMode: env.WORKER === "external" ? "external" : "embedded",
    checkReminderMin: Number(env.CHECK_REMINDER_MIN ?? 30),
    eveHours: Number(env.EVE_HOURS ?? 24),
    stuckAfterS: Number(env.STUCK_AFTER_S ?? 120),
    sttProvider: (env.STT_PROVIDER as VoiceConfig["sttProvider"]) ?? autoStt,
    priceSearch: (env.PRICE_SEARCH as VoiceConfig["priceSearch"]) ?? (anthropicKey || geminiKey ? "auto" : "demo"),
    osm: env.OSM !== "0" && env.OSM !== "off",
    devTools: env.DEV_TOOLS ? env.DEV_TOOLS !== "0" : env.DEV_ENDPOINTS ? env.DEV_ENDPOINTS === "1" : env.NODE_ENV !== "production",
    deepgramKey,
    elevenKey,
    elevenVoiceId: env.ELEVENLABS_VOICE_ID || undefined,
    geminiKey,
    priceTimeoutMs: Number(env.PRICE_TIMEOUT_S ?? 25) * 1000,
    planner: (env.PLANNER as VoiceConfig["planner"]) ?? (anthropicKey ? "agent" : "rules"),
    plannerModel: env.PLANNER_MODEL ?? env.LLM_MODEL ?? "claude-haiku-5-5",
    googleServiceAccount: env.GOOGLE_SERVICE_ACCOUNT_JSON || undefined,
    googleCalendarId: env.GOOGLE_CALENDAR_ID || undefined,
    googleOAuthClientId: env.GOOGLE_OAUTH_CLIENT_ID || undefined,
    googleOAuthClientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET || undefined,
    appSecret: env.APP_SECRET && env.APP_SECRET.length >= 16 ? env.APP_SECRET : undefined,
    priceModel: env.PRICE_MODEL ?? "claude-sonnet-5-5",
    geminiModel: env.GEMINI_MODEL ?? "gemini-3.8-flash",
    extractor: (env.EXTRACTOR as VoiceConfig["extractor"]) ?? (anthropicKey ? "llm" : "rules"),
    anthropicKey,
    openaiKey,
    llmModel: env.LLM_MODEL ?? "claude-haiku-5-5",
    agentModel: env.AGENT_MODEL ?? env.LLM_MODEL ?? "claude-haiku-5-5",
    sttModel: env.STT_MODEL || undefined,
    sttCompare: env.STT_COMPARE === "1",
  };
}
