/**
 * External: Hyperliquid limits each IP to 1,200 request weight a minute.
 */
/** `exit`: a close, a cancel or a stop. `order`: every other order. */
export type VenueLane = 'exit' | 'order' | 'person' | 'watch' | 'background';

export const carriesAnOrder = (lane: VenueLane): boolean => lane === 'exit' || lane === 'order';

export interface VenueWeightBudget {
  readonly limit: number;
  readonly background: number;
  readonly backgroundFloor: number;
  readonly orderFloor: number;
  /** What nobody but an exit can use, an order that opens something included. */
  readonly exitFloor?: number;
  /** What the margin watch has for accounts that may hold a position: never less, whatever else is read, and never more. */
  readonly watch?: number;
  readonly perAccount: number;
  readonly waitMs: number;
}

export const BOX_WEIGHT_BUDGET: VenueWeightBudget = {
  limit: 1_150,
  background: 300,
  backgroundFloor: 100,
  orderFloor: 50,
  exitFloor: 150,
  watch: 100,
  perAccount: 300,
  waitMs: 8_000,
};

/** What Hyperliquid gives one IP in a minute. */
const ADDRESS_WEIGHT = 1_200;

/**
 * The same with room for whoever else asks from this IP, leaders' desks for one: together they stay under what it has. The floors stay whole, so
 * a close, a cancel and a stop keep theirs, and only what is free for everybody gets smaller. `others` is a setting: blank is nobody.
 */
export function boxBudgetBeside(others: string | undefined): VenueWeightBudget {
  const { backgroundFloor, orderFloor, exitFloor = 0, watch = 0, perAccount, limit } = BOX_WEIGHT_BUDGET;
  const text = others?.trim() ?? '';
  if (text === '') return BOX_WEIGHT_BUDGET;
  const most = ADDRESS_WEIGHT - (perAccount + backgroundFloor + orderFloor + exitFloor + watch);
  if (!/^\d{1,4}$/.test(text) || Number(text) > most)
    throw new Error(`HL_OTHERS_WEIGHT_PER_MINUTE is a whole number from 0 to ${most}: with more, this server can't do its own work`);
  return { ...BOX_WEIGHT_BUDGET, limit: Math.min(limit, ADDRESS_WEIGHT - Number(text)) };
}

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
/**
 * For exits, other orders and the short reads of pages always so much stays free: what they needed in a quarter of their busiest minute beyond
 * what is set for them, for so long after it. Room gets free all the time, and the next of it is theirs, so a whole minute's worth would only lie
 * idle. `least` is a share of the limit: the next one can be somebody new, who needs five reads at once.
 */
const LEARNED = {
  exit: { forMs: 600_000, least: 0 },
  order: { forMs: 600_000, least: 0 },
  page: { forMs: 120_000, least: 0.06 },
  /** The money of somebody whose figures are on their screen, before anything a newcomer needs. */
  shown: { forMs: 600_000, least: 0.04 },
} as const;
const AHEAD = 0.25;
type Learned = keyof typeof LEARNED;
/**
 * Our own jobs keep their floor. Pages and presses only leave them as much of it as they needed, or asked for in vain, in their busiest minute of the last ten:
 * the rest would lie idle every minute. `least` is one read, so that the next job can begin.
 */
const JOBS = { forMs: 600_000, least: 20 } as const;
/** How soon a list that waits for others looks again. */
const LIST_GAP_MS = 50;
/** How soon any other read of a page does: an order looks every 50 ms. */
const PAGE_GAP_MS = 150;

export interface Spent {
  atMs: number;
  weight: number;
  readonly user: string | null;
  readonly lane: VenueLane;
  readonly isLater?: boolean;
  readonly isShown?: boolean;
}

/**
 * Where a read of a page stands in the queue. Whoever asked longest goes first, and `isLater`, what somebody did and what hardly ever changes, after
 * everybody else. `isShown` is what changed of figures that stand on a screen: newcomers leave room for it. `key` is what it asks for, so that one that was refused and is asked for again keeps its place.
 */
