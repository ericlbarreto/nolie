import { randomBytes } from "node:crypto";
import { phoneKey, samePhone } from "../agent/channels/whatsapp/phone.js";
import { DuplicateKeyError, type Repository } from "../db/repository.js";
import { seedDemoPersonFamily } from "../db/seed.js";
import type { DemoInfo, Person } from "../db/types.js";
import {
  hashAccessCode, hashVerificationCode, newAccessCode, newVerificationCode, ownerPhoneFromWaId, randomId, VERIFY_TTL_MS, waLink,
} from "./codes.js";
import { SignupLimits, SlidingWindow } from "./limits.js";
import { seedFallHistory } from "./seed-history.js";

/** Evaluator mode settings (from `ONBOARDING_REQUIRED=1` and the variables next to it). */
export interface OnboardingSettings {
  /** ACCESS_SECRET: the HMAC key of the verification and access codes. */
  secret: string;
  /** AGENT_WHATSAPP_NUMBER, E.164 ("+55..."). */
  whatsappNumber: string;
  /** DEMO_MAX_ACTIVE */
  maxActive: number;
  /** SIGNUPS_PER_HOUR: confirmed signups per hour over everyone. */
  signupsPerHour: number;
  /** SIGNUPS_PER_IP_PER_HOUR: starts per client IP per hour. */
  signupsPerIpPerHour: number;
  /** STARTS_PER_HOUR: starts per hour over everyone (confirmed or not). */
  startsPerHour: number;
  /** TRUST_PROXY_HOPS: proxies trusted for X-Forwarded-For (read by `buildApp`). Default 1. */
  trustProxyHops?: number;
  /** DEMO_TTL_DAYS: how long a demo lasts; an `.ics` link inside a WhatsApp message is valid this long. Default 14. */
  demoTtlDays?: number;
  /** DEMO_ADMIN_TOKEN: the bearer of `POST /api/admin/demo/reset`. Unset = the route does not exist. */
  adminToken?: string;
}

/** What the evaluator typed on `/comecar`. There is no WhatsApp field: the number that confirms is the owner's. */
export interface SignupForm {
  name: string;
  /** The person who gets the call instead of the evaluator. */
  callee: { name: string; phone: string } | null;
  wait_s: number;
  address: string;
  city: string;
}

/** The session the screen keeps. `access_code` is shown once and never stored in clear. */
export interface SessionPayload {
  person_id: string;
  caregiver_id: string;
  device_id: string;
  access_code: string;
  /**
   * The last four digits of the WhatsApp that confirmed ("•••7777"): someone who guessed a live code would own
   * the signup, so the screen shows "Confirmado pelo número •••7777. Não é você? Sair".
   */
  confirmed_phone_masked: string;
}

/** "•••7777": the last four digits of a phone. */
export const maskLast4 = (phone: string): string => `•••${phone.replace(/\D/g, "").slice(-4)}`;

/** What the onboarding needs of the voice module (absent when it is not running). */
export interface VoiceSide {
  /**
   * Medicines, the doctors (with the evaluator's number) and the home address of a new demo person, and the week of
   * recados it already lived (`history`: the evaluator's caregiver id and the signup time; seed-history.ts).
   */
  seed(personId: string, o: { doctorPhone: string; address: string; city: string; history?: { ownerId: string; now: Date } }): Promise<void>;
  /** Erases everything the voice module and the agent keep about this elder. */
  retire(personId: string, caregiverIds: string[]): Promise<void>;
}

type Ids = Omit<SessionPayload, "access_code" | "confirmed_phone_masked">;

export type PendingView =
  | { status: "waiting" | "expired" | "slots_full" }
  | { status: "done" }
  | ({ status: "done" } & SessionPayload)
  | { status: "phone_in_use"; can_enter: boolean };

type Status = "waiting" | "creating" | "done" | "phone_in_use" | "slots_full" | "entered" | "expired";

