import type { FastifyInstance } from "fastify";
import type { EscalationConductor } from "../alerts/escalation/conductor.js";
import { verifyMeta, verifyTwilio } from "../alerts/escalation/providers/signatures.js";
import { buildCallTwiml } from "../alerts/escalation/providers/twilio-call.js";
import { WINDOW_CLOSED_CODE } from "../alerts/escalation/providers/whatsapp-client.js";
import type { IncidentService } from "../alerts/incident/service.js";
import { parseInbound, type InboundMessage } from "../agent/channels/whatsapp/inbound.js";

export interface WebhookOptions {
  twilio?: {
    authToken: string;
    publicBaseUrl: string;
    /** Accept requests that carry NO signature (the trial proxy sends none). A wrong signature is still refused. */
    allowUnsigned?: boolean;
  };
  whatsapp?: {
    appSecret: string;
    verifyToken: string;
    /** Our WhatsApp number. When set, messages sent to any other number of the same Meta app are ignored. */
    phoneNumberId?: string;
    /** Messages a person sent to the number. Called after Meta got its answer. */
    onMessages?: (messages: InboundMessage[]) => Promise<void>;
  };
}

interface WhatsAppStatus {
  id?: string;
  status?: string;
  biz_opaque_callback_data?: string;
  errors?: { code?: number; title?: string }[];
}

const twiml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
const say = (text: string) => `<Say language="pt-BR">${text}</Say>`;