export interface Place {
  readonly key: string;
  readonly sinceMs: number;
  readonly isLater: boolean;
  readonly isShown?: boolean;
}
/**
 * External: funding is paid at the full hour, and then the money of everybody who holds something is read again within seconds. Histories leave
 * room for that from a while before it, but never more than this share of the limit.
 */
const FULL_HOUR = { beforeMs: 50_000, afterMs: 25_000, most: 0.3 } as const;
const HOUR_MS = 3_600_000;
const isFullHour = (nowMs: number): boolean => (nowMs + FULL_HOUR.beforeMs) % HOUR_MS < FULL_HOUR.beforeMs + FULL_HOUR.afterMs;
/** So long after it last asked a place is kept. */
const PLACE_KEPT_MS = 5_000;
/** Histories leave room for everybody in front. Among the others at most so much stays free for them. Without it what weighs 2 would always fit before what weighs 20, and with all of it much would lie idle. */
const LEFT_FOR_FRONT = 60;

export interface BudgetRefusal {
  readonly reason: 'background_share_spent' | 'box_limit' | 'account_share_spent' | 'nobody_waits';
  readonly retryInMs: number;
}

const LANES: readonly VenueLane[] = ['exit', 'order', 'person', 'watch', 'background'];
const ownJob = (lane: VenueLane): lane is 'background' | 'watch' => lane === 'background' || lane === 'watch';

export class WeightBudget {
  private readonly spent: Spent[] = [];
  /** What `spent` adds up to in each lane, and what of the pages' is for later: asked many times a second while a hundred people wait. */
  private readonly sums = new Map<VenueLane | 'later' | 'shown', number>();
  private readonly waiting = new Map<string, number>();
  private readonly queue = new Map<string, Place & { readonly weight: number; readonly askedMs: number }>();
  private paidAtTheHour = () => 0;
  /** When an order last found no room, if none has got any since. */
  private orderWaitedMs: number | null = null;
  private jobs: { readonly weight: number; readonly atMs: number };
  private readonly busiest = new Map<Learned, { readonly weight: number; readonly atMs: number }>();
  /** Lists that are being read: what each may still add once its length is known. */
  private readonly lists = new Set<{ readonly lane: VenueLane; readonly mayAdd: number }>();

  constructor(
    readonly budget: VenueWeightBudget,
    private readonly clock: () => Date,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    this.jobs = { weight: budget.backgroundFloor, atMs: clock().getTime() };
    const { limit, background, backgroundFloor, orderFloor, exitFloor = 0, watch = 0, perAccount, waitMs } = budget;
    if (!(
      limit > 0 &&
      background > 0 &&
      background <= limit &&
      backgroundFloor >= 0 &&
      backgroundFloor <= background &&
      orderFloor >= 0 &&
      exitFloor >= 0 &&
      watch >= 0 &&
      perAccount > 0 &&
      perAccount <= limit - backgroundFloor - orderFloor - exitFloor - watch &&
      waitMs >= 0
    )) {
      throw new Error(
        `a venue weight budget needs 0 <= backgroundFloor <= background <= limit, orderFloor >= 0, exitFloor >= 0, watch >= 0, 0 < perAccount <= limit - backgroundFloor - orderFloor - exitFloor - watch and waitMs >= 0: ${JSON.stringify(budget)}`,
      );
    }
  }

  used(of: { readonly lane?: VenueLane; readonly user?: string } = {}): number {
    this.prune();
    const { lane, user } = of;
    if (user !== undefined)
      return this.spent.reduce((sum, s) => sum + (s.user === user && (lane === undefined || s.lane === lane) ? s.weight : 0), 0);
    return lane === undefined ? LANES.reduce((sum, one) => sum + this.sumOf(one), 0) : this.sumOf(lane);
  }

  private sumOf(what: VenueLane | 'later' | 'shown'): number {
    return this.sums.get(what) ?? 0;
  }
  private adds({ lane, isLater, isShown }: Spent, weight: number): void {
    this.sums.set(lane, this.sumOf(lane) + weight);
    if (lane === 'person' && isLater === true) this.sums.set('later', this.sumOf('later') + weight);
    if (lane === 'person' && isShown === true) this.sums.set('shown', this.sumOf('shown') + weight);
  }
  private push(entry: Spent): void {
    this.spent.push(entry);
    this.adds(entry, entry.weight);
  }

