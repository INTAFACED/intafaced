/**
 * External: Hyperliquid limits each IP to 1,200 request weight a minute.
 */
export type VenueLane = 'order' | 'person' | 'watch' | 'background';

export interface VenueWeightBudget {
  readonly limit: number;
  readonly background: number;
  readonly backgroundFloor: number;
  readonly orderFloor: number;
  /** What the margin watch has for accounts that may hold a position: never less, whatever else is read, and never more. */
  readonly watch?: number;
  readonly perAccount: number;
  readonly waitMs: number;
}

export const BOX_WEIGHT_BUDGET: VenueWeightBudget = {
  limit: 1_150,
  background: 300,
  backgroundFloor: 100,
  orderFloor: 100,
  watch: 100,
  perAccount: 300,
  waitMs: 8_000,
};

export const BOX_HISTORY_KEEP_MS: Readonly<Record<string, number>> = {
  userFillsByTime: 45_000,
  userTwapSliceFillsByTime: 45_000,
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
  /** What the exchange may add to it with the answer: 0 once it has answered, or never will. */
  mayAdd: number;
  readonly user: string | null;
  readonly lane: VenueLane;
}

export interface BudgetRefusal {
  readonly reason: 'background_share_spent' | 'box_limit' | 'account_share_spent' | 'nobody_waits';
  readonly retryInMs: number;
}

/** How soon a read asks again that waits for the others to be answered. */
const ANSWERED_SOON_MS = 50;

const ownJob = (lane: VenueLane): boolean => lane === 'background' || lane === 'watch';

export class WeightBudget {
  private readonly spent: Spent[] = [];
  private readonly waiting = new Map<string, number>();

  constructor(
    readonly budget: VenueWeightBudget,
    private readonly clock: () => Date,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    const { limit, background, backgroundFloor, orderFloor, watch = 0, perAccount, waitMs } = budget;
    if (!(
      limit > 0 &&
      background > 0 &&
      background <= limit &&
      backgroundFloor >= 0 &&
      backgroundFloor <= background &&
      orderFloor >= 0 &&
      watch >= 0 &&
      perAccount > 0 &&
      perAccount <= limit - backgroundFloor - orderFloor - watch &&
      waitMs >= 0
    )) {
      throw new Error(
        `a venue weight budget needs 0 <= backgroundFloor <= background <= limit, orderFloor >= 0, watch >= 0, 0 < perAccount <= limit - backgroundFloor - orderFloor - watch and waitMs >= 0: ${JSON.stringify(budget)}`,
      );
    }
  }

  used(of: { readonly lane?: VenueLane; readonly user?: string } = {}): number {
    this.prune();
    let total = 0;
    for (const s of this.spent)
      if ((of.lane === undefined || s.lane === of.lane) && (of.user === undefined || s.user === of.user)) total += s.weight;
    return total;
  }

