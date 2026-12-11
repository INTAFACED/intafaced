/**
 * THE BOX'S VENUE WEIGHT, SHARED FAIRLY: Hyperliquid limits each IP by the weight of its requests a minute (1,200), and
 * every tester's reads that leave from the box, and every background job's, share that one address. A reader that paces
 * itself on its own count leaves the sum to grow with every new reader and every new tester: one trading tester spent
 * 1,479 in a minute, and one background watch alone took 480 of the box's idle minute.
 *
 * The budget holds the sum, whoever reads, by two lanes:
 * - `person`: a read a person is waiting for (a request to the door). It goes first, up to `limit` a minute for the
 *   whole box and an account's share for any one account, so one tester can never spend the others' share. An account's
 *   share is the persons' room split evenly between the accounts reading (in the last 60 s, or waiting now), and never
 *   less than `perAccount`: one person alone on the box has all of the persons' room, since one trading desk with its
 *   review, close and stops spends more than 300 a minute on its own, and once a second account reads or waits,
 *   each is held to its half. A read past either waits for room (at most `waitMs`), then is refused without a send.
 * - `background`: a job's read nobody waits for (a watch, a poster, a recon). Background reads together spend at most
 *   `background` a minute, and are refused without a send past it or past `limit`; the job reads that account on its
 *   next round. A read that does not say which lane it is in is background, so a new job never takes a person's share.
 *   Persons and background each leave the other `backgroundFloor`: background never has less of the box than that, so
 *   the balance and margin warnings still run with every desk open, and above it goes only while persons have that much
 *   spare, so a box full of background work never makes a desk wait.
 *
 * Weight is counted as the venue counts it, over the last 60 s: each read's base weight when it is let through, and
 * what its answer added (`settle`) once it came.
 */
export type VenueLane = 'person' | 'background';

export interface VenueWeightBudget {
  /** The most the box spends in any 60 s, persons' reads and background together; under the venue's 1,200 for slack. */
  readonly limit: number;
  /** The most background reads together spend in any 60 s. */
  readonly background: number;
  /** What persons' reads leave for background reads in any 60 s, however many desks are open. */
  readonly backgroundFloor: number;
  /** The least one account's share of the persons' room ever is, however many accounts read: what it may always spend in 60 s. */
  readonly perAccount: number;
  /** How long a person's read waits for room before it is refused. */
  readonly waitMs: number;
}

/** The live venue server's budget (http-server.ts): measured in budget.load.test.ts. */
export const BOX_WEIGHT_BUDGET: VenueWeightBudget = { limit: 1_050, background: 400, backgroundFloor: 200, perAccount: 300, waitMs: 8_000 };

/**
 * What the box keeps longer than a browser does (`HyperliquidTestnetOptions.keepMs`):
 * - an account's fills and funding history 45 s, as its order history: read by jobs and the trade journal, never by a
 *   desk's own figures, which its browser reads;
 * - its fee rates, builder approval, agents, leverage and mode 30 minutes: each changes only by the account's own signed
 *   action, which drops it (`forgetReads`), and every open desk's door asks for them every few seconds. Kept 5 minutes,
 *   50 open desks re-read them 20 times a minute (400 of the box's weight).
 */
export const BOX_HISTORY_KEEP_MS: Readonly<Record<string, number>> = {
  userFillsByTime: 45_000,
  userFunding: 45_000,
  userFees: 1_800_000,
  maxBuilderFee: 1_800_000,
  extraAgents: 1_800_000,
  activeAssetData: 1_800_000,
  userAbstraction: 1_800_000,
};

const WINDOW_MS = 60_000;

interface Spent {
  readonly atMs: number;
  weight: number;
  readonly user: string | null;
  readonly lane: VenueLane;
}

/** Why a read was not let through: the lane's room is spent, and when the oldest weight counted leaves the window. */
export interface BudgetRefusal {
  readonly reason: 'background_share_spent' | 'box_limit' | 'account_share_spent';
  readonly retryInMs: number;
}

export class WeightBudget {
  private readonly spent: Spent[] = [];
  /** Accounts with a person read waiting for room now, by how many: each counts as reading when the shares are split. */
  private readonly waiting = new Map<string, number>();

  constructor(
    readonly budget: VenueWeightBudget,
    private readonly clock: () => Date,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    const { limit, background, backgroundFloor, perAccount, waitMs } = budget;
    if (!(
      limit > 0 &&
      background > 0 &&
      background <= limit &&
      backgroundFloor >= 0 &&
      backgroundFloor <= background &&
      perAccount > 0 &&
      perAccount <= limit - backgroundFloor &&
      waitMs >= 0
    )) {
      throw new Error(
        `a venue weight budget needs 0 <= backgroundFloor <= background <= limit, 0 < perAccount <= limit - backgroundFloor and waitMs >= 0: ${JSON.stringify(budget)}`,
      );
    }
  }

