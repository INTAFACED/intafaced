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

/**
 * The room for new orders, between the groups. While several ask, each has the same part of it. One that asks alone may use it all but for a last
 * quarter, which waits for the others, so nobody else's first order has to sit out a minute that one busy group has used up.
 */
export class GroupRoom {
  private asked = new Map<string, number>();
  private spent: { at: number; group: string; points: number }[] = [];
  constructor(
    private readonly perMinute: number,
    /** What one step of an order can cost. Every group gets that much, however many there are. */
    private readonly least: number,
  ) {}

  /** Takes `points` for a step that begins, or says in how many milliseconds they fit. `cost` is what the step did cost in the end. */
  take(group: string, points: number, others: boolean): { ok: true; cost: (points: number) => void } | { ok: false; retryInMs: number } {
    const now = performance.now();
    this.spent = this.spent.filter((s) => s.at > now - MINUTE);
    for (const [who, at] of this.asked) if (at <= now - MINUTE) this.asked.delete(who);
    this.asked.set(group, now);
    const part = this.asked.size > 1 ? 1 / this.asked.size : others ? 0.75 : 1;
    const own = this.spent.filter((s) => s.group === group);
    let over = own.reduce((sum, s) => sum + s.points, 0) + points - Math.max(this.least, Math.floor(this.perMinute * part));
    if (over > 0) {
      for (const s of own) if ((over -= s.points) <= 0) return { ok: false, retryInMs: s.at + MINUTE - now };
      return { ok: false, retryInMs: MINUTE };
    }
    const entry = { at: now, group, points };
    this.spent.push(entry);
    return { ok: true, cost: (did) => void (entry.points = did) };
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