  async admit(
    lane: VenueLane,
    user: string | null,
    /**
     * `weight` is what the read costs at least, and `most` with the longest list the exchange answers.
     * `wanted` is asked each time just before room is taken: a read nobody waits for any more takes none.
     */
    { weight, most = weight, wanted = () => true }: { readonly weight: number; readonly most?: number; readonly wanted?: () => boolean },
  ): Promise<{ ok: true; entry: Spent } | { ok: false; refusal: BudgetRefusal }> {
    const who = user === null ? null : user.toLowerCase();
    const startMs = this.clock().getTime();
    let waits = false;
    try {
      const maxAttempts = Math.ceil(this.budget.waitMs / 50) + 2;
      let lastRefusal: BudgetRefusal | null = null;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        if (!wanted()) return { ok: false, refusal: { reason: 'nobody_waits', retryInMs: 0 } };
        const spent = this.check(lane, who, { weight, most });
        const refusal = spent ?? this.waitsForOthers(lane, most);
        if (refusal === null) {
          const entry: Spent = { atMs: this.clock().getTime(), weight, mayAdd: Math.max(0, most - weight), user: who, lane };
          this.spent.push(entry);
          return { ok: true, entry };
        }
        lastRefusal = refusal;
        const waited = this.clock().getTime() - startMs;
        if ((spent !== null && ownJob(lane)) || waited + refusal.retryInMs > this.budget.waitMs) return { ok: false, refusal };
        if (who !== null && !waits) {
          waits = true;
          this.waiting.set(who, (this.waiting.get(who) ?? 0) + 1);
        }
        await this.sleep(Math.max(refusal.retryInMs, 50));
      }
      return { ok: false, refusal: lastRefusal ?? { reason: 'box_limit', retryInMs: 50 } };
    } finally {
      if (who !== null && waits) {
        const left = (this.waiting.get(who) ?? 1) - 1;
        if (left > 0) this.waiting.set(who, left);
        else this.waiting.delete(who);
      }
    }
  }

  share(user: string, lane: 'order' | 'person' = 'person'): number {
    this.prune();
    const who = user.toLowerCase();
    const reading = new Set<string>([who, ...this.waiting.keys()]);
    for (const s of this.spent) if (!ownJob(s.lane) && s.user !== null) reading.add(s.user);
    return Math.max(this.budget.perAccount, Math.floor(this.roomFor(lane) / reading.size));
  }

  private roomFor(lane: VenueLane): number {
    const { limit, backgroundFloor, orderFloor, watch = 0 } = this.budget;
    const keptFor = (other: VenueLane, floor: number) => (lane === other ? 0 : Math.max(0, floor - this.used({ lane: other })));
    return limit - keptFor('background', backgroundFloor) - keptFor('order', orderFloor) - keptFor('watch', watch);
  }

  /** The exchange has answered and this is what it counted, or it gave no answer (0). */
  settle(entry: Spent, weight: number): void {
    if (weight > entry.weight) entry.weight = weight;
    entry.mayAdd = 0;
  }

  /** Long lists that are read at once can each cost their most, so whoever has no room for that waits until some are answered. An order never does. */
  private waitsForOthers(lane: VenueLane, most: number): BudgetRefusal | null {
    if (lane === 'order') return null;
    const mayAdd = this.spent.reduce((a, s) => a + s.mayAdd, 0);
    if (mayAdd === 0 || this.used() + mayAdd + most <= this.roomFor(lane)) return null;
    return { reason: ownJob(lane) ? 'background_share_spent' : 'box_limit', retryInMs: ANSWERED_SOON_MS };
  }

  private check(
    lane: VenueLane,
    user: string | null,
    { weight, most }: { readonly weight: number; readonly most: number },
  ): BudgetRefusal | null {
    this.prune();
    const nowMs = this.clock().getTime();
    const total = this.used();
    const backgroundUsed = this.used({ lane: 'background' });
    const room = (cap: number, entries: readonly Spent[], needed = weight): BudgetRefusal['retryInMs'] => {
      let over = entries.reduce((a, s) => a + s.weight, 0) + needed - cap;
      for (const s of entries) {
        over -= s.weight;
        if (over <= 0) return Math.max(0, s.atMs + WINDOW_MS - nowMs);
      }
      return WINDOW_MS;
    };
    if (lane === 'watch') {
      const { watch = 0 } = this.budget;
      const own = this.spent.filter((s) => s.lane === lane);
      const cap = this.roomFor(lane);
      if (this.used({ lane }) + weight > watch) return { reason: 'background_share_spent', retryInMs: room(watch, own) };
      return total + weight > cap ? { reason: 'background_share_spent', retryInMs: room(cap, this.spent) } : null;
    }
    if (lane === 'background') {
      const own = this.spent.filter((s) => s.lane === 'background');
      const cap = this.roomFor(lane);
      const inFloor = backgroundUsed + weight <= this.budget.backgroundFloor && total + weight <= cap;
      const spare = cap - this.budget.backgroundFloor;
      if (inFloor) return null;
      if (backgroundUsed + weight > this.budget.background)
        return { reason: 'background_share_spent', retryInMs: room(this.budget.background, own) };
      if (total + weight > spare) return { reason: 'background_share_spent', retryInMs: room(spare, this.spent) };
      return null;
    }
    const cap = this.roomFor(lane);
    // A person's read needs room for the most it can cost. An order is never held back for that.
    const needed = lane === 'person' ? Math.min(most, cap) : weight;
    if (total + needed > cap) return { reason: 'box_limit', retryInMs: room(cap, this.spent, needed) };
    if (user !== null) {
      const own = this.spent.filter((s) => s.user === user && s.lane === lane);
      const share = this.share(user, lane);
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
