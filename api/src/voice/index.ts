import type { FastifyInstance } from "fastify";
import type { Repository } from "../db/repository.js";
import type { EventBus } from "../services/bus.js";
import type { VoiceConfig } from "./config.js";
import { claudeAnswerer, rulesAnswerer, type Answerer } from "./conversations.js";
import { registerConversationRoutes } from "./conversation-routes.js";
import { repositoryDirectory } from "./directory.js";
import type { Deps } from "./engine.js";
import { registerLab } from "./lab.js";
import { registerPersonRoutes } from "./person-routes.js";
import { registerVoiceRoutes, type VoiceRoutesOptions } from "./routes.js";
import { seedVoiceDemo } from "./seed.js";
import { Store } from "./store.js";
import { startWorker, type WorkerHandle } from "./worker.js";

export interface VoiceHandle {
  deps: Deps;
  store: Store;
  /** Stops the embedded worker (the API calls it on close). */
  stop(): Promise<void>;
}

export interface VoiceOptions {
  config: VoiceConfig;
  repository: Repository;
  bus: EventBus;
  /** The MongoDB database the API already opened (through mongoose). */
  db: Parameters<typeof Store.fromDb>[0];
  /** Origin of the web app: where the Google sign-in may send the person back to. */
  webOrigin?: string;
  demoToken?: string;
  /** The person of the demo data (the incident seed creates it). */
  demoPersonId?: string;
  /** false = the voice seed writes no demo address (SEED_ADDRESS=0). */
  seedAddress?: boolean;
  clock?: () => Date;
  /** Start the embedded worker. The server turns it on; tests drive the worker themselves. */
  startWorker?: boolean;
  log?: (message: string) => void;
  /** Test doubles for the providers (speech, prices, pharmacies, planner, Google...). */
  overrides?: Partial<Pick<VoiceRoutesOptions, "notifier" | "prices" | "pharmacies" | "transcriber" | "speaker" | "extractFn" | "planner" | "google" | "googleFactory" | "googleOAuth">> & { /** The family agent's answers (conversations). Default: Claude when a key is set, else the rules. */ answerer?: Answerer };
}

/** Live updates reach the dashboards at most every 250 ms per person, however many things changed. */
const LIVE_DEBOUNCE_MS = 250;

/**
 * Plugs the active-listening module into the API: its own routes (`/api/voice/...`), the routes the web app reads
 * (`/api/persons/:id/messages|tasks|insights|members`), the live message `voice_updated` on `/ws/dashboard`,
 * and the worker that analyses what was heard and runs the decided actions.
 */
export async function registerVoice(app: FastifyInstance, o: VoiceOptions): Promise<VoiceHandle> {
  const directory = repositoryDirectory(o.repository);
  const store = await Store.fromDb(o.db, { directory });
  if (o.demoPersonId) await seedVoiceDemo(store, o.demoPersonId, { address: o.seedAddress }).catch((e: Error) => o.log?.(`voice: demo data not seeded: ${e.message}`));

  const timers = new Map<string, NodeJS.Timeout>();
  const notify = (personId: string) => {
    if (timers.has(personId)) return;
    timers.set(personId, setTimeout(() => {
      timers.delete(personId);
      o.bus.publish({ source: "system", received_at: new Date().toISOString(), event: { type: "voice_updated", person_id: personId } });
    }, LIVE_DEBOUNCE_MS));
  };

  const { answerer, ...providers } = o.overrides ?? {};
  const { deps } = registerVoiceRoutes(app, {
    cfg: o.config, store, now: o.clock, demoToken: o.demoToken, notify,
    returnOrigins: o.webOrigin ? [o.webOrigin] : [], ...providers,
  });
  registerPersonRoutes(app, { deps, directory, demoToken: o.demoToken });
  registerConversationRoutes(app, { deps, directory, demoToken: o.demoToken, answerer: answerer ?? (o.config.anthropicKey ? claudeAnswerer({ apiKey: o.config.anthropicKey, model: o.config.llmModel }) : rulesAnswerer) });
  if (o.config.devTools) registerLab(app, { personId: o.demoPersonId ?? "person_seu_jose", webUrl: o.webOrigin });

  let worker: WorkerHandle | undefined;
  if (o.startWorker && o.config.workerMode === "embedded") worker = await startWorker(deps, { log: o.log });
  return {
    deps, store,
    async stop() {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      await worker?.stop();
    },
  };
}
