import { AsyncLocalStorage } from 'node:async_hooks';
import { abs, compare, parseAmount, sub, type Amount } from '@intafaced/money-math';
import { WeightBudget, type VenueLane } from '@intafaced/venue-hyperliquid';
import { ordersMayLack } from '@intafaced/venue-hyperliquid/wire-json';
import { Refusal } from '../errors.js';
import { Allowance, Failures } from './allowance.js';
import { Share, countHere, type Booked, type Count } from './share.js';
import { VenueClock } from './clock.js';
import { Kept } from './kept.js';
import { sure, messageOf } from '@intafaced/feature-kit';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

/** Whatever we cannot read is no answer. Then nothing is known, as when none came. */
const unreadable = (what: string, wanted: string): Refusal =>
  new Refusal('venue.unavailable', 'Hyperliquid answered something that we cannot read. Try again in a moment.', {
    problem: `${what} is not ${wanted}`,
  });
const object = (v: Json | undefined, what: string): JsonObject => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw unreadable(what, 'an object');
  return v;
};
const list = (v: Json | undefined, what: string): Json[] => {
  if (!Array.isArray(v)) throw unreadable(what, 'a list');
  return v;
};
const text = (v: Json | undefined, what: string): string => {
  if (typeof v !== 'string') throw unreadable(what, 'a text');
  return v;
};
const whole = (v: Json | undefined, what: string): number => {
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw unreadable(what, 'a whole number');
  return v;
};
const money = (v: Json | undefined, what: string): Amount => {
  const value = text(v, what);
  try {
    return parseAmount(value);
  } catch {
    throw unreadable(what, 'an amount');
  }
};

export interface PerpMarket {
  readonly coin: string;
  readonly asset: number;
  readonly szDecimals: number;
}
export interface VenueOrder {
  readonly oid: string;
  readonly cloid: string | null;
  readonly status: string;
  readonly coin: string;
  readonly side: 'buy' | 'sell';
  readonly limitPrice: Amount;
  readonly size: Amount;
  readonly filled: Amount;
  /** When it got this status. */
  readonly since: number;
}
export interface VenueFill {
  readonly time: number;
  readonly coin: string;
  readonly tid: string;
  readonly oid: string;
  readonly cloid: string | null;
  readonly side: 'buy' | 'sell';
  readonly price: Amount;
  readonly size: Amount;
  /** All of it, the app fee included. */
  readonly fee: Amount;
  readonly builderFee: Amount;
  readonly feeToken: string;
  /** The position just before this fill. */
  readonly startPosition: Amount;
  /** This fill brought the position to exactly zero. */
  readonly closesPosition: boolean;
}
export type ExchangeAnswer =
  | { readonly kind: 'ok'; readonly response: JsonObject }
  | { readonly kind: 'error'; readonly text: string }
  /** No usable answer: the action may or may not have been applied. */
  | { readonly kind: 'unknown'; readonly why: string };

/**
 * On whose behalf the venue is asked. Placing an order has its own room, and so has the work of this service, so neither a
 * busy member nor a busy page can use up the limit that everybody here shares.
 */
interface Caller {
  /**
   * `leaving`: ending a membership and its fee. `stranger`: whoever has no desk and no approved membership yet, and every
   * question about a wallet we do not know. Both have a small room of their own, and use nobody else's.
   */
  readonly lane: VenueLane | 'leaving' | 'stranger';
  readonly account: string | null;
  /** A wallet without money. All of them together have only a part of the strangers' room. */
  readonly empty?: boolean;
  /** A full look for an order in doubt. The room that is kept for it is its own. */
  readonly look?: boolean;
  /** Room taken in advance for the first question of this type. */
  readonly paid?: { readonly type: string; booked: Booked | null };
  readonly meters?: readonly Meter[];
}
/** Counts what the questions inside it really cost. */
export interface Meter {
  points: number;
  /** One of them got no usable answer from the venue. */
  unanswered?: boolean;
  /** One of them was not asked, because there was no room for it here. */
  turnedAway?: boolean;
}
const callers = new AsyncLocalStorage<Caller>();
const NOBODY: Caller = { lane: 'background', account: null };
export function metered<T>(meter: Meter, run: () => Promise<T>): Promise<T> {
  const caller = callers.getStore() ?? NOBODY;
  return callers.run({ ...caller, meters: [...(caller.meters ?? []), meter] }, run);
}
export const onBehalfOf = <T>(caller: Caller, run: () => Promise<T>): Promise<T> => callers.run(caller, run);

