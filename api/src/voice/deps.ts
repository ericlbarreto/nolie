import type { VoiceConfig as Config } from "./config.js";
import { makeExtractor, type ExtractFn } from "./extract/index.js";
import { makeLlmExtractor } from "./extract/llm.js";
import { loadServiceAccount, makeGoogleCalendar, type GoogleCalendar, type ServiceAccount } from "./google.js";
import { makeGoogleOAuth, type GoogleOAuthApi } from "./google-oauth.js";
import { makeAgentPlanner, makePlanner, type Planner } from "./planner.js";
import type { Deps } from "./engine.js";
import { osmPharmacies } from "./osm.js";
import { anthropicWebPrices, firstWorking, geminiWebPrices } from "./prices-web.js";
import { demoPharmacies, demoPrices, mockNotifier, type Notifier, type PharmacyProvider, type PriceProvider } from "./providers.js";
import type { Store } from "./store.js";
import { VOICE_PREFIX } from "./paths.js";

/** Monta as dependencias (provedores) compartilhadas pela API e pelo worker. */
export function buildDeps(o: { cfg: Config; store: Store; now?: () => Date; notifier?: Notifier; prices?: PriceProvider; pharmacies?: PharmacyProvider; extractFn?: ExtractFn | null; planner?: Planner; google?: GoogleCalendar | null; googleFactory?: (a: ServiceAccount) => GoogleCalendar; googleOAuth?: GoogleOAuthApi | null; notify?: (elderId: string) => void; signLink?: (path: string, elderId: string, via?: "whatsapp") => string; evaluatorMode?: boolean }): { deps: Deps; priceProviders: PriceProvider[]; llm: boolean } {
  const { cfg, store } = o;
  const now = o.now ?? (() => new Date());
  const priceProviders: PriceProvider[] = [];
  if ((cfg.priceSearch === "auto" || cfg.priceSearch === "anthropic") && cfg.anthropicKey) priceProviders.push(anthropicWebPrices({ apiKey: cfg.anthropicKey, model: cfg.priceModel, now, timeoutMs: cfg.priceTimeoutMs }));
  // Gemini so por escolha explicita: a busca do Google devolve links de redirecionamento sem fonte verificavel
  if (cfg.priceSearch === "gemini" && cfg.geminiKey) priceProviders.push(geminiWebPrices({ apiKey: cfg.geminiKey, model: cfg.geminiModel, now, timeoutMs: cfg.priceTimeoutMs }));
  const primary: ExtractFn | null = o.extractFn !== undefined ? o.extractFn : cfg.extractor === "llm" && cfg.anthropicKey ? makeLlmExtractor({ apiKey: cfg.anthropicKey, model: cfg.llmModel }) : null;
  const account = loadServiceAccount(cfg.googleServiceAccount);
  const google: GoogleCalendar | null = o.google !== undefined ? o.google : account && cfg.googleCalendarId ? makeGoogleCalendar({ account, now }) : null;
  const planner: Planner = o.planner ?? makePlanner(cfg.planner === "agent" && cfg.anthropicKey ? makeAgentPlanner({ apiKey: cfg.anthropicKey, model: cfg.plannerModel }) : null);
  const deps: Deps = {
    store, cfg, now, extract: makeExtractor(primary), planner, google,
    googleFactory: o.googleFactory ?? ((account) => makeGoogleCalendar({ account, now })), googleCache: new Map(),
    googleOAuth: o.googleOAuth !== undefined ? o.googleOAuth : cfg.googleOAuthClientId && cfg.googleOAuthClientSecret ? makeGoogleOAuth({ clientId: cfg.googleOAuthClientId, clientSecret: cfg.googleOAuthClientSecret, redirectUri: `${cfg.baseUrl}${VOICE_PREFIX}/oauth/google/callback`, now }) : null,
    notifier: o.notifier ?? mockNotifier, notify: o.notify, signLink: o.signLink, evaluatorMode: o.evaluatorMode,
    prices: o.prices ?? (priceProviders.length ? firstWorking(priceProviders) : demoPrices(now)),
    pharmacies: o.pharmacies ?? (cfg.osm ? osmPharmacies({ store, now }) : demoPharmacies),
  };
  return { deps, priceProviders, llm: primary !== null };
}
