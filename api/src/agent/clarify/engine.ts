import type { PeopleDirectory } from "../../voice/store.js";
import type { WhatsAppGateway } from "../channels/whatsapp/gateway.js";
import { oneLine } from "../proactive/compose.js";
import type { AgentStore } from "../store.js";
import { askText } from "./choice.js";
import type { ClarifyPort } from "./port.js";

export const CLARIFY_TEMPLATE = "agente_pergunta";
const WINDOW_MS = 24 * 3600_000;

export interface ClarifyDeps {
  /** Every Seu José this deployment serves (mode "0": the fixed one; evaluator mode: the active demo persons). */
  personIds: () => Promise<string[]>;
  directory: PeopleDirectory;
  clarify: ClarifyPort;
  store: AgentStore;
  gateway?: WhatsAppGateway;
  now: () => Date;
  log?: (message: string) => void;
}

/**
 * One pass: for each held medicine message, ask the first checker who accepted WhatsApp and turned it on. The
 * question is claimed (unique per message and caregiver) before it is sent, so several workers never ask twice.
 * A failed send keeps the claim but marks the question skipped (so the next message is never read as an answer to a question the caregiver did not see); the one-time link remains the fallback. One open question per checker at a time. Never throws, never logs a phone or a message.
 */
export async function runClarifications(d: ClarifyDeps): Promise<{ asked: number }> {
  const log = d.log ?? (() => {});
  let asked = 0;
  if (!d.gateway) return { asked };
  const now = d.now();
  let personIds: string[];
  try {
    personIds = await d.personIds();
  } catch (error) {
    log(`clarify: the people to serve could not be listed (${error instanceof Error ? error.name : "error"})`);
    return { asked };
  }
  for (const personId of personIds) {
    try {
      const held = await d.clarify.held(personId);
      const caregivers = await d.directory.caregivers(personId);
      let checker: (typeof caregivers)[number] | undefined;
      for (const cg of caregivers) {
        if (!cg.is_checker || cg.consents_whatsapp === false) continue;
        if ((await d.store.getPrefs(cg.id)).whatsapp) { checker = cg; break; }
      }
      if (!checker) continue;
      // A question whose message is no longer held was resolved elsewhere (the one-time link, another person): close it.
      const heldIds = new Set(held.map((h) => h.eventId));
      for (let open = await d.store.openClarificationFor(checker.id, now); open && !heldIds.has(open.eventId); open = await d.store.openClarificationFor(checker.id, now)) {
        await d.store.updateClarification(open.eventId, checker.id, { status: "skipped" });
      }
      for (const h of held) {
        let claimed = false;
        try {
          // One question at a time: an answer such as "1" must mean exactly one open question.
          if (await d.store.openClarificationFor(checker.id, now)) break;
          if (!(await d.store.claimClarification({ eventId: h.eventId, personId, caregiverId: checker.id, options: h.options, quote: h.quote, askedAt: now }))) continue;
          claimed = true;
          const text = askText(h.quote, h.options);
          const last = await d.store.lastInbound(checker.id);
          const open = !!last && now.getTime() - last.getTime() < WINDOW_MS;
          const sent = open ? await d.gateway.sendText(checker.phone, text) : await d.gateway.sendTemplate(checker.phone, CLARIFY_TEMPLATE, "pt_BR", [oneLine(text)]);
          if (sent.ok) asked++;
          else {
            log(`clarify: whatsapp failed (${sent.error})`);
            await d.store.updateClarification(h.eventId, checker.id, { status: "skipped" });
          }
        } catch (error) {
          if (claimed) await d.store.updateClarification(h.eventId, checker.id, { status: "skipped" }).catch(() => {});
          log(`clarify: ask for ${checker.id} failed${claimed ? " (already claimed, not retried)" : ""} (${error instanceof Error ? error.name : "error"})`);
        }
      }
    } catch (error) {
      log(`clarify: person ${personId} failed (${error instanceof Error ? error.name : "error"})`);
    }
  }
  return { asked };
}