/** External: Hyperliquid, "Rate limits and user limits": 1,200 weight a minute per IP address, and what each read weighs. */
const LIGHT = new Set(['l2Book', 'allMids', 'clearinghouseState', 'orderStatus', 'spotClearinghouseState', 'exchangeStatus']);
const PER_ITEM = new Set(['userFills', 'userFillsByTime', 'historicalOrders']);
const weightOf = (type: string, items = 0): number =>
  type === 'userRole' ? 60 : LIGHT.has(type) ? 2 : 20 + (PER_ITEM.has(type) ? Math.floor(items / 20) : 0);
/** External: how many rows the lists above have at most, seen on the test network (packages/pretend-venue/REAL.md). */
const MOST_ROWS = 2_000;
/** What an answer can cost at most. That is booked before it is asked for, and what it did not cost is given back when it is there. */
const mostOf = (type: string): number => weightOf(type, MOST_ROWS);
const ROOMY = 0.4;
/** What a state or the positions cost. These are asked in any case. */
const SHORT_QUESTION = 2;
/** So long a request waits for room before it is refused. */
const WAIT_MS = 2_000;
/** So long a new order waits for a look whose turn has come. The look is tried again every five seconds. */
const ORDER_WAITS_MS = 8_000;
const HOLD_MS = 10_000;
const HOLD_MAX_MS = 300_000;

export interface VenueClientOptions {
  /** This service's share of the points that one address has in a minute. Not set: nothing is asked. */
  readonly weightPerMinute: number | undefined;
  /** The one count for all copies of the service. */
  readonly count?: Count;
  /** How old an answer of the venue may be. */
  readonly lagMs: number;
  /** A time that the venue's clock had certainly reached before this service started. */
  readonly startsAt?: number | null;
  readonly timeoutMs?: number;
  /** Gets every position of an account that any answer names. */
  readonly held?: (account: string, held: Positions) => Promise<void>;
}

/** Plain public reads and signed sends, inside the venue's request limit. It retries nothing and decides nothing. */
export class VenueClient {
  private readonly markets = new Kept<Map<string, PerpMarket>>();
  /** Whether something is so, by what was asked. */
  private readonly facts = new Kept<boolean>();
  private readonly builders = new Kept<{ accountValue: Amount; mode: string }>();
  private readonly budget: WeightBudget;
  private readonly share: Share | null;
  private readonly leaving: Allowance;
  private readonly strangers: Allowance;
  /** Inside the strangers' room: wallets without any money, whatever they ask for. */
  private readonly emptyWallets: Allowance;
  /** Wallets that are nobody at the venue: until when that is remembered, and when it may be asked again whether money came. */
  private readonly nobodies = new Map<string, { until: number; again: number }>();
  readonly failures = new Failures();
  private heldUntil = 0;
  private readonly venueClock: VenueClock;

  constructor(
    private readonly baseUrl: string,
    private readonly options: VenueClientOptions,
  ) {
    this.venueClock = new VenueClock(options.lagMs, options.startsAt ?? null);
    const { weightPerMinute, count = countHere() } = options;
    this.share = weightPerMinute === undefined ? null : new Share(weightPerMinute, count);
    // Without a share nothing is asked, whatever these say. A question costs the same however small the share is, so each part is never
    // smaller than the dearest one it is for: 60 about a wallet that is new here, 20 to end a fee, and what goes with them.
    const whole = weightPerMinute ?? 1_000;
    const part = (share: number, least: number) => Math.max(least, Math.floor(whole * share));
    const [leaving, strangers] = [part(0.08, 24), part(0.18, 128)];
    // Together these stay under the limit. What is set aside for leaving and for strangers is never lent, in either direction.
    this.leaving = new Allowance(leaving, part(0.04, 24));
    // One new wallet has room for a whole new desk with two payout addresses: that is about 165.
    this.strangers = new Allowance(strangers, part(0.16, 64));
    this.emptyWallets = new Allowance(part(0.07, 64), part(0.06, 64));
    // What is left is for members and for the service's own work.
    const rest = Math.max(10, whole - leaving - strangers);
    const ofRest = (share: number) => Math.floor(rest * share);
    this.budget = new WeightBudget(
      // Preparing and placing orders keeps the largest part for itself, whatever else is asked.
      {
        limit: rest,
        background: ofRest(0.54),
        backgroundFloor: ofRest(0.216),
        orderFloor: ofRest(0.405),
        perAccount: ofRest(0.378),
        waitMs: WAIT_MS,
      },
      () => new Date(),
    );
  }

  /**
   * Whether little is going on. Then we ask as soon as something is of interest. Otherwise only what an order needs is asked at once, and
   * the rest a few minutes later.
   */
  roomy(weight: number): boolean {
    return this.budget.used() + weight <= this.budget.budget.limit * ROOMY;
  }

