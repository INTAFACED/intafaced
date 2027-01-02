const MINUTE_MS = 60_000;

/** What one read was counted with. */
export interface Spent {
  readonly atMs: number;
  cost: number;
}

/** What was spent in the last minute, so that the reader stays below the exchange's limits for one address. */
export class MinuteBudget {
  private readonly spent: Spent[] = [];
  private total = 0;

  constructor(private readonly clock: () => number) {}

  private expire(now: number): void {
    for (let first = this.spent[0]; first !== undefined && first.atMs <= now - MINUTE_MS; first = this.spent[0]) {
      this.total -= first.cost;
      this.spent.shift();
    }
  }

  /** How long until this cost fits below the limit; 0 when it fits now. */
  waitMs(cost: number, limit: number): number {
    const now = this.clock();
    this.expire(now);
    let over = this.total + Math.min(cost, limit) - limit;
    if (over <= 0) return 0;
    for (const entry of this.spent) {
      over -= entry.cost;
      if (over <= 0) return entry.atMs + MINUTE_MS - now;
    }
    return MINUTE_MS;
  }

  spend(cost: number): Spent {
    const one = { atMs: this.clock(), cost };
    // Some counters are consulted only when both background queues are waiting.
    this.expire(one.atMs);
    this.spent.push(one);
    this.total += cost;
    return one;
  }

  /** Part of it wasn't needed after all. It goes back to the moment it was taken from, so the rest leaves the minute when it would have. */
  giveBack(one: Spent, unused: number): void {
    const back = Math.max(0, Math.min(unused, one.cost));
    if (this.spent.includes(one)) this.total -= back;
    one.cost -= back;
  }
}
