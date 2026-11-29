import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import { EscalationConductor } from "./alerts/escalation/conductor.js";
import { createFallReplyHandler } from "./alerts/escalation/fall-replies.js";
import { createSimulatedAdapters } from "./alerts/escalation/adapters/simulated.js";
import type { AdapterRegistry } from "./alerts/escalation/types.js";
import { IncidentService } from "./alerts/incident/service.js";
import { CommandBus } from "./commands/command-bus.js";
import { VisorNotifier } from "./commands/visor.js";
import type { TriageClassifier } from "./triage/classifier.js";
import { TriageService } from "./triage/service.js";
import { createLocator } from "./alerts/incident/location.js";
import { InMemoryRepository } from "./db/memory.js";
import type { Repository } from "./db/repository.js";
import { EventBus } from "./services/bus.js";
import { LocationStore } from "./services/locations.js";
import { ClipStore } from "./services/clips.js";
import { registerLocationRoutes } from "./routes/location.js";
import { registerClipRoutes } from "./routes/clips.js";
import { registerIncidentRoutes } from "./routes/incidents.js";
import { registerDevRoutes } from "./routes/dev.js";
import { registerDashboardRoutes } from "./routes/dashboard.js";
import { registerPolicyRoutes } from "./routes/policy.js";
import { registerWebhookRoutes, type WebhookOptions } from "./routes/webhooks.js";
import { registerNotificationRoutes } from "./routes/notifications.js";
import type { Notifier } from "./notifications/notifier.js";
import { registerDeviceWs } from "./ws/device.js";
import { registerDashboardWs } from "./ws/dashboard.js";
import { registerPhoneWs } from "./ws/phone.js";
import { LiveSockets, type LiveAuth } from "./ws/live-auth.js";
import type { InboundMessage } from "./agent/channels/whatsapp/inbound.js";
import type { WhatsAppGateway } from "./agent/channels/whatsapp/gateway.js";
import { phoneKey } from "./agent/channels/whatsapp/phone.js";
import type { WhatsAppClient } from "./alerts/escalation/providers/whatsapp-client.js";
import { registerVoice, type VoiceHandle, type VoiceOptions } from "./voice/index.js";
import { seedVoiceDemo, seedVoiceHome } from "./voice/seed.js";
import { seedVoiceHistory } from "./onboarding/seed-history.js";
import { Onboarding, type OnboardingSettings, type VoiceSide } from "./onboarding/service.js";
import { registerOnboardingRoutes } from "./onboarding/routes.js";
import type { GeocodeOptions } from "./onboarding/geocode.js";
import { registerDemoAdminRoutes } from "./onboarding/admin.js";
import { registerAccessGuard, urlSigner } from "./routes/access.js";
import { createOutboundGate } from "./onboarding/outbound.js";

declare module "fastify" {
  interface FastifyInstance {
    repository: Repository;
    incidents: IncidentService;
    conductor: EscalationConductor;
    commands: CommandBus;
    /** The audio clips the wristbands recorded. */
    clips: ClipStore;
    /** The active-listening module, when it is on. */
    voice?: VoiceHandle;
    /** The evaluator signup, in evaluator mode only. */
    onboarding?: Onboarding;
  }
}

