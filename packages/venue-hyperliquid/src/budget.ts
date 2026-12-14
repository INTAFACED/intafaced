/**
 * External: Hyperliquid limits each IP to 1,200 request weight a minute.
 */
export type VenueLane = 'person' | 'background';

export interface VenueWeightBudget {
  readonly limit: number;
  readonly background: number;
  readonly backgroundFloor: number;
  readonly perAccount: number;
  readonly waitMs: number;
}

export const BOX_WEIGHT_BUDGET: VenueWeightBudget = { limit: 1_050, background: 400, backgroundFloor: 200, perAccount: 300, waitMs: 8_000 };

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

export interface BudgetRefusal {
  readonly reason: 'background_share_spent' | 'box_limit' | 'account_share_spent';
  readonly retryInMs: number;
}

export class WeightBudget {
  private readonly spent: Spent[] = [];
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
    weight: number,
  ): Promise<{ ok: true; entry: Spent } | { ok: false; refusal: BudgetRefusal }> {
    const who = user === null ? null : user.toLowerCase();
    const startMs = this.clock().getTime();
    let waits = false;
    try {
      const maxAttempts = Math.ceil(this.budget.waitMs / 50) + 2;
      let lastRefusal: BudgetRefusal | null = null;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const refusal = this.check(lane, who, weight);
        if (refusal === null) {
          const entry: Spent = { atMs: this.clock().getTime(), weight, user: who, lane };
          this.spent.push(entry);
          return { ok: true, entry };
        }
        lastRefusal = refusal;
        const waited = this.clock().getTime() - startMs;
        if (lane === 'background' || waited + refusal.retryInMs > this.budget.waitMs) return { ok: false, refusal };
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

  share(user: string): number {
    this.prune();
    const who = user.toLowerCase();
    const reading = new Set<string>([who, ...this.waiting.keys()]);
    for (const s of this.spent) if (s.lane === 'person' && s.user !== null) reading.add(s.user);
    const kept = Math.max(0, this.budget.backgroundFloor - this.used({ lane: 'background' }));
    return Math.max(this.budget.perAccount, Math.floor((this.budget.limit - kept) / reading.size));
  }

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
