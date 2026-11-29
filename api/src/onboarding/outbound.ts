import type { WhatsAppGateway } from "../agent/channels/whatsapp/gateway.js";
import { phoneKey } from "../agent/channels/whatsapp/phone.js";
import { spParts } from "../agent/time.js";
import type { Repository } from "../db/repository.js";
import type { Notifier } from "../voice/providers.js";

/**
 * Evaluator mode (ONBOARDING_REQUIRED=1): who may get a WhatsApp message or a call, and how many per day.
 *
 * - WhatsApp goes only to the verified owner of an ACTIVE demo person: the number that confirmed the signup
 *   (`demo.owner_phone_key`). Any other member of the family, and the "outra pessoa" of the signup, gets calls only.
 * - Every demo person (Seu José) has its own daily budget, counted per São Paulo day (UTC-3): 200 WhatsApp messages
 *   and 20 calls. Over it, the message or the call is skipped and logged (never with the phone number).
 *
 * The counts live in this process's memory: evaluator mode runs one API process (the signup's pending codes are in
 * memory too), the caps are a brake against a loop or abuse rather than billing, and a restart that forgets them
 * gives at most one extra day's budget. MongoDB would add a collection to both repositories for no real gain.
 */
export const WHATSAPP_PER_ELDER_PER_DAY = 200;
export const CALLS_PER_ELDER_PER_DAY = 20;

export type OutboundKind = "whatsapp" | "call";
export type WhatsAppVerdict = "ok" | "not_owner" | "daily_limit";

/** Sends per demo person and kind, for the current São Paulo day only (older days are forgotten). */
export class DailyCaps {
  private day = "";
  private readonly counts = new Map<string, number>();

  constructor(private readonly limits: Record<OutboundKind, number>, private readonly now: () => Date) {}

  /** Takes one of the day's sends; false (and nothing taken) when the day's budget is spent. */
  take(personId: string, kind: OutboundKind): boolean {
    const { ymd } = spParts(this.now());
    if (ymd !== this.day) {
      this.day = ymd;
      this.counts.clear();
    }
    const key = `${kind}|${personId}`;
    const used = this.counts.get(key) ?? 0;
    if (used >= this.limits[kind]) return false;
    this.counts.set(key, used + 1);
    return true;
  }
}

export interface OutboundGate {
  /** The active demo person whose verified owner is this phone (any spelling), if any. Unique among active ones. */
  ownerOf(phone: string): Promise<string | undefined>;
  /** True when `phone` is the verified owner of `personId` and that demo person is active. */
  isOwner(personId: string, phone: string): Promise<boolean>;
  /** Takes one send of the day from `personId`'s budget; false (logged) when it is spent. */
  take(personId: string, kind: OutboundKind): boolean;
  /** `isOwner`, then one WhatsApp of the day. */
  whatsapp(personId: string, phone: string): Promise<WhatsAppVerdict>;
}

export function createOutboundGate(o: {
  repo: Pick<Repository, "getPerson" | "findActiveDemoPersonByOwnerPhone">;
  now: () => Date;
  limits?: Partial<Record<OutboundKind, number>>;
  log?: (message: string) => void;
}): OutboundGate {
  const limits = { whatsapp: o.limits?.whatsapp ?? WHATSAPP_PER_ELDER_PER_DAY, call: o.limits?.call ?? CALLS_PER_ELDER_PER_DAY };
  const caps = new DailyCaps(limits, o.now);
  const log = o.log ?? (() => {});

  const gate: OutboundGate = {
    async ownerOf(phone) {
      if (!phoneKey(phone)) return undefined;
      return (await o.repo.findActiveDemoPersonByOwnerPhone(phone))?.person_id;
    },
    async isOwner(personId, phone) {
      const demo = (await o.repo.getPerson(personId))?.demo;
      const key = phoneKey(phone);
      return !!demo?.active && !!demo.owner_phone_key && key === demo.owner_phone_key;
    },
    take(personId, kind) {
      if (caps.take(personId, kind)) return true;
      log(`outbound: daily ${kind === "whatsapp" ? "WhatsApp" : "call"} limit (${limits[kind]}) reached for ${personId}, skipped`);
      return false;
    },
    async whatsapp(personId, phone) {
      if (!(await gate.isOwner(personId, phone))) return "not_owner";
      return gate.take(personId, "whatsapp") ? "ok" : "daily_limit";
    },
  };
  return gate;
}

const REFUSED = { ok: false as const, error: "recipient_not_allowed" };
const OVER_LIMIT = { ok: false as const, error: "daily_limit" };

/**
 * The agent's WhatsApp gateway in evaluator mode: a message goes out only to the verified owner of an active demo
 * person, and counts against that Seu José's day. The callers pick the recipients per Seu José (the directory gives
 * WhatsApp consent only to the owner); this is the last check before Meta.
 */
export function ownersOnlyGateway(inner: WhatsAppGateway, gate: OutboundGate, log: (message: string) => void = () => {}): WhatsAppGateway {
  async function refusal(to: string) {
    const personId = await gate.ownerOf(to);
    if (!personId) {
      log("whatsapp: refused, not the verified owner of an active Seu José");
      return REFUSED;
    }
    return gate.take(personId, "whatsapp") ? undefined : OVER_LIMIT;
  }
  return {
    async sendText(to, text) { return (await refusal(to)) ?? inner.sendText(to, text); },
    async sendTemplate(to, template, language, params) { return (await refusal(to)) ?? inner.sendTemplate(to, template, language, params); },
    downloadMedia: (mediaId) => inner.downloadMedia(mediaId),
    sent: () => inner.sent(),
  };
}

/**
 * The active-listening family messages in evaluator mode: only to the verified owner of the elder the message is
 * about (a doctor's number counts only when it is that owner's, as the seeded doctors are). Counted per Seu José.
 */
export function ownersOnlyNotifier(inner: Notifier, gate: OutboundGate, log: (message: string) => void = () => {}): Notifier {
  return {
    async send(to, text, ctx) {
      if (!ctx) return REFUSED;
      const verdict = await gate.whatsapp(ctx.elderId, to.phone);
      if (verdict === "not_owner") {
        log(`whatsapp: refused for ${ctx.elderId}, not its verified owner`);
        return REFUSED;
      }
      if (verdict === "daily_limit") return OVER_LIMIT;
      return inner.send(to, text, ctx);
    },
  };
}