  /** The weight spent in the last 60 s: the whole box's, one lane's, or one account's persons' reads. */
  used(of: { readonly lane?: VenueLane; readonly user?: string } = {}): number {
    this.prune();
    let total = 0;
    for (const s of this.spent)
      if ((of.lane === undefined || s.lane === of.lane) && (of.user === undefined || s.user === of.user)) total += s.weight;
    return total;
  }

  /**
   * Lets one read through, counting `weight` for it, or refuses it. A person's read waits for room first; a background
   * read never waits. The returned entry is passed to `settle` once the answer says what the read really weighed.
   */
  async admit(
    lane: VenueLane,
    user: string | null,
    weight: number,
  ): Promise<{ ok: true; entry: Spent } | { ok: false; refusal: BudgetRefusal }> {
    const who = user === null ? null : user.toLowerCase();
    const startMs = this.clock().getTime();
    let waits = false;
    try {
      for (;;) {
        const refusal = this.check(lane, who, weight);
        if (refusal === null) {
          const entry: Spent = { atMs: this.clock().getTime(), weight, user: who, lane };
          this.spent.push(entry);
          return { ok: true, entry };
        }
        const waited = this.clock().getTime() - startMs;
        if (lane === 'background' || waited + refusal.retryInMs > this.budget.waitMs) return { ok: false, refusal };
        if (who !== null && !waits) {
          waits = true;
          this.waiting.set(who, (this.waiting.get(who) ?? 0) + 1);
        }
        await this.sleep(Math.max(refusal.retryInMs, 50));
      }
    } finally {
      if (who !== null && waits) {
        const left = (this.waiting.get(who) ?? 1) - 1;
        if (left > 0) this.waiting.set(who, left);
        else this.waiting.delete(who);
      }
    }
  }

  /**
   * What one account's person reads may spend in 60 s now: the persons' room (`limit` less what is kept for background's
   * floor) split evenly between the accounts reading in the window or waiting, this one included, never under `perAccount`.
   */
  share(user: string): number {
    this.prune();
    const who = user.toLowerCase();
    const reading = new Set<string>([who, ...this.waiting.keys()]);
    for (const s of this.spent) if (s.lane === 'person' && s.user !== null) reading.add(s.user);
    const kept = Math.max(0, this.budget.backgroundFloor - this.used({ lane: 'background' }));
    return Math.max(this.budget.perAccount, Math.floor((this.budget.limit - kept) / reading.size));
  }

  /** The read's answer weighed more than its base (a list read's items): the extra counts too. */
  settle(entry: Spent, weight: number): void {
    if (weight > entry.weight) entry.weight = weight;
  }

  private check(lane: VenueLane, user: string | null, weight: number): BudgetRefusal | null {
    this.prune();
    const nowMs = this.clock().getTime();
    const total = this.used();
    const backgroundUsed = this.used({ lane: 'background' });
    const room = (cap: number, entries: readonly Spent[]): BudgetRefusal['retryInMs'] => {
      let over = entries.reduce((a, s) => a + s.weight, 0) + weight - cap;
      for (const s of entries) {
        over -= s.weight;
        if (over <= 0) return Math.max(0, s.atMs + WINDOW_MS - nowMs);
      }
      return WINDOW_MS;
    };
    if (lane === 'background') {
      const own = this.spent.filter((s) => s.lane === 'background');
      const inFloor = backgroundUsed + weight <= this.budget.backgroundFloor && total + weight <= this.budget.limit;
      const spare = this.budget.limit - this.budget.backgroundFloor;
      if (inFloor) return null;
      if (backgroundUsed + weight > this.budget.background)
        return { reason: 'background_share_spent', retryInMs: room(this.budget.background, own) };
      if (total + weight > spare) return { reason: 'background_share_spent', retryInMs: room(spare, this.spent) };
      return null;
    }
    const kept = Math.max(0, this.budget.backgroundFloor - backgroundUsed);
    if (total + weight > this.budget.limit - kept) return { reason: 'box_limit', retryInMs: room(this.budget.limit - kept, this.spent) };
    if (user !== null) {
      const own = this.spent.filter((s) => s.user === user && s.lane === 'person');
      const share = this.share(user);
      if (own.reduce((a, s) => a + s.weight, 0) + weight > share) return { reason: 'account_share_spent', retryInMs: room(share, own) };
    }
    return null;
  }

  private prune(): void {
    const fromMs = this.clock().getTime() - WINDOW_MS;
    const keep = this.spent.findIndex((s) => s.atMs > fromMs);
    this.spent.splice(0, keep < 0 ? this.spent.length : keep);
  }
}
