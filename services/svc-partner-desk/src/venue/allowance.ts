const MINUTE = 60_000;

/** A fixed amount a minute that nobody else can use, and in it a fixed amount for each one who asks. It never lends. */
export class Allowance {
  private spent: { at: number; key: string; weight: number }[] = [];
  constructor(
    private readonly perMinute: number,
    private readonly perKey: number,
  ) {}

  /** Takes the weight, or says how many milliseconds are left until it fits. */
  take(key: string, weight: number): { ok: true; entry: { weight: number } } | { ok: false; retryInMs: number; own: boolean } {
    const now = performance.now();
    this.spent = this.spent.filter((s) => s.at > now - MINUTE);
    const own = this.spent.filter((s) => s.key === key);
    for (const [list, most, isOwn] of [
      [own, this.perKey, true],
      [this.spent, this.perMinute, false],
    ] as const) {
      let over = list.reduce((sum, s) => sum + s.weight, 0) + weight - most;
      if (over <= 0) continue;
      for (const s of list) {
        over -= s.weight;
        if (over <= 0) return { ok: false, retryInMs: s.at + MINUTE - now, own: isOwn };
      }
      return { ok: false, retryInMs: MINUTE, own: isOwn };
    }
    const entry = { at: now, key, weight };
    this.spent.push(entry);
    return { ok: true, entry };
  }
}

const TRIES = 3;

/**
 * Requests that fail cost everybody a part of the shared limit. Each account may fail three times, and once a minute after
 * that. Something that worked, and cost the account itself something, clears it.
 */
export class Failures {
  private readonly by = new Map<string, { left: number; at: number }>();

  private state(key: string): { left: number; at: number } {
    const now = performance.now();
    const s = this.by.get(key) ?? { left: TRIES, at: now };
    const gained = Math.floor((now - s.at) / MINUTE);
    return gained > 0 ? { left: Math.min(TRIES, s.left + gained), at: s.at + gained * MINUTE } : s;
  }

  /** Seconds until this account may try again. 0: now. */
  waitOf(key: string): number {
    const s = this.state(key);
    return s.left > 0 ? 0 : Math.max(1, Math.ceil((s.at + MINUTE - performance.now()) / 1_000));
  }
  /** Whether anything failed lately. */
  any(key: string): boolean {
    return this.state(key).left < TRIES;
  }
  failed(key: string): void {
    if (this.by.size > 50_000) for (const [k] of this.by) if (this.state(k).left === TRIES) this.by.delete(k);
    const s = this.state(key);
    this.by.set(key, { left: s.left - 1, at: s.left === TRIES ? performance.now() : s.at });
  }
  cleared(key: string): void {
    this.by.delete(key);
  }
}