interface Pending {
  id: string;
  codeHash: string;
  form: SignupForm;
  expiresAt: Date;
  status: Status;
  /** When the WhatsApp message confirmed it, and the `phoneKey` of who sent it. */
  verifiedAt?: Date;
  fromKey?: string;
  /** The confirming number as kept (E.164 with the ninth digit). */
  phone?: string;
  /** The demo person it opens (new, or the existing one for `phone_in_use`). */
  personId?: string;
  /** Handed to the screen once, then dropped. */
  result?: SessionPayload;
}

export const REPLY_DONE = "Pronto! Pode voltar para a tela.";
export const REPLY_PHONE_IN_USE = "Este número já tem um cadastro. Se foi você que pediu, volte à tela e toque em Entrar no meu cadastro. Se não foi você, ignore esta mensagem.";
export const REPLY_INVALID = "Esse código não vale mais. Gere um novo na tela.";
export const REPLY_SLOTS_FULL = "As vagas de teste acabaram. Fale com a equipe.";
export const REPLY_TOO_MANY = "Muitos cadastros nesta hora. Tente de novo em alguns minutos.";
const REPLY_FAILED = "Não consegui concluir o cadastro agora. Mande a mensagem de novo em instantes.";

/** After the WhatsApp confirmation, the screen has this long to read the session or to enter the existing signup. */
const AFTER_VERIFY_MS = 10 * 60_000;
/** A pending signup is forgotten this long after it stopped being usable (so the screen reads its last status). */
const KEEP_MS = 10 * 60_000;
/** Wrong codes one WhatsApp number may send per hour before its "NOLIE" messages are ignored. */
const GUESSES_PER_HOUR = 5;
/** Wrong codes per hour over every sender above which a warning is logged (someone may be guessing live codes). No block. */
export const WRONG_GUESS_ALERT_PER_HOUR = 50;
const HOUR_MS = 3_600_000;

export type StartResult =
  | { ok: true; pending_id: string; code: string; wa_link: string; expires_in_s: number }
  | { ok: false; error: "too_many_signups" | "slots_full" };

/**
 * The evaluator signup with inverted verification: the screen shows a 6-digit code, the evaluator SENDS
 * "NOLIE <code>" to Nolie's WhatsApp, and that message proves the number and creates their own Seu José.
 * Pending signups live in this process only (10 minutes; only the HMAC of the code is kept).
 */
export class Onboarding {
  private readonly pendings = new Map<string, Pending>();
  private readonly limits: SignupLimits;
  private readonly guesses = new SlidingWindow(GUESSES_PER_HOUR, HOUR_MS);
  private readonly allGuesses = new SlidingWindow(Infinity, HOUR_MS);
  private lastGuessAlert?: Date;
  private readonly retireListeners: Array<(personId: string) => void> = [];

  constructor(private readonly o: {
    repo: Repository;
    settings: OnboardingSettings;
    now: () => Date;
    voice: () => VoiceSide | undefined;
    /** What this process keeps outside the databases: the wristbands' fall clips, the phone's last location. */
    local?: { forget(personId: string, deviceIds: string[]): void };
    log?: (message: string) => void;
  }) {
    this.limits = new SignupLimits({ perHour: o.settings.signupsPerHour, perIpPerHour: o.settings.signupsPerIpPerHour, startsPerHour: o.settings.startsPerHour });
  }

  get whatsappNumber(): string { return this.o.settings.whatsappNumber; }

  async slotsLeft(): Promise<number> {
    return Math.max(0, this.o.settings.maxActive - (await this.o.repo.listActiveDemoPersonIds()).length);
  }

  async start(form: SignupForm, ip: string): Promise<StartResult> {
    const now = this.o.now();
    this.sweep(now);
    if ((await this.slotsLeft()) === 0) return { ok: false, error: "slots_full" };
    if (!this.limits.tryStart(ip, now)) return { ok: false, error: "too_many_signups" };
    // Two live signups never share a code: the WhatsApp message would not know which one it confirms.
    const live = new Set([...this.pendings.values()].map((p) => p.codeHash));
    let code = newVerificationCode();
    while (live.has(hashVerificationCode(this.o.settings.secret, code))) code = newVerificationCode();
    const id = randomBytes(16).toString("base64url");
    this.pendings.set(id, { id, codeHash: hashVerificationCode(this.o.settings.secret, code), form, expiresAt: new Date(now.getTime() + VERIFY_TTL_MS), status: "waiting" });
    return { ok: true, pending_id: id, code, wa_link: waLink(this.o.settings.whatsappNumber, code), expires_in_s: VERIFY_TTL_MS / 1000 };
  }

