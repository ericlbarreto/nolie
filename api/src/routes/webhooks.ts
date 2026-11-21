import type { FastifyInstance } from "fastify";
import type { EscalationConductor } from "../alerts/escalation/conductor.js";
import { verifyTwilio } from "../alerts/escalation/providers/signatures.js";
import type { IncidentService } from "../alerts/incident/service.js";

export interface WebhookOptions {
  twilio?: { authToken: string; publicBaseUrl: string };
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

    const { twilio } = options;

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
  });
}