export interface AppOptions {
  webOrigin?: string;
  logger?: boolean;
  /** Where the log lines go when `logger` is on (tests capture them). Default: standard output. */
  logStream?: { write(line: string): void };
  /** Storage for incidents and the rest. Defaults to an empty in-memory repository. */
  repository?: Repository;
  /** If set, the location routes require `Authorization: Bearer <token>`. Ignored in evaluator mode (the access code is the credential). */
  locationToken?: string;
  /** If set, the incident routes require `Authorization: Bearer <token>`. Ignored in evaluator mode (the access code is the credential). */
  demoToken?: string;
  /** Folder to save audio clips in. Leave out to keep them in memory only. */
  clipsDir?: string;
  /** Injectable clock, for tests. */
  clock?: () => Date;
  /** Channel adapters for the escalation. Default: simulated adapters for every channel. */
  adapters?: AdapterRegistry;
  /** Multiplies every escalation wait (0.05 = 20 times faster). Default 1. */
  escalationTimeScale?: number;
  /** Starts the escalation timer (every second). The server turns it on; tests call `conductor.tick()` themselves. */
  startConductor?: boolean;
  /** Registers the development-only routes. */
  devEndpoints?: boolean;
  /** Listens to the clip of each incident (the hook for the voice work). Without one there is no triage. */
  classifier?: TriageClassifier;
  /** Provider webhooks (Twilio, WhatsApp). Each one is registered only when its settings are given. */
  webhooks?: WebhookOptions;
  /** The escalation's WhatsApp Cloud API client. With the Meta webhook, it answers the fall alert's reply buttons. */
  whatsappClient?: WhatsAppClient;
  /** The WhatsApp Cloud API gateway for the agent channel. Leave out to keep the channel off. */
  whatsappGateway?: WhatsAppGateway;
  /** Sends symptom alerts and weekly summaries. Needs `internalToken` as well. */
  notifier?: Notifier;
  /** Secret for the internal notification routes. */
  internalToken?: string;
  /** Active listening (`src/voice`): what it needs from the server. Leave out to run without it. */
  voice?: Omit<VoiceOptions, "repository" | "bus" | "webOrigin" | "demoToken" | "clock" | "onboarding" | "signLink" | "minimalHealth" | "evaluator">;
  /** Evaluator mode (ONBOARDING_REQUIRED=1): the signup routes and the "NOLIE <code>" WhatsApp confirmation. */
  onboarding?: OnboardingSettings;
  /** Evaluator mode: the Nominatim lookup behind "Usar minha localização atual". Tests inject a fake fetch and clock. */
  geocode?: GeocodeOptions;
}

/** The voice module as the onboarding sees it: seeding a new demo person (and its week of recados), erasing a retired one. */
function voiceSide(voice: VoiceHandle): VoiceSide {
  return {
    async seed(personId, o) {
      await seedVoiceHome(voice.store, personId, { address: o.address, city: o.city });
      await seedVoiceDemo(voice.store, personId, { address: false, doctorPhone: o.doctorPhone });
      if (o.history) await seedVoiceHistory(voice.store, personId, o.history);
    },
    retire: (personId, caregiverIds) => voice.retireElder(personId, caregiverIds),
  };
}

/**
 * Evaluator mode: Fastify's request log fields, with the path but never the query string. Signed links (the clip
 * audio, the `.ics`, valid as long as the demo) carry `?p=&exp=&sig=`, and a log line must not be a working link.
 */
export function requestLogWithoutQuery(req: FastifyRequest): Record<string, unknown> {
  return {
    method: req.method,
    url: req.url.split("?")[0],
    version: req.headers?.["accept-version"],
    host: req.host,
    remoteAddress: req.ip,
    remotePort: req.socket?.remotePort,
  };
}