/** Calls and messages come back here: a pressed key, a delivery or read receipt. Every request is signature-checked. */
export function registerWebhookRoutes(
  app: FastifyInstance,
  conductor: EscalationConductor,
  service: IncidentService,
  options: WebhookOptions,
): void {
  // Own scope: the providers need the raw or form body, and the rest of the API keeps its JSON parser.
  void app.register(async (scope) => {
    scope.removeContentTypeParser("application/json");
    scope.addContentTypeParser("application/json", { parseAs: "string" }, (_request, body, done) => done(null, body));
    scope.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_request, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    });

    const { twilio, whatsapp } = options;

    if (twilio) {
      const checked = (request: { url: string; body: unknown; headers: Record<string, unknown> }): Record<string, string> | undefined => {
        const params = (request.body ?? {}) as Record<string, string>;
        const header = request.headers["x-twilio-signature"];
        if (header === undefined && twilio.allowUnsigned) return params;
        const url = `${twilio.publicBaseUrl.replace(/\/$/, "")}${request.url}`;
        return verifyTwilio(twilio.authToken, url, params, typeof header === "string" ? header : undefined) ? params : undefined;
      };

      // What the caregiver hears: Twilio fetches the script when the call is answered.
      scope.post<{ Querystring: { incident?: string; order?: string; name?: string; loc?: string } }>(
        "/api/webhooks/twilio/voice/twiml",
        async (request, reply) => {
          if (!checked(request)) return reply.code(403).send({ error: "invalid signature" });
          const { incident = "", order = "", name = "a pessoa cuidada", loc = "" } = request.query;
          const base = twilio.publicBaseUrl.replace(/\/$/, "");
          reply.type("text/xml");
          return `<?xml version="1.0" encoding="UTF-8"?>${buildCallTwiml({
            personName: name,
            locationText: loc || "em local não informado",
            gatherUrl: `${base}/api/webhooks/twilio/voice/gather?incident=${encodeURIComponent(incident)}&order=${encodeURIComponent(order)}`,
          })}`;
        },
      );

      // The caregiver pressed a key during the call.
      scope.post<{ Querystring: { incident?: string; order?: string } }>(
        "/api/webhooks/twilio/voice/gather",
        async (request, reply) => {
          const params = checked(request);
          if (!params) return reply.code(403).send({ error: "invalid signature" });
          reply.type("text/xml");
          const incident = await app.repository.getIncident(request.query.incident ?? "");
          const step = incident?.escalation?.steps.find((s) => s.order === Number(request.query.order));
          if (!incident || !step || params.Digits !== "1") return twiml(say("Tudo bem."));
          const answered = await conductor.markAnswered(incident.id, step.caregiver_id, "Atendeu a ligação e apertou 1");
          if (answered) await service.caregiverAction(incident.id, { type: "ack", caregiver_id: step.caregiver_id });
          return twiml(say("Obrigado. A família foi avisada de que você vai atender."));
        },
      );

      // Call progress: answered, or it ended without an answer.
      scope.post<{ Querystring: { incident?: string; order?: string } }>(
        "/api/webhooks/twilio/voice/status",
        async (request, reply) => {
          const params = checked(request);
          if (!params) return reply.code(403).send({ error: "invalid signature" });
          const id = request.query.incident ?? "";
          const order = Number(request.query.order);
          const status = params.CallStatus;
          if (status === "in-progress") await conductor.applyDelivery(id, order, "delivered", "Ligação atendida");
          else if (status === "busy" || status === "no-answer" || status === "failed" || status === "canceled") {
            await conductor.applyDelivery(id, order, "failed", `Ligação não completada (${status})`);
          }
          return reply.code(204).send();
        },
      );

      // WhatsApp message progress (Twilio): delivered, read or not delivered.
      scope.post<{ Querystring: { incident?: string; order?: string } }>(
        "/api/webhooks/twilio/whatsapp/status",
        async (request, reply) => {
          const params = checked(request);
          if (!params) return reply.code(403).send({ error: "invalid signature" });
          const id = request.query.incident ?? "";
          const order = Number(request.query.order);
          const status = params.MessageStatus;
          if (status === "delivered") await conductor.applyDelivery(id, order, "delivered");
          else if (status === "read") await conductor.applyDelivery(id, order, "read");
          else if (status === "failed" || status === "undelivered") {
            const code = params.ErrorCode ? ` (erro ${params.ErrorCode})` : "";
            await conductor.applyDelivery(id, order, "failed", `WhatsApp não entregue${code}`);
          }
          return reply.code(204).send();
        },
      );
    }

    if (whatsapp) {
      // Meta checks the address once when the webhook is set up.
      scope.get<{ Querystring: Record<string, string> }>("/api/webhooks/whatsapp", async (request, reply) => {
        const q = request.query;
        if (q["hub.mode"] === "subscribe" && q["hub.verify_token"] === whatsapp.verifyToken) {
          return reply.type("text/plain").send(q["hub.challenge"] ?? "");
        }
        return reply.code(403).send({ error: "invalid verify token" });
      });

      // Delivery and read receipts of the template messages.
      scope.post("/api/webhooks/whatsapp", async (request, reply) => {
        const raw = typeof request.body === "string" ? request.body : "";
        const header = request.headers["x-hub-signature-256"];
        if (!verifyMeta(whatsapp.appSecret, raw, typeof header === "string" ? header : undefined)) {
          return reply.code(403).send({ error: "invalid signature" });
        }
        let payload: unknown;
        try {
          payload = JSON.parse(raw);
        } catch {
          return reply.code(400).send({ error: "invalid JSON" });
        }
        const entries = (payload as { entry?: { changes?: { value?: { statuses?: WhatsAppStatus[] } }[] }[] }).entry ?? [];
        for (const entry of entries) {
          for (const change of entry.changes ?? []) {
            for (const status of change.value?.statuses ?? []) {
              const [incidentId, order] = (status.biz_opaque_callback_data ?? "").split(":");
              if (!incidentId || !order) continue;
              if (status.status === "delivered") await conductor.applyDelivery(incidentId, Number(order), "delivered");
              else if (status.status === "read") await conductor.applyDelivery(incidentId, Number(order), "read");
              else if (status.status === "failed") {
                // Meta accepted the reply buttons and refused them later, for the closed 24 h window: resend as the template.
                if (status.errors?.some((e) => e.code === WINDOW_CLOSED_CODE) && (await conductor.resendOutsideWindow(incidentId, Number(order)))) continue;
                const detail = status.errors?.[0]?.title ?? "WhatsApp não conseguiu entregar";
                await conductor.applyDelivery(incidentId, Number(order), "failed", detail);
              }
            }
          }
        }
        let inbound: InboundMessage[] = [];
        try {
          inbound = parseInbound(payload);
          // The Meta app can be shared with another number: only what was sent to ours is ours to answer.
          if (whatsapp.phoneNumberId) inbound = inbound.filter((m) => m.phoneNumberId === whatsapp.phoneNumberId);
        } catch (error) {
          app.log.error({ err: error }, "whatsapp inbound payload could not be read");
        }
        if (inbound.length && whatsapp.onMessages) {
          // answer Meta at once; the agent can take seconds
          void whatsapp.onMessages(inbound).catch((error) => app.log.error({ err: error }, "whatsapp inbound failed"));
        }
        return reply.code(200).send({ ok: true });
      });
    }
  });
}