  /** What the screen sees while it waits. The session comes out once only. */
  status(pendingId: string): PendingView {
    const now = this.o.now();
    this.sweep(now);
    const p = this.pendings.get(pendingId);
    if (!p) return { status: "expired" };
    switch (p.status) {
      case "waiting": return now < p.expiresAt ? { status: "waiting" } : { status: "expired" };
      case "expired": return { status: "expired" };
      case "creating": return { status: "waiting" };
      case "slots_full": return { status: "slots_full" };
      case "phone_in_use": return { status: "phone_in_use", can_enter: this.withinVerify(p, now) };
      case "entered": return { status: "done" };
      case "done": {
        const result = p.result;
        p.result = undefined;
        return result && this.withinVerify(p, now) ? { status: "done", ...result } : { status: "done" };
      }
    }
  }

  /** The number already owns an active signup: a new access code for that one (once, within 10 minutes). */
  async enter(pendingId: string): Promise<SessionPayload | undefined> {
    const now = this.o.now();
    const p = this.pendings.get(pendingId);
    if (!p || p.status !== "phone_in_use" || !p.personId || !this.withinVerify(p, now)) return undefined;
    // Taken before any await, so two enters at once give one session; given back if the database fails.
    p.status = "entered";
    const accessCode = newAccessCode();
    let ids: Ids | undefined;
    try {
      // The existing signup was retired meanwhile: nothing to enter, and the screen must not wait for a session.
      ids = (await this.o.repo.addDemoAccessHash(p.personId, hashAccessCode(this.o.settings.secret, accessCode))) ? await this.ids(p.personId) : undefined;
    } catch (error) {
      p.status = "phone_in_use";
      throw error;
    }
    if (!ids) {
      p.status = "expired";
      return undefined;
    }
    return { ...ids, access_code: accessCode, confirmed_phone_masked: maskLast4(p.phone ?? "") };
  }

  /**
   * A "NOLIE <code>" message from the WhatsApp id `waId`. Returns the reply to send back, or undefined to stay
   * silent (a sender who already guessed wrong too often).
   */
  async confirm(waId: string, code: string): Promise<string | undefined> {
    const now = this.o.now();
    this.sweep(now);
    const key = phoneKey(waId);
    if (!this.guesses.allowed(key, now)) return undefined;
    const hash = hashVerificationCode(this.o.settings.secret, code);
    const p = [...this.pendings.values()].find((x) => x.codeHash === hash);
    if (!p || (p.status === "waiting" && now >= p.expiresAt)) {
      this.wrongGuess(key, now);
      return REPLY_INVALID;
    }
    if (p.status !== "waiting") {
      // A repeated message from the same sender hears the same answer; anyone else is told the code is used.
      if (p.fromKey === key) return p.status === "phone_in_use" ? REPLY_PHONE_IN_USE : p.status === "slots_full" ? REPLY_SLOTS_FULL : p.status === "creating" || p.status === "expired" ? undefined : REPLY_DONE;
      this.wrongGuess(key, now);
      return REPLY_INVALID;
    }
    // Taken before any await: a second delivery of the same code cannot start a second creation.
    p.status = "creating";
    p.fromKey = key;
    p.verifiedAt = now;
    const phone = ownerPhoneFromWaId(waId);
    p.phone = phone;
    const backToWaiting = () => {
      p.status = "waiting";
      p.fromKey = undefined;
      p.verifiedAt = undefined;
      p.phone = undefined;
    };
    try {
      if (await this.markIfInUse(p, phone)) return REPLY_PHONE_IN_USE;
      if ((await this.slotsLeft()) === 0) {
        p.status = "slots_full";
        return REPLY_SLOTS_FULL;
      }
      // The hour's confirmed signups are used up: the code stays valid, a later message can still confirm it.
      if (!this.limits.canConfirm(now)) {
        backToWaiting();
        return REPLY_TOO_MANY;
      }
      p.result = await this.create(p.form, phone, now);
      this.limits.confirmed(now);
      p.personId = p.result.person_id;
      p.status = "done";
      return REPLY_DONE;
    } catch (error) {
      // Another signup of the same number got in first (the unique owner phone).
      if (error instanceof DuplicateKeyError && (await this.markIfInUse(p, phone).catch(() => false))) return REPLY_PHONE_IN_USE;
      this.o.log?.(`onboarding: signup not created (${error instanceof Error ? error.name : "error"})`);
      backToWaiting();
      return REPLY_FAILED;
    }
  }

