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

  /** Hits of `key` in the window ending at `now`. */
  count(key: string, now: Date): number {
    return this.live(key, now).length;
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

/**
 * Sign-up limits. Starts (a code shown) are capped per client IP and over everyone (`startsPerHour`, large);
 * the hourly signup cap (`perHour`) counts only CONFIRMED signups, so a script that only starts cannot use it up.
 */
export class SignupLimits {
  private readonly perIp: SlidingWindow;
  private readonly starts: SlidingWindow;
  private readonly signups: SlidingWindow;

  constructor(o: { perHour: number; perIpPerHour: number; startsPerHour: number }) {
    this.perIp = new SlidingWindow(o.perIpPerHour, HOUR_MS);
    this.starts = new SlidingWindow(o.startsPerHour, HOUR_MS);
    this.signups = new SlidingWindow(o.perHour, HOUR_MS);
  }

  /** True (and counted) when one more start is allowed. Refused while the hour's signups are used up. */
  tryStart(ip: string, now: Date): boolean {
    if (!this.canConfirm(now) || !this.perIp.allowed(ip, now) || !this.starts.allowed(GLOBAL, now)) return false;
    this.perIp.record(ip, now);
    this.starts.record(GLOBAL, now);
    return true;
  }

  canConfirm(now: Date): boolean {
    return this.signups.allowed(GLOBAL, now);
  }

  /** A signup was created. */
  confirmed(now: Date): void {
    this.signups.record(GLOBAL, now);
  }
}
