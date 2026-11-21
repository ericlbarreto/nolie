import type { FastifyInstance } from "fastify";
import type { EscalationConductor } from "../alerts/escalation/conductor.js";
import { verifyMeta, verifyTwilio } from "../alerts/escalation/providers/signatures.js";
import type { IncidentService } from "../alerts/incident/service.js";

export interface WebhookOptions {
  twilio?: { authToken: string; publicBaseUrl: string };
  whatsapp?: { appSecret: string; verifyToken: string };
}

interface WhatsAppStatus {
  id?: string;
  status?: string;
  biz_opaque_callback_data?: string;
  errors?: { title?: string }[];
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
        const url = `${twilio.publicBaseUrl.replace(/\/$/, "")}${request.url}`;
        return verifyTwilio(twilio.authToken, url, params, typeof header === "string" ? header : undefined) ? params : undefined;
      };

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
                const detail = status.errors?.[0]?.title ?? "WhatsApp não conseguiu entregar";
                await conductor.applyDelivery(incidentId, Number(order), "failed", detail);
              }
            }
          }
        }
        return reply.code(200).send({ ok: true });
      });
    }
  });
}