  /** The demo person an access code opens, active or not (`demo.active` says which). */
  async personOfAccess(accessCode: string): Promise<Person | undefined> {
    return this.o.repo.findDemoPersonByAccessHash(hashAccessCode(this.o.settings.secret, accessCode));
  }

  /** The ids of the evaluator's session, and "used now". Undefined when the code opens no active demo person. */
  async session(accessCode: string): Promise<Ids | undefined> {
    const person = await this.personOfAccess(accessCode);
    if (!person?.demo?.active) return undefined;
    await this.o.repo.touchDemoPerson(person.person_id, this.o.now());
    return this.ids(person.person_id);
  }

  /**
   * Removes an evaluator's Seu José everywhere. Inactive FIRST: from then on the access code opens nothing (no
   * route, no live socket), so the phone still listening cannot write while the rest is erased. Then the live
   * sockets close, then the erase (`finishRetire`). Safe to run again after a crash: `leave` accepts an inactive
   * code, and the expiry sweep runs `finishRetire` again on every recently deactivated person.
   */
  async retire(personId: string): Promise<void> {
    await this.o.repo.deactivateDemoPerson(personId, this.o.now());
    for (const listener of this.retireListeners) {
      try { listener(personId); } catch { /* a listener never stops the retirement */ }
    }
    await this.finishRetire(personId);
  }

  /**
   * The erase of an already inactive demo person (no deactivation, no listeners): the voice and agent data (it
   * needs the caregiver ids, which the incident side deletes), the fall clips and the last location (they need the
   * wristband ids, deleted with the incident data), and last `retireDemoPerson`. What the erase needs is deleted
   * last, so a run after a crash still finds it. Idempotent; the expiry sweep runs it again to remove rows an
   * analysis still in flight wrote after the leave. Does nothing to an active demo person or a regular person.
   */
  async finishRetire(personId: string): Promise<void> {
    const demo = (await this.o.repo.getPerson(personId))?.demo;
    if (!demo || demo.active) return;
    const [memberships, devices] = await Promise.all([this.o.repo.listMemberships(personId), this.o.repo.listDevicesByPerson(personId)]);
    await this.o.voice()?.retire(personId, memberships.map((m) => m.caregiver_id));
    this.o.local?.forget(personId, devices.map((d) => d.device_id));
    await this.o.repo.retireDemoPerson(personId, this.o.now());
  }

  /**
   * Admin reset: every active demo person is retired, every inactive one is erased again (any age), and every pending
   * signup is dropped (a code on a screen stops working). Each person is tried on its own; a failure only counts.
   */
  async resetAll(): Promise<{ retired: number; finished: number; failed: number }> {
    this.pendings.clear();
    const result = { retired: 0, finished: 0, failed: 0 };
    const active = await this.o.repo.listActiveDemoPersonIds();
    const done = new Set<string>();
    for (const personId of active) {
      try {
        // Read again: the person may have left since the listing (then the second pass erases it).
        if (!(await this.o.repo.getPerson(personId))?.demo?.active) continue;
        done.add(personId);
        await this.retire(personId);
        result.retired++;
      } catch (error) {
        result.failed++;
        this.o.log?.(`admin reset: ${personId} not retired (${error instanceof Error ? error.name : "error"})`);
      }
    }
    for (const personId of await this.o.repo.listInactiveDemoPersonIdsSince(new Date(0))) {
      if (done.has(personId)) continue;
      try {
        await this.finishRetire(personId);
        result.finished++;
      } catch (error) {
        result.failed++;
        this.o.log?.(`admin reset: ${personId} not finished (${error instanceof Error ? error.name : "error"})`);
      }
    }
    // A signup started while the reset ran must not survive it either.
    this.pendings.clear();
    return result;
  }

