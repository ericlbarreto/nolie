import type { FastifyInstance } from "fastify";
import type { Repository } from "../db/repository.js";
import type { EventBus } from "../services/bus.js";
import type { VoiceConfig } from "./config.js";
import { buildAgentContext, rulesAnswerer, type Answerer } from "./conversations.js";
import { createFamilyAgent } from "../agent/agent.js";
import { claudeComplete } from "../agent/claude.js";
import { storeAgentData } from "../agent/data.js";
import type { Complete } from "../agent/loop.js";
import { createChannelRouter, type RouterOptions } from "../agent/channels/whatsapp/router.js";
import { storeConversations } from "../agent/channels/whatsapp/conversation-port.js";
import { transcriberFromConfig } from "../agent/channels/whatsapp/stt.js";
import type { WhatsAppGateway } from "../agent/channels/whatsapp/gateway.js";
import type { InboundMessage } from "../agent/channels/whatsapp/inbound.js";
import { createAgentStore } from "../agent/store.js";
import { runProactive, type EngineDeps } from "../agent/proactive/engine.js";
import { storeFeed } from "../agent/proactive/feed.js";
import type { PolicyConfig } from "../agent/proactive/policy.js";
import { executeProposal, type WritePort } from "../agent/proposals.js";
import { createClarifyPort } from "../agent/clarify/port.js";
import { runClarifications, type ClarifyDeps } from "../agent/clarify/engine.js";
import { registerAgentRoutes } from "../agent/routes.js";
import { LINK_WINDOW_MS, linkAppointments, registerConsultationRoutes } from "../agent/consultations.js";
import { registerConversationRoutes } from "./conversation-routes.js";
import { repositoryDirectory } from "./directory.js";
import type { Deps } from "./engine.js";
import { registerLab } from "./lab.js";
import { registerFamilyRoutes } from "./family-routes.js";
import { registerPersonRoutes } from "./person-routes.js";
import { registerVoiceRoutes, type VoiceRoutesOptions } from "./routes.js";
import { seedVoiceDemo } from "./seed.js";
import { newId, Store } from "./store.js";
import { mockNotifier } from "./providers.js";
import { ownersOnlyGateway, ownersOnlyNotifier, type OutboundGate } from "../onboarding/outbound.js";
import { demoPhoneRules } from "../onboarding/phones.js";
import { SIGNUP_HINT } from "../agent/channels/whatsapp/router.js";
import { startWorker, type WorkerHandle } from "./worker.js";

export interface VoiceHandle {
  deps: Deps;
  store: Store;
  /** Hands WhatsApp messages to the agent (only when the channel is on). */
  inbound?: (messages: InboundMessage[]) => Promise<void>;
  /** The proactive engine, for tests to run one pass (present when the agent options configure it). */
  proactive?: { run: () => ReturnType<typeof runProactive> };
  /** The clarification pass (asks a checker which medicine), for tests to run one pass (present when a WhatsApp gateway exists). */
  clarify?: { run: () => ReturnType<typeof runClarifications> };
  /** Evaluator mode: erases everything this module and the agent keep about one elder (and its caregivers' extras). */
  retireElder(personId: string, caregiverIds: string[]): Promise<void>;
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
  /** Evaluator mode: signs the `.ics` links for one elder (the access guard opens a signed link without the code). */
  signLink?: (path: string, elderId: string, via?: "whatsapp") => string;
  /** Evaluator mode: the public `/api/voice/health` says only `{ ok: true, stt }` (the recogniser's name). */
  minimalHealth?: boolean;
  /** The person of the demo data (the incident seed creates it). */
  demoPersonId?: string;
  /** false = the voice seed writes no demo address (SEED_ADDRESS=0). */
  seedAddress?: boolean;
  clock?: () => Date;
  /** Start the embedded worker. The server turns it on; tests drive the worker themselves. */
  startWorker?: boolean;
  /** The WhatsApp channel of the agent: with a gateway, messages that arrive are answered. */
  whatsapp?: { gateway?: WhatsAppGateway };
  /** Evaluator mode: the WhatsApp router hands "NOLIE <code>" messages to this first. */
  onboarding?: RouterOptions["onboarding"];
  /**
   * Evaluator mode: every active demo person is served (not `demoPersonId`); WhatsApp goes only to each one's
   * verified owner, within its daily budget; the sender of a message is resolved only by that owner phone; the owner's
   * phone is locked; the lab and the server's Google calendar are off.
   */
  evaluator?: {
    outbound: OutboundGate;
    /** "Used now" for a demo person whose owner wrote on WhatsApp (throttled by the access guard). */
    markUsed?: (personId: string) => Promise<void>;
  };
  /** The proactive agent: off unless `enabled`. `everyS` is how often the worker runs it. */
  agent?: { proactive?: PolicyConfig & { everyS: number } };
  log?: (message: string) => void;
  /** Test doubles for the providers (speech, prices, pharmacies, planner, Google...). */
  overrides?: Partial<Pick<VoiceRoutesOptions, "notifier" | "prices" | "pharmacies" | "transcriber" | "speaker" | "extractFn" | "planner" | "google" | "googleFactory" | "googleOAuth">> & { /** The family agent's answers (conversations). Default: Claude when a key is set, else the rules. */ answerer?: Answerer; /** The model of the family agent (tools). Default: Claude when a key is set. */ complete?: Complete; /** Test double for the WhatsApp gateway. */ gateway?: WhatsAppGateway; /** Test double for the speech-to-text of a WhatsApp voice note. */ transcribe?: (audio: Buffer, mime: string) => Promise<string> };
}