  async admit(
    lane: VenueLane,
    user: string | null,
    /** `wanted` is asked each time just before room is taken: a read nobody waits for any more takes none. */
    {
      weight,
      wanted = () => true,
      place,
    }: { readonly weight: number; readonly wanted?: () => boolean; readonly place?: Place | undefined },
  ): Promise<{ ok: true; entry: Spent } | { ok: false; refusal: BudgetRefusal }> {
    const who = user === null ? null : user.toLowerCase();
    const startMs = this.clock().getTime();
    let waits = false;
    try {
      const maxAttempts = Math.ceil(this.budget.waitMs / 50) + 2;
      let lastRefusal: BudgetRefusal | null = null;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        if (!wanted()) return { ok: false, refusal: { reason: 'nobody_waits', retryInMs: 0 } };
        const refusal = this.check(lane, who, weight, place);
        if (lane === 'background') this.jobNeeds(this.used({ lane }) + weight);
        if (carriesAnOrder(lane)) this.orderWaitedMs = refusal?.reason === 'box_limit' ? this.clock().getTime() : null;
        else if (lane === 'person' && place !== undefined) this.queued(place, weight, refusal);
        if (refusal === null) {
          const entry: Spent = {
            atMs: this.clock().getTime(),
            weight,
            user: who,
            lane,
            ...(place?.isLater === true ? { isLater: true } : {}),
            ...(place?.isShown === true ? { isShown: true } : {}),
          };
          this.push(entry);
          if (place?.isLater !== true) this.learn(lane);
          if (lane === 'person' && place?.isShown === true) this.learns('shown');
          return { ok: true, entry };
        }
        lastRefusal = refusal;
        const waited = this.clock().getTime() - startMs;
        if (ownJob(lane) || waited + refusal.retryInMs > this.budget.waitMs) return { ok: false, refusal };
        if (who !== null && !waits) {
          waits = true;
          this.waiting.set(who, (this.waiting.get(who) ?? 0) + 1);
        }
        await this.sleep(Math.max(refusal.retryInMs, carriesAnOrder(lane) ? 50 : PAGE_GAP_MS));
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

  /**
   * Room for a list, which costs by its length (`most` with the longest answer). Many at once could together cost more than the minute has, so
   * one waits until enough of the others are answered. Only a list waits for a list: no order, no balance, not the margin watch, and nobody's
   * share gets smaller for it (#19626). `done` is called once it is answered, or never will be.
   */
  async admitList(
    lane: VenueLane,
    user: string | null,
    {
      weight,
      most,
      wanted = () => true,
      place = { key: '', sinceMs: this.clock().getTime(), isLater: true },
    }: { readonly weight: number; readonly most: number; readonly wanted?: () => boolean; readonly place?: Place },
  ): Promise<{ readonly admitted: Awaited<ReturnType<WeightBudget['admit']>>; readonly done: () => void }> {
    const startMs = this.clock().getTime();
    const nothing = () => {};
    while (!carriesAnOrder(lane) && this.listsFill(lane, most, place)) {
      if (!wanted()) return { admitted: { ok: false, refusal: { reason: 'nobody_waits', retryInMs: 0 } }, done: nothing };
      if (this.clock().getTime() - startMs >= this.budget.waitMs) {
        const reason = ownJob(lane) ? 'background_share_spent' : 'box_limit';
        const retryInMs = this.check(lane, null, most)?.retryInMs ?? LIST_GAP_MS;
        return { admitted: { ok: false, refusal: { reason, retryInMs } }, done: nothing };
      }
      await this.sleep(LIST_GAP_MS);
    }
    const list = { lane, mayAdd: Math.max(0, most - weight) };
    this.lists.add(list);
    const done = () => void this.lists.delete(list);
    const admitted = await this.admit(lane, user, { weight, wanted, place });
    if (!admitted.ok) done();
    return { admitted, done };
  }

  /**
   * With the others that are being read, this one could cost more than the minute has left. Our own jobs also wait for one another, and the
   * last of theirs may go over their share by its length: most are short, and the minute itself still has room for it.
   */
  private listsFill(lane: VenueLane, most: number, place: Place): boolean {
    const mayAdd = (of: readonly VenueLane[]) => [...this.lists].reduce((sum, one) => sum + (of.includes(one.lane) ? one.mayAdd : 0), 0);
    const own = lane === 'background' ? mayAdd(['background']) : 0;
    if (own > 0 && this.used({ lane }) + own + most > this.budget.background) return true;
    const over = this.used() + mayAdd(LANES) + most - this.roomFor(lane);
    // Hundreds of lists ask this many times a second while the minute is full, and mostly this says it already.
    return over > 0 || over + this.keptBefore(lane, place) > 0;
  }

  share(user: string, lane: 'exit' | 'order' | 'person' = 'person'): number {
    this.prune();
    const who = user.toLowerCase();
    const reading = new Set<string>([who, ...this.waiting.keys()]);
    for (const s of this.spent) if (!ownJob(s.lane) && s.user !== null) reading.add(s.user);
    return Math.max(this.budget.perAccount, Math.floor(this.roomFor(lane) / reading.size));
  }

  /**
   * What goes out whatever is left: a signed order, close, cancel or stop. Hyperliquid counts it with the reads, so it stands here too, and
   * the next read finds the room that is really there. It is never refused and never waits.
   */
  sent(lane: VenueLane, user: string | null, weight: number): void {
    this.push({ atMs: this.clock().getTime(), weight, user: user === null ? null : user.toLowerCase(), lane });
    this.learn(lane);
  }

  /** Whether something could be asked for right now, without waiting. */
  hasRoom(lane: VenueLane, user: string | null, weight: number): boolean {
    return this.check(lane, user === null ? null : user.toLowerCase(), weight) === null;
  }

  private jobNeeds(weight: number): void {
    const nowMs = this.clock().getTime();
    if (weight >= this.jobs.weight || nowMs - this.jobs.atMs >= JOBS.forMs) this.jobs = { weight, atMs: nowMs };
  }

  private needed(of: Learned): number {
    if (of === 'shown') return this.sumOf('shown');
    return of === 'page' ? this.used({ lane: 'person' }) - this.sumOf('later') : this.used({ lane: of });
  }

  private learn(lane: VenueLane): void {
    if (!ownJob(lane)) this.learns(lane === 'person' ? 'page' : lane);
  }
  private learns(of: Learned): void {
    const [nowMs, weight, known] = [this.clock().getTime(), this.needed(of), this.busiest.get(of)];
    if (known === undefined || weight >= known.weight || nowMs - known.atMs >= LEARNED[of].forMs)
      this.busiest.set(of, { weight, atMs: nowMs });
  }

  /** What is still kept for one of them: what is set, without what they already had of it, or what they lately needed where that is more. */
  private stillFor(of: Learned, floor = 0): number {
    const known = this.busiest.get(of);
    const { forMs, least } = LEARNED[of];
    const isLately = known !== undefined && this.clock().getTime() - known.atMs < forMs;
    const ahead = isLately ? Math.floor(Math.max((known.weight - floor) * AHEAD, this.budget.limit * least)) : 0;
    return Math.max(ahead, floor - this.needed(of));
  }

  /** What the money of everybody who is paid at the full hour weighs. */
  beforeTheHour(weighs: () => number): void {
    this.paidAtTheHour = weighs;
  }

  /** What a page of a person could still ask for in this minute. */
  left(): number {
    return Math.max(0, this.roomFor('person') - this.used());
  }

  private roomFor(lane: VenueLane): number {
    const { limit, backgroundFloor, orderFloor, exitFloor = 0, watch = 0 } = this.budget;
    const keptFor = (other: VenueLane, floor: number) => (lane === other ? 0 : Math.max(0, floor - this.used({ lane: other })));
    // Somebody gets out before anybody else gets in.
    const orders =
      lane === 'exit'
        ? 0
        : lane === 'order'
          ? keptFor('exit', exitFloor)
          : lane === 'person'
            ? this.stillFor('order', orderFloor) + this.stillFor('exit', exitFloor)
            : keptFor('order', orderFloor) + keptFor('exit', exitFloor);
    const lately = this.clock().getTime() - this.jobs.atMs < JOBS.forMs ? this.jobs.weight : 0;
    // A press leaves them no more than a page does: otherwise pages would fill the room that a close waits for.
    const jobs = ownJob(lane) ? backgroundFloor : Math.min(backgroundFloor, Math.max(JOBS.least, lately));
    return limit - keptFor('background', jobs) - orders - keptFor('watch', watch);
  }

  /** It is answered. The exchange counted it somewhere between the question and now, so its minute ends no sooner than a minute from now. */
  settle(entry: Spent, weight: number): void {
    const at = this.spent.indexOf(entry);
    if (at >= 0) this.adds(entry, -entry.weight);
    if (at >= 0) this.spent.splice(at, 1);
    entry.weight = Math.max(entry.weight, weight);
    entry.atMs = this.clock().getTime();
    this.push(entry);
  }

  private queued(place: Place, weight: number, refusal: BudgetRefusal | null): void {
    // One that has used up its own share can't take what gets free.
    if (refusal?.reason === 'box_limit') this.queue.set(place.key, { ...place, weight, askedMs: this.clock().getTime() });
    else this.queue.delete(place.key);
  }

  private somebodyWaits(): boolean {
    const nowMs = this.clock().getTime();
    const isLately = (atMs: number) => nowMs - atMs < PLACE_KEPT_MS;
    return (
      (this.orderWaitedMs !== null && isLately(this.orderWaitedMs)) ||
      [...this.queue.values()].some(({ askedMs, isLater }) => !isLater && isLately(askedMs))
    );
  }

  /** What a page may not take, because what goes before it still needs it. */
  private keptBefore(lane: VenueLane, place: Place | undefined): number {
    if (lane !== 'person') return 0;
    const nowMs = this.clock().getTime();
    if (this.orderWaitedMs !== null && nowMs - this.orderWaitedMs < PLACE_KEPT_MS) return this.budget.limit;
    const { key, sinceMs, isLater, isShown } = place ?? { key: null, sinceMs: nowMs, isLater: false, isShown: true };
    const most = isLater ? this.budget.limit : LEFT_FOR_FRONT;
    let front = 0;
    for (const [one, other] of this.queue) {
      if (front >= most) break;
      if (nowMs - other.askedMs >= PLACE_KEPT_MS) this.queue.delete(one);
      else if (one !== key && (other.isLater === isLater ? other.sinceMs < sinceMs : isLater)) front += other.weight;
    }
    if (isLater)
      return (
        front + Math.max(this.stillFor('page'), isFullHour(nowMs) ? Math.min(this.paidAtTheHour(), this.budget.limit * FULL_HOUR.most) : 0)
      );
    return Math.min(front, LEFT_FOR_FRONT) + (isShown === true ? 0 : this.stillFor('shown'));
  }

  private check(lane: VenueLane, user: string | null, weight: number, place?: Place): BudgetRefusal | null {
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
      // While somebody waits for a balance, our own jobs get no more than what is kept for them.
      const most = this.somebodyWaits() ? this.budget.backgroundFloor : this.budget.background;
      if (backgroundUsed + weight > most) return { reason: 'background_share_spent', retryInMs: room(most, own) };
      if (total + weight > spare) return { reason: 'background_share_spent', retryInMs: room(spare, this.spent) };
      return null;
    }
    const cap = this.roomFor(lane) - this.keptBefore(lane, place);
    if (total + weight > cap) return { reason: 'box_limit', retryInMs: room(cap, this.spent) };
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
    for (const old of this.spent.splice(0, keep < 0 ? this.spent.length : keep)) this.adds(old, -old.weight);
  }
}