/** Builds the server without starting it (tests start it on a free port). */
export async function buildApp(options: AppOptions = {}): Promise<FastifyInstance> {
  // Evaluator mode sits behind the host's proxy: the per-IP sign-up limit needs the client address. Only the
  // entries the trusted hops appended are believed; anything a client wrote into X-Forwarded-For is ignored.
  const hops = options.onboarding?.trustProxyHops ?? 1;
  const stream = options.logStream ? { stream: options.logStream } : {};
  // Mode "0" keeps Fastify's default logger as it was (`true`).
  const logger = !options.logger ? false
    : options.onboarding ? { serializers: { req: requestLogWithoutQuery }, ...stream }
    : options.logStream ? stream : true;
  const app = Fastify({ logger, ...(options.onboarding ? { trustProxy: (_address: string, hop: number) => hop < hops } : {}) });
  // Evaluator mode: the shared tokens open nothing; each evaluator's access code does (routes/access.ts).
  const demoToken = options.onboarding ? undefined : options.demoToken;
  const locationToken = options.onboarding ? undefined : options.locationToken;
  const now = () => options.clock?.() ?? new Date();
  const signer = options.onboarding ? urlSigner(options.onboarding.secret, now) : undefined;
  /** `.ics` links inside a WhatsApp message are opened later than the Painel's: valid as long as the demo itself. */
  const whatsappLinkTtlS = (options.onboarding?.demoTtlDays ?? 14) * 86_400;
  const bus = new EventBus();
  const commands = new CommandBus({ clock: options.clock });
  const repository = options.repository ?? new InMemoryRepository();
  // Evaluator mode: WhatsApp only to each Seu José's verified owner, and a daily budget of messages and calls per Seu José.
  const outbound = options.onboarding ? createOutboundGate({ repo: repository, now, log: (message) => app.log.warn(message) }) : undefined;
  const clips = new ClipStore(options.clipsDir || undefined);
  const locations = new LocationStore();
  // The service asks the conductor to start escalations, and the conductor asks the service to
  // tell the dashboards: each gets the other through a closure.
  let conductor!: EscalationConductor;
  const incidents = new IncidentService({
    repo: repository,
    bus,
    clock: options.clock,
    onEffect: (effect, incident) => conductor.handleEffect(effect, incident),
    locate: createLocator({ store: locations, repo: repository }),
    // The dashboard plays the clip from an <audio src>, which cannot send the access code: a signed link instead.
    ...(signer ? { clipUrl: (clipId: string, incident: { person_id: string }) => signer.signedUrl(`/api/clips/${clipId}/audio.wav`, incident.person_id) } : {}),
    logger: { warn: (message) => app.log.warn(message) },
  });
  conductor = new EscalationConductor({
    repo: repository,
    adapters: options.adapters ?? createSimulatedAdapters(),
    publish: (incident, now) => incidents.publishIncident(incident, now),
    clock: options.clock,
    timeScale: options.escalationTimeScale,
    logger: { warn: (message) => app.log.warn(message), error: (message) => app.log.error(message) },
    ...(outbound ? { outbound } : {}),
  });
  const triage = options.classifier
    ? new TriageService({
        repo: repository,
        classifier: options.classifier,
        publish: (incident, now) => incidents.publishIncident(incident, now),
        clock: options.clock,
        logger: { warn: (message) => app.log.warn(message) },
      })
    : undefined;
  app.decorate("repository", repository);
  app.decorate("incidents", incidents);
  app.decorate("conductor", conductor);
  app.decorate("commands", commands);
  app.decorate("clips", clips);
  const stopVisor = new VisorNotifier({ bus, commands, repo: repository }).start();
  app.addHook("onClose", async () => {
    conductor.stop();
    stopVisor();
  });
  if (options.startConductor) conductor.start();

  // PUT and DELETE are listed because the web app uses them (the default allows only GET, HEAD and POST).
  // WEB_ORIGIN may list several origins, comma separated (localhost, 127.0.0.1, the Mac's IP for a phone on the same Wi-Fi).
  const webOrigins = (options.webOrigin ?? "http://localhost:3000").split(",").map((o) => o.trim().replace(/\/$/, "")).filter(Boolean);
  await app.register(cors, { origin: webOrigins.length === 1 ? webOrigins[0] : webOrigins, methods: ["GET", "HEAD", "POST", "PUT", "DELETE"] });
  // Reject oversized messages (docs/19-api-design.md, security).
  await app.register(websocket, { options: { maxPayload: 1024 * 1024 } });
  // Evaluator mode denies everything by default. After CORS (a refusal still carries its headers) and after the
  // websocket plugin (its own onRequest hook marks an upgrade, so a refused one has its socket destroyed instead of
  // left open), before every route.
  if (options.onboarding) registerAccessGuard(app, { repo: repository, clips, secret: options.onboarding.secret, now });

  app.get("/health", async () => ({ status: "ok" }));

  // Evaluator mode: each live socket sends the access code first and speaks only for that evaluator's Seu José.
  const live: LiveAuth | undefined = options.onboarding ? { sockets: new LiveSockets(), accessFromCode: app.accessFromCode!, repo: repository, markUsed: app.markDemoUsed } : undefined;
  registerDeviceWs(app, bus, clips, incidents, commands, triage, live);
  registerDashboardWs(app, bus, live);
  registerPhoneWs(app, bus, live);
  registerLocationRoutes(app, bus, locations, locationToken);
  registerClipRoutes(app, clips);
  registerIncidentRoutes(app, incidents, { demoToken, clock: options.clock });
  registerDashboardRoutes(app, repository, incidents, { demoToken, clock: options.clock });
  registerPolicyRoutes(app, repository, demoToken);
  if (options.devEndpoints) registerDevRoutes(app, conductor, incidents, commands);
  // Taps on the fall message's buttons are answered first, through the same incident operations as the Painel,
  // and with the escalation's own WhatsApp client (so they work with the agent channel off); the rest goes to the agent.
  const sendText = options.whatsappClient?.sendText?.bind(options.whatsappClient);
  const fallReplies = options.webhooks?.whatsapp && sendText
    ? createFallReplyHandler({ repo: repository, incidents, send: (to, text) => sendText({ to, text }), log: (message) => app.log.warn(message), ...(outbound ? { outbound } : {}), ...(options.onboarding ? { markUsed: app.markDemoUsed } : {}) })
    : undefined;
  // The voice module is built after the routes: the webhook reaches it through the app at request time.
  const webhooks = options.webhooks?.whatsapp
    ? {
        ...options.webhooks,
        whatsapp: {
          ...options.webhooks.whatsapp,
          onMessages: async (m: InboundMessage[]) => {
            // When each phone last wrote: the fall alert sends reply buttons only inside Meta's 24 h window.
            for (const message of m) {
              await repository.recordWhatsAppInbound(phoneKey(message.from), new Date(message.at)).catch((error: unknown) => app.log.warn({ err: error }, "whatsapp: last inbound time not recorded"));
            }
            const rest = fallReplies ? await fallReplies.handle(m) : m;
            if (rest.length) await app.voice?.inbound?.(rest);
          },
        },
      }
    : options.webhooks;
  if (webhooks) registerWebhookRoutes(app, conductor, incidents, webhooks);
  // Not in evaluator mode: one shared token would send templates to every WhatsApp member of any Seu José.
  if (options.notifier && options.internalToken && !options.onboarding) registerNotificationRoutes(app, options.notifier, options.internalToken);
  const onboarding = options.onboarding
    ? new Onboarding({
        repo: repository, settings: options.onboarding, now,
        voice: () => (app.voice ? voiceSide(app.voice) : undefined), log: (message) => app.log.warn(message),
        local: {
          forget(personId, deviceIds) {
            for (const deviceId of deviceIds) clips.deleteDevice(deviceId);
            locations.delete(personId);
          },
        },
      })
    : undefined;
  if (onboarding) app.decorate("onboarding", onboarding);
  // A retired evaluator's sockets close at once (4401: the web app shows "session expired").
  if (onboarding && live) onboarding.onRetire((personId) => live.sockets.closePerson(personId));
  registerOnboardingRoutes(app, onboarding, options.geocode);
  if (onboarding && options.onboarding?.adminToken) registerDemoAdminRoutes(app, onboarding, options.onboarding.adminToken);

  if (options.voice) {
    const voice = await registerVoice(app, {
      ...options.voice, repository, bus, webOrigin: webOrigins[0], demoToken, clock: options.clock,
      // The Painel's `.ics` links are plain downloads: signed for the elder in evaluator mode.
      ...(signer ? { signLink: (path: string, elderId: string, via?: "whatsapp") => signer.signedUrl(path, elderId, via === "whatsapp" ? whatsappLinkTtlS : undefined), minimalHealth: true } : {}),
      ...(outbound ? { evaluator: { outbound, markUsed: app.markDemoUsed } } : {}),
      whatsapp: options.whatsappGateway ? { gateway: options.whatsappGateway } : undefined,
      onboarding: onboarding ? { confirm: (waId, code) => onboarding.confirm(waId, code) } : undefined,
    });
    app.decorate("voice", voice);
    app.addHook("onClose", async () => voice.stop());
  }

  return app;
}