  /** What new orders can have in a minute, when nobody asks for anything else. */
  get mostForOrders(): number {
    return this.budget.budget.limit - this.budget.budget.backgroundFloor;
  }

  /** Whether the service's own work has this much room now. A pass that stops halfway has cost its requests for nothing. */
  hasRoomFor(weight: number): boolean {
    // The same rule as in `WeightBudget`: a floor of its own, and beyond that only what nobody else may still need.
    const { limit, background, backgroundFloor, orderFloor } = this.budget.budget;
    const [own, all] = [this.budget.used({ lane: 'background' }) + weight, this.budget.used() + weight];
    const free = limit - Math.max(0, orderFloor - this.budget.used({ lane: 'order' }));
    return own <= backgroundFloor ? all <= free : own <= background && all <= free - backgroundFloor;
  }

  /**
   * Whether an order in doubt can be looked for in full now. It is paid from the room for orders, since it is about one, as long as some of
   * that stays free for whoever wants to place the next.
   */
  hasRoomForLook(weight: number): boolean {
    const { limit, backgroundFloor } = this.budget.budget;
    const kept = Math.max(0, backgroundFloor - this.budget.used({ lane: 'background' }));
    return this.budget.used() + weight <= Math.floor(limit * 0.85) - kept;
  }

  private lookNeeds: () => number = () => 0;
  private evenFromOrders = false;
  /**
   * Keeps these points for a look for an order in doubt. While it waits, only the long readings of pages and of the service itself give way
   * to it: they can come some minutes later. New orders do so only when the look is running or its turn has come.
   */
  keepForLook(points: () => number, evenFromOrders: boolean): void {
    this.lookNeeds = points;
    this.evenFromOrders = evenFromOrders;
  }
  /** What looks have used, and when. It is booked with the orders, but it uses up nothing of the part that is always kept for new ones. */
  private lookSpent: { readonly at: number; readonly booked: Booked }[] = [];
  /** What new orders still have to themselves. */
  private get stillForOrders(): number {
    this.lookSpent = this.lookSpent.filter((l) => l.at > performance.now() - 60_000);
    const byLooks = this.lookSpent.reduce((sum, l) => sum + l.booked.weight, 0);
    return Math.max(0, this.budget.budget.orderFloor - (this.budget.used({ lane: 'order' }) - byLooks));
  }
  /** What the room for orders can hold now, without what is set aside for the service's own work and not used yet. */
  private get roomForOrders(): number {
    const { limit, backgroundFloor } = this.budget.budget;
    return limit - Math.max(0, backgroundFloor - this.budget.used({ lane: 'background' })) - this.budget.used();
  }
  /** Whether a look fits at all now, also when nothing stays free for others. */
  hasAnyRoomForLook(weight: number): boolean {
    return weight <= this.roomForOrders;
  }
  /** Whether it can ever fit. */
  canEverLook(weight: number): boolean {
    return weight <= this.budget.budget.limit - this.budget.budget.backgroundFloor;
  }

  /** Whether the venue told us the time within the last seconds. */
  get answersNow(): boolean {
    return !this.held && performance.now() - this.venueClock.heard < 10_000;
  }

  /** The venue said "too many requests": nothing at all is sent until the time it named has passed. */
  get held(): boolean {
    return Date.now() < this.heldUntil;
  }
  private hold(res: Response): void {
    const asked = Number(res.headers.get('retry-after') ?? Number.NaN) * 1_000;
    this.heldUntil = Date.now() + (asked > 0 ? Math.min(asked, HOLD_MAX_MS) : HOLD_MS);
  }