  /** Called once a demo person is inactive, before its data is erased (the live channels close that elder's sockets). */
  onRetire(listener: (personId: string) => void): void {
    this.retireListeners.push(listener);
  }

  /** Wrong codes over every sender in the last hour. */
  wrongGuessesLastHour(): number {
    return this.allGuesses.count("*", this.o.now());
  }

  /** Counts a wrong code for its sender and over everyone; warns (at most hourly) when the hour looks like guessing. */
  private wrongGuess(key: string, now: Date): void {
    this.guesses.record(key, now);
    this.allGuesses.record("*", now);
    const count = this.allGuesses.count("*", now);
    if (count > WRONG_GUESS_ALERT_PER_HOUR && (!this.lastGuessAlert || now.getTime() - this.lastGuessAlert.getTime() >= HOUR_MS)) {
      this.lastGuessAlert = now;
      this.o.log?.(`onboarding: ${count} wrong verification codes in the last hour (someone may be guessing live codes)`);
    }
  }

  private withinVerify(p: Pending, now: Date): boolean {
    return !!p.verifiedAt && now.getTime() - p.verifiedAt.getTime() < AFTER_VERIFY_MS;
  }

  private async markIfInUse(p: Pending, phone: string): Promise<boolean> {
    const existing = await this.o.repo.findActiveDemoPersonByOwnerPhone(phone);
    if (!existing) return false;
    p.status = "phone_in_use";
    p.personId = existing.person_id;
    return true;
  }

  private async ids(personId: string): Promise<Ids | undefined> {
    const owner = (await this.o.repo.listMemberships(personId)).find((m) => m.role === "owner");
    const device = (await this.o.repo.listDevicesByPerson(personId))[0];
    if (!owner || !device) return undefined;
    return { person_id: personId, caregiver_id: owner.caregiver_id, device_id: device.device_id };
  }

  private async create(form: SignupForm, phone: string, now: Date): Promise<SessionPayload> {
    const personId = randomId("person");
    const caregiverId = randomId("cg");
    const deviceId = randomId("wristband", "-");
    const accessCode = newAccessCode();
    const demo: DemoInfo = { access_hashes: [hashAccessCode(this.o.settings.secret, accessCode)], owner_phone_key: phoneKey(phone), created_at: now, last_used_at: now, active: true };
    // A callee with the evaluator's own number is the evaluator: they get the call themselves.
    const callee = form.callee && !samePhone(form.callee.phone, phone) ? { caregiverId: randomId("cg"), ...form.callee } : null;
    try {
      await seedDemoPersonFamily(this.o.repo, { personId, owner: { caregiverId, name: form.name, phone }, callee, waitS: form.wait_s, address: form.address, deviceId, now, demo });
      // A week already lived (seed-history.ts): yesterday's fall, already resolved by the evaluator, and the recados.
      await seedFallHistory(this.o.repo, { personId, deviceId, owner: { caregiverId, name: form.name }, now });
      await this.o.voice()?.seed(personId, { doctorPhone: phone, address: form.address, city: form.city, history: { ownerId: caregiverId, now } });
    } catch (error) {
      // No half signup: whatever was written is removed (a no-op when the person was never written).
      await this.retire(personId).catch(() => {});
      throw error;
    }
    return { person_id: personId, caregiver_id: caregiverId, device_id: deviceId, access_code: accessCode, confirmed_phone_masked: maskLast4(phone) };
  }

  /** Forgets pending signups nobody can use any more. */
  private sweep(now: Date): void {
    for (const [id, p] of this.pendings) {
      const usableUntil = p.verifiedAt ? p.verifiedAt.getTime() + AFTER_VERIFY_MS : p.expiresAt.getTime();
      if (p.status !== "creating" && usableUntil + KEEP_MS < now.getTime()) this.pendings.delete(id);
    }
  }
}
