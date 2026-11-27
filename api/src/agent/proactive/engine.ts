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
  personIds: () => string[];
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
  for (const personId of d.personIds()) {
    const data = d.data(personId);
    const [person, caregivers, candidates] = await Promise.all([data.personName(), d.directory.caregivers(personId), detect(data, now)]);
    for (const c of candidates) {
      for (const cg of caregivers) {
        try {
          const prefs = await d.store.getPrefs(cg.id);
          const whatsapp = prefs.whatsapp && cg.consents_whatsapp !== false && !!d.gateway;
          if (!prefs.feed && !whatsapp) continue;
          const decision = decide({ cfg: d.policy, now, sentToday: await d.store.countNudgesToday(cg.id, ymd) });
          if (!decision.send) { skipped++; continue; }
          const id = `${cg.id}|${c.kind}|${c.key}`;
          if (!(await d.store.claimNudge({ id, caregiverId: cg.id, personId, kind: c.kind, day: ymd, at: now }))) continue;
          const text = compose(c, person);
          const channels: string[] = [];
          const results: Record<string, string> = {};
          if (prefs.feed) {
            await d.feed.append(personId, cg.id, text, now);
            channels.push("feed");
            results.feed = "ok";
          }
          if (whatsapp && d.gateway) {
            const last = await d.store.lastInbound(cg.id);
            const open = !!last && now.getTime() - last.getTime() < WINDOW_MS;
            const sent = open ? await d.gateway.sendText(cg.phone, text) : await d.gateway.sendTemplate(cg.phone, TEMPLATE, "pt_BR", [oneLine(text)]);
            channels.push(open ? "whatsapp_text" : "whatsapp_template");
            results.whatsapp = sent.ok ? "ok" : sent.error;
            if (!sent.ok) log(`proactive: whatsapp failed (${sent.error})`);
          }
          await d.store.recordNudge(id, { text, channels, results });
          delivered++;
        } catch (error) {
          log(`proactive: ${c.kind} for ${cg.id} failed (${error instanceof Error ? error.message : String(error)})`);
        }
      }
    }
  }
  return { delivered, skipped };
}
