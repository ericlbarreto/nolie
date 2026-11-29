import type { PeopleDirectory } from "../../voice/store.js";
import type { WhatsAppGateway } from "../channels/whatsapp/gateway.js";
import type { AgentData } from "../data.js";
import type { AgentStore } from "../store.js";
import { spParts } from "../time.js";
import { compose, oneLine } from "./compose.js";
import type { FeedPort } from "./feed.js";
import { decide, type PolicyConfig } from "./policy.js";
import { detect } from "./triggers.js";

export const TEMPLATE = "agente_novidade";
const WINDOW_MS = 24 * 3600_000;

export interface EngineDeps {
  /** Every Seu José this deployment serves (mode "0": the fixed one; evaluator mode: the active demo persons). */
  personIds: () => Promise<string[]>;
  data: (personId: string) => AgentData;
  directory: PeopleDirectory;
  store: AgentStore;
  feed: FeedPort;
  gateway?: WhatsAppGateway;
  policy: PolicyConfig;
  now: () => Date;
  log?: (message: string) => void;
}

/**
 * One pass of the proactive engine. Safe to run from several workers: a nudge is claimed with a unique insert
 * before anything is delivered. Never throws for one caregiver's failure.
 */
export async function runProactive(d: EngineDeps): Promise<{ delivered: number; skipped: number }> {
  const log = d.log ?? (() => {});
  let delivered = 0;
  let skipped = 0;
  const now = d.now();
  if (!d.policy.enabled) return { delivered, skipped };
  const { ymd } = spParts(now);
  let personIds: string[];
  try {
    personIds = await d.personIds();
  } catch (error) {
    log(`proactive: the people to serve could not be listed (${error instanceof Error ? error.name : "error"})`);
    return { delivered, skipped };
  }
  for (const personId of personIds) {
    try {
      const data = d.data(personId);
      const [person, caregivers, candidates] = await Promise.all([data.personName(), d.directory.caregivers(personId), detect(data, now)]);
      for (const c of candidates) {
        for (const cg of caregivers) {
          let claimed = false;
          try {
            const prefs = await d.store.getPrefs(cg.id);
            const whatsapp = prefs.whatsapp && cg.consents_whatsapp !== false && !!d.gateway;
            if (!prefs.feed && !whatsapp) continue;
            const decision = decide({ cfg: d.policy, now, sentToday: await d.store.countNudgesToday(cg.id, ymd) });
            if (!decision.send) { skipped++; continue; }
            const id = `${cg.id}|${c.kind}|${c.key}`;
            if (!(await d.store.claimNudge({ id, caregiverId: cg.id, personId, kind: c.kind, day: ymd, at: now }))) continue;
            claimed = true;
            const text = compose(c, person);
            const channels: string[] = [];
            const results: Record<string, string> = {};
            let ok = false;
            if (prefs.feed) {
              await d.feed.append(personId, cg.id, text, now);
              channels.push("feed");
              results.feed = "ok";
              ok = true;
            }
            if (whatsapp && d.gateway) {
              const last = await d.store.lastInbound(cg.id);
              const open = !!last && now.getTime() - last.getTime() < WINDOW_MS;
              channels.push(open ? "whatsapp_text" : "whatsapp_template");
              try {
                const sent = open ? await d.gateway.sendText(cg.phone, text) : await d.gateway.sendTemplate(cg.phone, TEMPLATE, "pt_BR", [oneLine(text)]);
                results.whatsapp = sent.ok ? "ok" : sent.error;
                if (sent.ok) ok = true;
                else log(`proactive: whatsapp failed (${sent.error})`);
              } catch (error) {
                const name = error instanceof Error ? error.name : "error";
                results.whatsapp = `threw_${name}`;
                log(`proactive: whatsapp threw (${name})`);
              }
            }
            await d.store.recordNudge(id, { text, channels, results });
            if (ok) delivered++;
          } catch (error) {
            log(`proactive: ${c.kind} for ${cg.id} failed${claimed ? " (already claimed, not retried)" : ""} (${error instanceof Error ? error.message : String(error)})`);
          }
        }
      }
    } catch (error) {
      log(`proactive: person ${personId} failed (${error instanceof Error ? error.message : String(error)})`);
    }
  }
  return { delivered, skipped };
}