  /**
   * Room for one request, or a refusal. It speaks of this request only: whether an order was sent before is not known here. The parts of the
   * share count with what an answer costs as a rule, the share itself with the `most` it can cost, until the answer is there.
   */
  private async room(caller: Caller, weight: number, most = weight): Promise<Booked> {
    if (this.share === null)
      throw new Refusal('owner.request_share_unset', 'How much this service may ask of Hyperliquid in a minute is not set yet.');
    const own = await this.partFor(caller, weight);
    // What others booked for their long answers comes back within moments.
    for (const until = performance.now() + WAIT_MS; ;) {
      const whole = await this.share.take(most).catch(() => null);
      if (whole?.ok)
        return {
          get weight() {
            return own.weight;
          },
          set weight(cost: number) {
            own.weight = cost;
            whole.booked.weight = cost;
          },
        };
      if (whole === null || performance.now() > until) {
        own.weight = 0;
        if (whole === null)
          throw new Refusal('venue.unavailable', 'Something went wrong here before anything was asked. Try again in a few seconds.');
        throw new Refusal('venue.unavailable', `Too much is going on at once. Try again in ${Math.ceil(whole.retryInMs / 1_000)} seconds.`);
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  /** The room inside the share that is kept for whoever this is asked for. */
  private async partFor({ lane, account, empty = false, look = false }: Caller, weight: number): Promise<Booked> {
    if (this.held) {
      const seconds = Math.ceil((this.heldUntil - Date.now()) / 1_000);
      throw new Refusal('venue.unavailable', `Hyperliquid asked us to wait ${seconds} seconds.`);
    }
    if (empty) {
      const taken = this.emptyWallets.take(account ?? '', weight);
      if (!taken.ok)
        throw new Refusal(
          'account.too_many_requests',
          `Your wallet holds no money at Hyperliquid, and all such wallets share a small part of our requests. Try again in ${Math.ceil(taken.retryInMs / 1_000)} seconds, or put money in first.`,
        );
    }
    if (lane === 'leaving' || lane === 'stranger') {
      const taken = (lane === 'leaving' ? this.leaving : this.strangers).take(account ?? '', weight);
      if (taken.ok) return taken.entry;
      const seconds = Math.ceil(taken.retryInMs / 1_000);
      throw taken.own
        ? new Refusal('account.too_many_requests', `You asked for more than your share this minute. Try again in ${seconds} seconds.`)
        : new Refusal('venue.unavailable', `Many new wallets are asking at once. Try again in ${seconds} seconds.`);
    }
    const kept = (): number => (look || !(this.evenFromOrders || (lane !== 'order' && weight > SHORT_QUESTION)) ? 0 : this.lookNeeds());
    const ownFloor = lane === 'background' && this.budget.used({ lane }) + weight <= this.budget.budget.backgroundFloor;
    const inTheWay = (): boolean => kept() > 0 && !ownFloor && weight + kept() > this.roomForOrders;
    // A look whose turn has come starts within seconds. A new order waits for that and is not refused.
    for (const until = performance.now() + ORDER_WAITS_MS; lane === 'order' && inTheWay() && performance.now() < until;)
      await new Promise((r) => setTimeout(r, 50));
    if (inTheWay()) throw new Refusal('venue.unavailable', 'Too much is going on at once. Try again in 15 seconds.');
    // After a look the long readings that waited for it come all at once. What is kept for new orders stays theirs.
    const readings = lane !== 'order' && !ownFloor && weight > SHORT_QUESTION;
    if (readings && this.lookSpent.length > 0 && weight + this.stillForOrders > this.roomForOrders)
      throw new Refusal('venue.unavailable', 'Too much is going on at once. Try again in 15 seconds.');
    const admitted = await this.budget.admit(lane, account, { weight });
    if (admitted.ok && look) this.lookSpent.push({ at: performance.now(), booked: admitted.entry });
    if (admitted.ok) return admitted.entry;
    const seconds = Math.ceil(admitted.refusal.retryInMs / 1_000);
    if (admitted.refusal.reason === 'account_share_spent')
      throw new Refusal('account.too_many_requests', `You asked for more than your share this minute. Try again in ${seconds} seconds.`);
    throw new Refusal('venue.unavailable', `Too much is going on at once. Try again in ${seconds} seconds.`);
  }

  private async info(body: Record<string, Json>): Promise<Json> {
    const type = String(body.type);
    const caller = callers.getStore() ?? NOBODY;
    const paid = caller.paid?.type === type ? caller.paid.booked : null;
    if (paid) sure(caller.paid).booked = null;
    const entry = await (paid ? Promise.resolve(paid) : this.room(caller, weightOf(type), mostOf(type))).catch((error: unknown) => {
      // While the venue itself asks us to wait, that is its answer and not our share.
      for (const meter of caller.meters ?? []) meter[this.held ? 'unanswered' : 'turnedAway'] = true;
      throw error;
    });
    try {
      const res = await fetch(`${this.baseUrl}/info`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
      });
      if (res.status === 429) this.hold(res);
      if (!res.ok) entry.weight = weightOf(type);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const answer: Json = JSON.parse(await res.text());
      entry.weight = weightOf(type, Array.isArray(answer) ? answer.length : 0);
      return answer;
    } catch (error) {
      for (const meter of caller.meters ?? []) meter.unanswered = true;
      throw new Refusal('venue.unavailable', 'Hyperliquid did not answer. Try again in a moment.', {
        asked: type,
        problem: messageOf(error),
      });
    } finally {
      for (const meter of caller.meters ?? []) meter.points += entry.weight;
    }
  }

  /** The venue's own clock. Every deadline and every period is measured on it, never on ours. */
  async time(): Promise<number> {
    return (await this.stopwatch()).at;
  }

  /**
   * The venue's clock now, no later than it really is, and afterwards the latest that it can be: ours started before it was asked. One
   * question a second is enough for everybody. In between, ours carries on in both directions.
   */
  async stopwatch(): Promise<{ at: number; latest: () => number }> {
    const mine = this.clockAsked === null || performance.now() - this.clockAsked.ours >= 1_000;
    if (mine) {
      const ours = performance.now();
      const asked = { ours, at: this.askClock(ours) };
      this.clockAsked = asked;
      asked.at.catch(() => {
        if (this.clockAsked === asked) this.clockAsked = null;
      });
    }
    const { ours, at: answer } = sure(this.clockAsked);
    // Somebody else's question can have been refused for their own reasons. Then this one asks for itself.
    const at = mine ? await answer : await answer.catch(() => null);
    if (at === null) return this.stopwatch();
    return {
      at: Math.max(at, this.about() ?? at),
      latest: () => this.venueClock.most(at + Math.ceil(performance.now() - ours), Date.now()),
    };
  }
  private clockAsked: { ours: number; at: Promise<number> } | null = null;

  private async askClock(ours: number): Promise<number> {
    const answered = whole(object(await this.info({ type: 'exchangeStatus' }), 'exchangeStatus').time, 'time');
    // One of the venue's servers may lag behind. What earlier answers prove is not taken back.
    const at = Math.max(answered, this.venueClock.least(ours) ?? answered);
    this.venueClock.note(answered, performance.now());
    return at;
  }

  /** The venue's clock for something that has to be shown either way. If it cannot be asked, ours carries on from the last answer. */
  async clock(): Promise<{ now: number; reached: boolean }> {
    if (performance.now() - this.venueClock.heard < 1_000) return { now: sure(this.about()), reached: true };
    try {
      return { now: await this.time(), reached: true };
    } catch {
      return { now: this.about() ?? Date.now(), reached: false };
    }
  }

  /** The venue's clock as ours carries it on from its last answer, without asking. Null: it never answered yet. */
  about(): number | null {
    return this.venueClock.least(performance.now());
  }

  async perpMarket(coin: string): Promise<PerpMarket | null> {
    const markets = await this.markets.get('meta', 300_000, async () => {
      const universe = list(object(await this.info({ type: 'meta' }), 'meta').universe, 'universe');
      const byCoin = new Map<string, PerpMarket>();
      universe.forEach((entry, asset) => {
        const m = object(entry, 'market');
        if (m.isDelisted !== true)
          byCoin.set(text(m.name, 'name'), { coin: text(m.name, 'name'), asset, szDecimals: whole(m.szDecimals, 'szDecimals') });
      });
      return byCoin;
    });
    return markets.get(coin) ?? null;
  }

  async role(address: string): Promise<{ role: string; user: string | null }> {
    const answer = object(await this.info({ type: 'userRole', user: address }), 'userRole');
    const data = answer.data === undefined || answer.data === null ? null : object(answer.data, 'userRole.data');
    return { role: text(answer.role, 'role'), user: typeof data?.user === 'string' ? data.user.toLowerCase() : null };
  }

  /**
   * Whether this wallet has an account at the venue. Money in it is proof and costs little; only without it the role is asked.
   * A no is remembered for ten minutes. In that time only the cheap question is asked again, and not more than every 2 seconds.
   */
  async hasAccount(address: string): Promise<boolean> {
    const now = performance.now();
    const nobody = this.nobodies.get(address);
    if (nobody && now < nobody.until) {
      if (now < nobody.again) return false;
      nobody.again = now + 2_000;
    }
    const has = await this.facts.get(`account:${address}`, 86_400_000, async () => {
      const state = await this.account(address);
      if (money(object(state.marginSummary, 'marginSummary').accountValue, 'accountValue') > 0n) return true;
      if (nobody && now < nobody.until) return false;
      return onBehalfOf({ lane: 'stranger', account: address, empty: true }, () => this.isUser(address));
    });
    if (has) this.nobodies.delete(address);
    else {
      this.facts.forget(`account:${address}`);
      if (this.nobodies.size > 50_000) this.nobodies.clear();
      if (!nobody || now >= nobody.until) this.nobodies.set(address, { until: now + 600_000, again: now + 2_000 });
    }
    return has;
  }

  /** Whether an address can be paid as part of a split. A yes is kept for a day. */
  isUser(address: string): Promise<boolean> {
    const key = `user:${address}`;
    const is = this.facts.get(key, 86_400_000, async () => (await this.role(address)).role === 'user');
    void is.then(
      (yes) => yes || this.facts.forget(key),
      () => undefined,
    );
    return is;
  }

  /** Whether there is any perps money in this account. No proof that it cannot trade: some account modes keep it elsewhere. */
  hasPerpsMoney(account: string, keptMs = 0): Promise<boolean> {
    return this.facts.get(`money:${account}`, keptMs, async () => {
      const state = await this.account(account);
      return money(object(state.marginSummary, 'marginSummary').accountValue, 'accountValue') > 0n;
    });
  }

  /**
   * The one door for what an account holds. Whatever it is asked for, `held` gets the positions in it: they can be the only sign of another
   * order of this account that nobody knows of.
   */
  private async account(account: string): Promise<JsonObject> {
    const state = object(await this.info({ type: 'clearinghouseState', user: account }), 'clearinghouseState');
    await this.options.held?.(account, positionsOf(state));
    return state;
  }

  /**
   * The account's positions, and the moment the answer is about, in the venue's own words. This is the one answer about an
   * account that says how old it is. Below zero is short.
   */
  async positions(account: string): Promise<Positions> {
    return positionsOf(await this.account(account));
  }

  /**
   * The open orders and the positions in one answer, with the venue's own time. It is large, so it is only asked when it has to
   * be certain that an order is not there. Its shape was read from the testnet on 23 December 2026. External: its orders end at 2,000, and for
   * some accounts at 100 of 2,973 (testnet, 1 January 2027), so `waiting` completes them.
   */
  async wholeView(account: string): Promise<Positions & { open: ReadonlyMap<string, VenueOrder | null> }> {
    const view = object(await this.info({ type: 'webData2', user: account }), 'webData2');
    await this.options.held?.(account, positionsOf(object(view.clearinghouseState, 'clearinghouseState')));
    const open = new Map<string, VenueOrder | null>();
    for (const row of await this.waiting(account, list(view.openOrders, 'openOrders'))) {
      const { cloid, timestamp } = object(row, 'open order');
      if (typeof cloid !== 'string') continue;
      // That it is there says enough by itself, also when the rest of the row cannot be read.
      try {
        open.set(cloid.toLowerCase(), orderOf({ order: row, status: 'open', statusTimestamp: timestamp ?? 0 }));
      } catch {
        open.set(cloid.toLowerCase(), null);
      }
    }
    return {
      ...positionsOf(object(view.clearinghouseState, 'clearinghouseState')),
      open,
    };
  }

  /** Whether `signer` may trade for `account`. A yes is kept for a minute; the venue checks again on every order. */
  async maySignFor(signer: string, account: string): Promise<boolean> {
    if (signer === account) return true;
    const key = `signs:${signer}:${account}`;
    const yes = await this.facts.get(key, 60_000, async () => {
      // The list of an account's named API wallets costs a third of asking who the signer is. An unnamed one is not on it.
      const named = list(await this.info({ type: 'extraAgents', user: account }), 'extraAgents').map((a) => object(a, 'API wallet'));
      if (named.some((a) => typeof a.address === 'string' && a.address.toLowerCase() === signer)) return true;
      const { role, user } = await this.role(signer);
      return role === 'agent' && user === account;
    });
    if (!yes) this.facts.forget(key);
    return yes;
  }

  /**
   * Whether this API wallet is somebody else's now than `account`'s. Asked anew every time. An order it signs then goes to that other account.
   * One that is nobody's any more cannot have brought the order anywhere else.
   */
  async belongsElsewhere(wallet: string, account: string): Promise<boolean> {
    const { role, user } = await this.role(wallet);
    return role !== 'missing' && !(role === 'agent' && user === account);
  }

  /**
   * The most `account` lets `builder` charge, in tenths of a basis point. Right after an approval one of the venue's servers can still
   * hold the old one. So an answer that is not `good`, which would refuse an order or ask for a signature, is asked for twice more. When that
   * fails, `orLast` takes the last answer.
   */
  async approvedMax(
    account: string,
    {
      builder,
      good = () => true,
      orLast = false,
    }: { builder: string; good?: (most: number) => boolean | undefined; orLast?: boolean | undefined },
  ): Promise<number> {
    const ask = async () => whole(await this.info({ type: 'maxBuilderFee', user: account, builder }), 'maxBuilderFee');
    let held = await ask();
    for (let again = 0; again < 2 && !good(held); again += 1) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      const last = held;
      held = await ask().catch((error: unknown) => {
        if (orLast) return last;
        throw error;
      });
    }
    return held;
  }

  /** External: a builder needs 100 USDC of perps account value and the standard account mode ("Builder codes"). */
  builderStanding(builder: string, keptMs = 30_000): Promise<{ accountValue: Amount; mode: string }> {
    return this.builders.get(`builder:${builder}`, keptMs, async () => {
      const [state, mode] = await Promise.all([this.account(builder), this.info({ type: 'userAbstraction', user: builder })]);
      const summary = object(state.marginSummary, 'marginSummary');
      return { accountValue: money(summary.accountValue, 'accountValue'), mode: text(mode, 'userAbstraction') };
    });
  }

  /** The venue refused an order because of it, so what we know of it is wrong. */
  forgetBuilder(builder: string): void {
    this.builders.forget(`builder:${builder}`);
  }

  /** The venue's running total of builder fees credited to an address. It only grows; claiming does not lower it. */
  async builderRewards(address: string): Promise<Amount> {
    return money(object(await this.info({ type: 'referral', user: address }), 'referral').builderRewards, 'builderRewards');
  }

  async order(account: string, id: string): Promise<VenueOrder | null> {
    const oid = id.startsWith('0x') ? id : Number(id);
    const answer = object(await this.info({ type: 'orderStatus', user: account, oid }), 'orderStatus');
    if (answer.status === 'unknownOid') return null;
    return orderOf(object(answer.order, 'orderStatus.order'));
  }

  /**
   * All the orders that wait, or a refusal: a list that may have ended early is no proof that an order is not there. The plain list names every
   * one, with our id wherever the detailed lists have it (read from the testnet on 1 January 2027). One that is on both comes twice, the newer
   * row last. The plain list says no time of its own. Two looks are further apart than an answer can be old, so the second one is not
   * concluded from one that is from before the order.
   */
  private async waiting(account: string, told: readonly Json[]): Promise<Json[]> {
    if (!ordersMayLack(told.length)) return [...told];
    const all = list(await this.info({ type: 'openOrders', user: account }), 'every open order');
    if (all.length < told.length) throw unreadable('every open order', `a list of at least ${told.length}`);
    return [...told, ...all];
  }

  /** Every order waiting in the book for this account. */
  async openOrders(account: string): Promise<VenueOrder[]> {
    const told = list(await this.info({ type: 'frontendOpenOrders', user: account }), 'open orders');
    return (await this.waiting(account, told)).map((row) =>
      orderOf({ order: row, status: 'open', statusTimestamp: object(row, 'open order').timestamp ?? 0 }),
    );
  }

  /** The latest status of the account's recent orders (the venue keeps 2,000). */
  async history(account: string): Promise<VenueOrder[]> {
    const latest = new Map<string, VenueOrder>();
    for (const row of list(await this.info({ type: 'historicalOrders', user: account }), 'order history')) {
      const order = orderOf(object(row, 'order history row'));
      const before = latest.get(order.oid);
      // An order has a line for each status it had. At the same moment, "open" came first.
      if (!before || order.since > before.since || (order.since === before.since && before.status === 'open')) latest.set(order.oid, order);
    }
    return [...latest.values()];
  }

  /** One page of fills from `startTime` on, oldest first. */
  async fills(account: string, startTime: number, endTime?: number): Promise<VenueFill[]> {
    const until: Record<string, number> = endTime === undefined ? {} : { endTime };
    return fillsOf(await this.info({ type: 'userFillsByTime', user: account, startTime, ...until, aggregateByTime: false }));
  }

  /** The newest fills, whatever their time: the other end of a millisecond too full for one page. */
  async newestFills(account: string): Promise<VenueFill[]> {
    return fillsOf(await this.info({ type: 'userFills', user: account, aggregateByTime: false }));
  }

  /** Room for one send. Asked before an order is marked as sent, so "sent" always means it may have left. */
  async mayLeave(): Promise<boolean> {
    const caller = callers.getStore();
    const own = caller?.lane === 'leaving' || caller?.lane === 'stranger';
    return this.room(own ? caller : { lane: 'order', account: null }, 1).then(
      () => true,
      () => false,
    );
  }

  /**
   * Takes the room for one send, and for the question afterwards about what came of it, both or neither. Without the second one it would
   * be sent, and nobody could say how it ended.
   */
  async roomToSendAndAsk(type: string): Promise<<T>(run: () => Promise<T>) => Promise<T>> {
    const caller = callers.getStore() ?? NOBODY;
    const send = await this.room(caller, 1);
    const booked = await this.room(caller, weightOf(type), mostOf(type)).catch((error: unknown) => {
      send.weight = 0;
      throw error;
    });
    const paid: { type: string; booked: Booked | null } = { type, booked };
    return (run) =>
      callers.run({ ...caller, paid }, run).finally(() => {
        if (paid.booked) paid.booked.weight = 0;
        paid.booked = null;
      });
  }

  async send(body: string): Promise<ExchangeAnswer> {
    try {
      const res = await fetch(`${this.baseUrl}/exchange`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
      });
      if (res.status === 429) this.hold(res);
      const raw = await res.text();
      if (!res.ok) return { kind: 'unknown', why: `HTTP ${res.status}` };
      const answer = object(JSON.parse(raw), 'exchange answer');
      if (answer.status === 'err') return { kind: 'error', text: text(answer.response, 'error') };
      if (answer.status === 'ok') return { kind: 'ok', response: object(answer.response, 'response') };
      return { kind: 'unknown', why: 'an answer in no known form' };
    } catch (error) {
      return { kind: 'unknown', why: messageOf(error) };
    }
  }
}