/** Live updates reach the dashboards at most every 250 ms per person, however many things changed. */
const LIVE_DEBOUNCE_MS = 250;
/** A proposal can be confirmed for 30 minutes. */
const PROPOSAL_TTL_MS = 30 * 60_000;

/**
 * Plugs the active-listening module into the API: its own routes (`/api/voice/...`), the routes the web app reads
 * (`/api/persons/:id/messages|tasks|insights|members`), the live message `voice_updated` on `/ws/dashboard`,
 * and the worker that analyses what was heard and runs the decided actions.
 */
export async function registerVoice(app: FastifyInstance, o: VoiceOptions): Promise<VoiceHandle> {
  const evaluator = o.evaluator;
  const directory = repositoryDirectory(o.repository, { whatsappOwnerOnly: !!evaluator });
  /** Mode "0": the fixed Seu José. Evaluator mode: every active demo person (the fixed one stays off). */
  const personIds = evaluator ? () => o.repository.listActiveDemoPersonIds() : async () => (o.demoPersonId ? [o.demoPersonId] : []);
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

  const { answerer, complete: _complete, gateway: _gateway, transcribe: _transcribe, ...providers } = o.overrides ?? {};
  const log = o.log ?? (() => {});
  const { deps } = registerVoiceRoutes(app, {
    cfg: o.config, store, now: o.clock, demoToken: o.demoToken, notify, signLink: o.signLink, minimalHealth: o.minimalHealth,
    returnOrigins: o.webOrigin ? [o.webOrigin] : [], ...providers,
    ...(evaluator ? { notifier: ownersOnlyNotifier(providers.notifier ?? mockNotifier, evaluator.outbound, log), evaluatorMode: true } : {}),
  });
  const phoneRules = evaluator ? demoPhoneRules(o.repository) : undefined;
  registerPersonRoutes(app, { deps, directory, demoToken: o.demoToken, phoneRules });
  registerFamilyRoutes(app, { deps, repository: o.repository, demoToken: o.demoToken, phoneRules });
  const model: Complete | undefined = o.overrides?.complete ?? (answerer ? undefined : o.config.anthropicKey ? claudeComplete({ apiKey: o.config.anthropicKey, model: o.config.agentModel }) : undefined);
  const agentStore = await createAgentStore(o.db);
  const port: WritePort = {
    async createTask(personId, text) {
      await store.insertTodo({ id: newId("todo"), elder_id: personId, text, kind: "agent", source_event_id: null, created_at: deps.now().toISOString() });
      notify(personId);
    },
    async claimTask(personId, taskId, caregiverId) {
      const t = await store.getTodo(taskId);
      if (!t || t.elder_id !== personId || t.done) return false;
      if (t.owner_kind === "person" && t.owner_id && t.owner_id !== caregiverId) return false; // already someone else's
      const ok = await store.patchTodo(taskId, { owner_kind: "person", owner_id: caregiverId, owner_since: deps.now().toISOString(), owner_via: "agent" });
      if (ok) notify(personId);
      return ok;
    },
    async markDone(personId, taskId, caregiverId) {
      const t = await store.getTodo(taskId);
      if (!t || t.elder_id !== personId || t.done) return false;
      if (t.owner_kind === "person" && t.owner_id && t.owner_id !== caregiverId) return false;
      const ok = await store.patchTodo(taskId, { done: true, done_by: caregiverId, done_at: deps.now().toISOString() });
      if (ok) notify(personId);
      return ok;
    },
  };
  const appointmentsFrom = (personId: string, fromIso: string) => store.appointmentsFrom(personId, fromIso);
  const consultationsOf = async (personId: string, fromIso: string) => {
    const notes = await agentStore.consultationsSince(personId, fromIso);
    return notes.length ? linkAppointments(notes, await appointmentsFrom(personId, new Date(Date.parse(fromIso) - LINK_WINDOW_MS).toISOString())) : notes;
  };
  const transcriber = transcriberFromConfig(o.config);
  const transcribe = o.overrides?.transcribe ?? (async (audio: Buffer, mime: string) => transcriber.transcribe(audio, { hints: [], mime }));
  const agent = createFamilyAgent({
    propose: (personId, caregiverId, p) => { const at = deps.now(); return agentStore.createProposal({ personId, caregiverId, ...p, createdAt: at, expiresAt: new Date(at.getTime() + PROPOSAL_TTL_MS) }); },
    complete: model,
    data: (personId) => storeAgentData({ store, directory, personId, now: deps.now, consultations: consultationsOf }),
    fallback: answerer ?? rulesAnswerer,
    fallbackContext: (personId) => buildAgentContext(deps, directory, personId),
    now: deps.now,
    log: o.log,
  });
  registerConversationRoutes(app, { deps, directory, demoToken: o.demoToken, agent });
  registerAgentRoutes(app, { store: agentStore, directory, demoToken: o.demoToken, port, now: deps.now });
  registerConsultationRoutes(app, { store: agentStore, directory, transcribe, appointmentsFrom, demoToken: o.demoToken, now: deps.now });
  let inbound: VoiceHandle["inbound"];
  const rawGateway = o.overrides?.gateway ?? o.whatsapp?.gateway;
  // Evaluator mode: the proactive agent, the clarifications and the agent's answers reach only verified owners.
  const gateway = rawGateway && evaluator ? ownersOnlyGateway(rawGateway, evaluator.outbound, log) : rawGateway;
  const clarify = createClarifyPort(deps);
  if (gateway) {
    const router = createChannelRouter({
      agent, gateway, store: agentStore, directory,
      conversations: storeConversations(store),
      personIds,
      ...(evaluator ? { ownerOf: (phone: string) => evaluator.outbound.ownerOf(phone), markUsed: evaluator.markUsed, replyGateway: rawGateway, unknownReply: SIGNUP_HINT } : {}),
      transcribe,
      clarify,
      proposals: { execute: (id, caregiverId, decision) => executeProposal(agentStore, port, id, caregiverId, deps.now(), decision) },
      consultations: { save: (c) => agentStore.saveConsultation(c) },
      onboarding: o.onboarding,
      webUrl: o.webOrigin, now: deps.now, log: o.log,
    });
    // One delivery at a time: two overlapping webhooks must not race on the same conversation.
    let chain: Promise<void> = Promise.resolve();
    inbound = (messages) => (chain = chain.then(async () => {
      try { await router.handle(messages); } catch (e) { o.log?.(`whatsapp inbound failed: ${e instanceof Error ? e.message : "error"}`); }
    }));
  }
  // The lab has no authentication and works on one fixed person: never in evaluator mode.
  if (o.config.devTools && !evaluator) registerLab(app, { personId: o.demoPersonId ?? "person_seu_jose", webUrl: o.webOrigin });

  const proactive = o.agent?.proactive;
  let engine: EngineDeps | undefined;
  if (proactive) {
    const { everyS: _everyS, ...policy } = proactive;
    engine = {
      personIds,
      data: (personId) => storeAgentData({ store, directory, personId, now: deps.now, consultations: consultationsOf }),
      directory, store: agentStore, feed: storeFeed(store, notify), gateway, policy, now: deps.now, log: o.log,
    };
  }
  const clarifyDeps: ClarifyDeps | undefined = gateway
    ? { personIds, directory, clarify, store: agentStore, gateway, now: deps.now, log: o.log }
    : undefined;
  const runClarify = clarifyDeps ? () => runClarifications(clarifyDeps) : undefined;
  const runEngine = engine ? () => runProactive(engine) : undefined;

  let worker: WorkerHandle | undefined;
  if (o.startWorker && o.config.workerMode === "embedded") {
    const extras = [
      ...(proactive?.enabled && runEngine ? [{ name: "agente-proativo", everyMs: proactive.everyS * 1000, run: runEngine }] : []),
      ...(runClarify ? [{ name: "agente-esclarecimentos", everyMs: 60_000, run: runClarify }] : []),
    ];
    const extra = extras.length ? extras : undefined;
    worker = await startWorker(deps, { log: o.log, ...(extra ? { extra } : {}) });
  }
  return {
    deps, store, inbound, ...(runEngine ? { proactive: { run: runEngine } } : {}), ...(runClarify ? { clarify: { run: runClarify } } : {}),
    async retireElder(personId, caregiverIds) {
      await agentStore.deletePersonData(personId, caregiverIds);
      await store.retireElder(personId, caregiverIds);
    },
    async stop() {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      await worker?.stop();
    },
  };
}
