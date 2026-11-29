/** At most `limit` hits per key in any window of `windowMs`. Memory only; old hits are dropped as it goes. */
export class SlidingWindow {
  private hits = new Map<string, number[]>();

  constructor(private readonly limit: number, private readonly windowMs: number) {}

  private live(key: string, now: Date): number[] {
    const from = now.getTime() - this.windowMs;
    const kept = (this.hits.get(key) ?? []).filter((t) => t > from);
    if (kept.length) this.hits.set(key, kept);
    else this.hits.delete(key);
    return kept;
  }

  allowed(key: string, now: Date): boolean {
    return this.live(key, now).length < this.limit;
  }

  record(key: string, now: Date): void {
    this.hits.set(key, [...this.live(key, now), now.getTime()]);
    // Keep the map small: forget keys whose hits are all old.
    if (this.hits.size > 1000) for (const k of [...this.hits.keys()]) this.live(k, now);
  }
}

const HOUR_MS = 3_600_000;
const GLOBAL = "*";

/** Sign-ups per hour, per IP address and over everyone. Only an accepted sign-up counts. */
export class SignupLimits {
  private readonly perIp: SlidingWindow;
  private readonly global: SlidingWindow;

  constructor(o: { perHour: number; perIpPerHour: number }) {
    this.perIp = new SlidingWindow(o.perIpPerHour, HOUR_MS);
    this.global = new SlidingWindow(o.perHour, HOUR_MS);
  }

  /** True (and counted) when both limits allow one more. */
  tryTake(ip: string, now: Date): boolean {
    if (!this.perIp.allowed(ip, now) || !this.global.allowed(GLOBAL, now)) return false;
    this.perIp.record(ip, now);
    this.global.record(GLOBAL, now);
    return true;
  }
}