export interface Positions {
  /** The moment the answer is about, in the venue's own words. */
  readonly at: number;
  readonly of: (coin: string) => Amount;
}
function positionsOf(state: JsonObject): Positions {
  const held = new Map<string, Amount>();
  for (const row of list(state.assetPositions, 'assetPositions')) {
    const p = object(object(row, 'assetPosition').position, 'position');
    held.set(text(p.coin, 'position coin'), money(p.szi, 'szi'));
  }
  return { at: whole(state.time, 'clearinghouseState time'), of: (coin) => held.get(coin) ?? 0n };
}

function orderOf(row: JsonObject): VenueOrder {
  const o = object(row.order, 'order');
  const size = money(o.origSz, 'origSz');
  return {
    oid: String(whole(o.oid, 'oid')),
    cloid: typeof o.cloid === 'string' ? o.cloid.toLowerCase() : null,
    status: text(row.status, 'status'),
    coin: text(o.coin, 'coin'),
    side: o.side === 'B' ? 'buy' : 'sell',
    limitPrice: money(o.limitPx, 'limitPx'),
    size,
    filled: sub(size, money(o.sz, 'sz')),
    since: whole(row.statusTimestamp, 'statusTimestamp'),
  };
}

function fillsOf(answer: Json): VenueFill[] {
  const page = list(answer, 'fills').map((entry): VenueFill => {
    const f = object(entry, 'fill');
    const side = f.side === 'B' ? 'buy' : 'sell';
    const size = money(f.sz, 'fill sz');
    const before = typeof f.startPosition === 'string' ? parseAmount(f.startPosition) : 0n;
    return {
      time: whole(f.time, 'fill time'),
      coin: text(f.coin, 'fill coin'),
      tid: String(whole(f.tid, 'tid')),
      oid: String(whole(f.oid, 'fill oid')),
      cloid: typeof f.cloid === 'string' ? f.cloid.toLowerCase() : null,
      side,
      price: money(f.px, 'fill px'),
      size,
      fee: money(f.fee, 'fill fee'),
      builderFee: f.builderFee === undefined || f.builderFee === null ? 0n : money(f.builderFee, 'builderFee'),
      feeToken: text(f.feeToken, 'feeToken'),
      startPosition: before,
      closesPosition: compare(abs(before), size) === 0 && (side === 'sell' ? before > 0n : before < 0n),
    };
  });
  return page.sort((a, b) => a.time - b.time);
}

export type PlacedLine =
  | { readonly kind: 'placed'; readonly oid: string; readonly filled: Amount | null }
  | { readonly kind: 'error'; readonly text: string }
  | { readonly kind: 'unknown'; readonly why: string };

/** The venue's word on the one order in an order action. */
export function placedLine(answer: ExchangeAnswer): PlacedLine {
  if (answer.kind !== 'ok') return answer;
  try {
    const statuses = list(object(answer.response.data, 'data').statuses, 'statuses');
    const line = object(statuses[0], 'status');
    if (typeof line.error === 'string') return { kind: 'error', text: line.error };
    const placed = object(line.resting ?? line.filled, 'placed');
    const filled = line.filled === undefined ? null : money(placed.totalSz, 'totalSz');
    return { kind: 'placed', oid: String(whole(placed.oid, 'oid')), filled };
  } catch (error) {
    return { kind: 'unknown', why: messageOf(error) };
  }
}

export const MIN_BUILDER_VALUE = parseAmount('100');
export const builderHasEnough = (value: Amount): boolean => compare(value, MIN_BUILDER_VALUE) >= 0;
export const builderModeIsStandard = (mode: string): boolean => mode === 'default' || mode === 'disabled';
