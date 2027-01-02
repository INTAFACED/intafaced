import { randomUUID } from 'node:crypto';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { Sql } from 'postgres';
import { add, formatAmount, max, min, mul, parseAmount as a, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  subAccountTransferAssetOf,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenue,
  type VenueIntent,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { partial } from '@intafaced/service-kit/testing';
import { PracticeStore, PracticeVenue } from '@intafaced/venue-practice';
import type { SentBy } from '../../venue/by-itself.js';
import { engineActor } from '../../venue/protections.js';
import { parseAgentAccountValues } from '../../venue/agent-account.js';
import { SqlDailyLossLimitStore } from '../../venue/daily-loss-limit-store.js';
import { DailyLossGuard } from '../../venue/daily-loss-limit.js';
import { SqlPreparedActionStore } from '../../venue/prepared-action-store.js';
import { UserVenueDoor } from '../../venue/user-venue-door.js';
import { listedTestStore } from '../../venue/venue-listing-store.js';
import { StoreVenueRoutingGate } from '../../venue/venue-listing.js';
import { PersonDayCounter } from '../../venue/person-day.js';
import { ideasLogin } from '../../trade-database.testkit.js';
import { SignedHere } from '../../venue/venue-without-wait.testkit.js';
import type { AskLab } from './lab-wants.js';
import type { TellEnded } from './trader-ended.js';
import type { AskTrader, TraderQuestion } from './trader-wants.js';
import { LiveRuns, parseLiveRunValues } from './live-runs.js';
import { MemoryFreezeRead } from './ports.js';
import { SignalRuns } from './signal-runs.js';
import { SignalStore, type RunKey, type Target } from './signal-store.js';
import { SqlLiveRunStore } from './sql-store.js';
import { runOfTerms, type Shown } from './trader-stands.js';
import { Unreadable } from './whole-day.js';

export const BUILDER = '0x00000000000000000000000000000000000000b1';
const MINUTE = 60_000;

const HALT = {
  id: 'TEST halt',
  scope: 'one' as const,
  reason: 'TEST',
  haltedBy: 'TEST',
  haltApprover: null,
  haltedAt: '2026-12-30T12:00:00.000Z',
};

type Submit = (prepared: PreparedVenueAction, forward: () => Promise<VenueSubmitOutcome>) => Promise<VenueSubmitOutcome>;

const isWrite = (text: unknown): boolean => /^\s*(insert|update|delete|with)\b/i.test(String(text));
/** Only a part of a question: nobody waits for it, so nobody hears that it failed. */
const isPart = (text: string): boolean => !isWrite(text) && !/^\s*select\b/i.test(text);

/** Something a test waits for. */
export function moment(): { readonly is: Promise<void>; readonly now: () => void } {
  let now: () => void = () => undefined;
  const is = new Promise<void>((resolve) => (now = resolve));
  return { is, now: () => now() };
}

/** Everything a process writes to the database and every action it sends goes through here, one step at a time. */
export interface Steps {
  readonly isDead: boolean;
  readonly step: <T>(name: string, does: () => PromiseLike<T>) => Promise<T>;
}

/** The end of a process, at one exact step. */
export class Death implements Steps {
  steps: string[] = [];
  isDead = false;
  /** `at`: which step it is, or the first one that begins like this. */
  constructor(
    private readonly at: number | string,
    private readonly when: 'before' | 'after',
  ) {}

  async step<T>(name: string, does: () => PromiseLike<T>): Promise<T> {
    if (this.isDead) throw new Error('TEST: this process is dead');
    this.steps.push(name);
    const isHere = typeof this.at === 'string' ? name.startsWith(this.at) : this.steps.length === this.at;
    if (isHere && this.when === 'before') this.die();
    const done = await does();
    if (isHere) this.die();
    // Another step of the same process can have been the last one while this one was under way.
    if (this.isDead) this.die();
    return done;
  }

  private die(): never {
    this.isDead = true;
    throw new Error('TEST: the process ended here');
  }
}

/** A process that is held up right before one exact step, and goes on from there once it is let: a slow machine, a long wait for the database. */
export class Pause implements Steps {
  readonly isDead = false;
  private readonly came = moment();
  private readonly goes = moment();
  private count = 0;
  /** What it was about to do. Null: it never came that far. */
  stoodAt: string | null = null;
  /** `at`: which step it is, or the first one of this name. */
  constructor(private readonly at: number | string) {}

  async step<T>(name: string, does: () => PromiseLike<T>): Promise<T> {
    this.count += 1;
    if (this.stoodAt === null && (this.count === this.at || name === this.at)) {
      this.stoodAt = name;
      this.came.now();
      await this.goes.is;
    }
    return does();
  }

  /** Until it stands still, or is done without. */
  async stands(work: Promise<unknown>): Promise<boolean> {
    await Promise.race([this.came.is, work.catch(() => undefined)]);
    return this.stoodAt !== null;
  }

  goOn(): void {
    this.goes.now();
  }
}

/** The same database, seen by a process that ends or is held up at one step. */
const mortal = (sql: Sql, death: Steps): Sql =>
  new Proxy(sql, {
    apply: (target, self, args: unknown[]) => {
      const text = Array.isArray(args[0]) ? args[0].join('?') : '';
      const ask = (): PromiseLike<unknown> => Reflect.apply(target, self, args);
      // A list of columns or values is no question of its own either: the statement it is a part of comes to its end by itself.
      const isStatement = Array.isArray(args[0]) && 'raw' in args[0];
      if (!isStatement || isPart(text)) return ask();
      if (isWrite(text)) return death.step(text.trim().replace(/\s+/g, ' ').slice(0, 60), ask);
      if (!death.isDead) return ask();
      const isOver = Promise.reject(new Error('TEST: this process is dead'));
      // A question can be put together from several ones, and then only the whole of it is waited for.
      isOver.catch(() => undefined);
      return isOver;
    },
    get: (target, name) => {
      const value: unknown = Reflect.get(target, name, target);
      if (name === 'begin')
        return (...work: Parameters<Sql['begin']>) => death.step('transaction', async (): Promise<unknown> => target.begin(...work));
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

/** The smallest step of the made-up markets. */
const LOT = a('0.00001');
/** A trader who is made up, and what svc-follow would say about them: `holds` is what a copy should hold after their newest trade. */
export function madeUpTrader(followId: string = randomUUID()) {
  let n = 0;
  let clock = () => new Date();
  const wants = new Map<string, { size: Amount; n: number; until: number }>();
  const state: { isSilent: boolean; asOf: Date | null; over: string | null } = { isSilent: false, asOf: null, over: null };
  const questions: TraderQuestion[] = [];
  const asks: AskTrader = async (question) => {
    questions.push(question);
    if (state.isSilent) throw new Unreadable('TEST: nobody can say right now what the trader holds');
    const coins = new Set([...question.held.keys(), ...[...wants].filter(([, { size }]) => size !== ZERO).map(([coin]) => coin)]);
    return {
      followId,
      asOfMs: (state.asOf ?? clock()).getTime(),
      wants: [...coins].map((coin) => {
        const one = wants.get(coin) ?? { size: ZERO, n: 0, until: 0 };
        // Like the real answer, it says less of what is held where the copy's own money no longer carries all of it.
        const held = question.held.get(coin)?.size ?? ZERO;
        const kept = (mul(max(held, sub(ZERO, held)), question.stays, 'floor') / LOT) * LOT;
        const size = question.stays >= a('1') ? one.size : one.size < ZERO ? max(one.size, sub(ZERO, kept)) : min(one.size, kept);
        return { symbol: coin, size, id: `follow:${followId}:${one.n}`, opensUntilMs: one.until, why: null };
      }),
      over: state.over,
    };
  };
  return {
    followId,
    asks,
    questions,
    state,
    of: (now: () => Date) => (clock = now),
    /** They trade, and from then on a copy should hold so much. Returns the number of their trade. */
    holds: (coin: string, size: string, lastsMs = MINUTE): string => {
      n += 1;
      const isShort = size.startsWith('-');
      wants.set(coin, { size: isShort ? sub(ZERO, a(size.slice(1))) : a(size), n, until: clock().getTime() + lastsMs });
      return `follow:${followId}:${n}`;
    },
  };
}
export type MadeUpTrader = ReturnType<typeof madeUpTrader>;

interface MarketRules {
  readonly maxLeverage?: number;
  readonly onlyIsolated?: boolean;
}
/** One practice exchange and one database, and as many processes of the service beside them as a test asks for. */
export function signalWorld(
  database: Sql,
  {
    at = '2026-12-30T12:00:00.000Z',
    strategyRuns = true,
    asks = null,
    trader = null,
    asksTrader = trader?.asks ?? null,
    tellsEnded = null,
    coins = ['BTC'],
    whole = new Set(),
    market = {},
    markets = {},
  }: {
    readonly at?: string;
    readonly strategyRuns?: boolean;
    readonly asks?: AskLab | null;
    readonly trader?: MadeUpTrader | null;
    readonly asksTrader?: AskTrader | null;
    readonly tellsEnded?: TellEnded | null;
    /** The markets of the exchange. The first one is the one that everything here is about unless it says otherwise. */
    readonly coins?: readonly string[];
    /** Those of them that are only sold whole. */
    readonly whole?: ReadonlySet<string>;
    /** `onlyIsolated`: each position there has only the money that was set aside for it. */
    readonly market?: MarketRules;
    /** Those of them that are not like the others. */
    readonly markets?: Readonly<Record<string, MarketRules>>;
  } = {},
) {
  let clock = Date.parse(at);
  const now = () => new Date(clock);
  trader?.of(now);
  const file = new PracticeStore(':memory:');
  const venue = new PracticeVenue({
    id: 'practice',
    displayName: 'Practice',
    appEnv: 'test',
    chainId: 421614,
    deposit: null,
    clock: now,
    store: file,
    markets: coins.map((coin) => {
      const { maxLeverage = 40, onlyIsolated = false } = { ...market, ...markets[coin] };
      return {
        coin,
        dex: null,
        szDecimals: whole.has(coin) ? 0 : 5,
        maxLeverage,
        onlyIsolated,
        marginTiers: [{ from: '0', maxLeverage }],
      };
    }),
    start: a('10000'),
    addresses: null,
    history: {
      candles: async () => [],
      candlesSoFar: async ({ endMs }) => ({
        rows: [],
        wholeToMs: endMs,
      }),
      fundingHistory: async () => [],
      wideBook: async ({ coin }) => ({
        coin,
        timeMs: clock,
        bids: [],
        asks: [],
      }),
    },
  });
  const [firstCoin = 'BTC'] = coins;
  const marks = new Map(coins.map((coin) => [coin, 60_000]));
  const price = (px: number, coin = firstCoin) => {
    marks.set(coin, px);
    // Sellers and buyers stand five dollars away, or about as far where a whole one costs less than that.
    const [away, sz] = px > 100 ? [5, '100'] : [px / 1_000, '1000000000'];
    const at = (side: number) => (px > 100 ? String(px + side * away) : (px + side * away).toPrecision(5));
    venue.onBook({ coin, timeMs: clock, bids: [{ px: at(-1), sz }], asks: [{ px: at(1), sz }] });
    const none = { dayOpen: null, funding: null, openInterest: null, dayBaseVolume: null, dayVolume: null };
    venue.onPrices({ coin, mark: String(px), oracle: String(px), ...none });
  };
  const prices = () => marks.forEach((px, coin) => price(px, coin));
  prices();

  const wallet = privateKeyToAccount(generatePrivateKey());
  const owner = wallet.address.toLowerCase();
  const userId = randomUUID();
  const person = partial<Principal>({
    sub: userId,
    userId,
    sid: randomUUID(),
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(clock + 30 * 24 * 60 * MINUTE),
  });
  const freeze = new MemoryFreezeRead();
  const personLimits = new SqlDailyLossLimitStore(database);

  /** Every action that reached the exchange, and what a test does to an answer on its way back. */
  const sent: PreparedVenueAction[] = [];
  const wire: { submit: Submit | null } = { submit: null };

  /** `only`: it comes to this run alone, as when two processes share the runs between them. */
  const process = (
    over: { readonly signals?: boolean; readonly halted?: boolean; readonly only?: () => RunKey; readonly death?: Steps } = {},
  ) => {
    const { death, only } = over;
    const sql = death ? mortal(database, death) : database;
    const through = new Proxy(venue, {
      get(target, name) {
        const value: unknown = Reflect.get(target, name, target);
        if (name === 'submit')
          return (prepared: PreparedVenueAction, signature: Parameters<UserVenue['submit']>[1]) => {
            const forward = () => {
              sent.push(prepared);
              return target.submit(prepared, signature);
            };
            const send = () => (wire.submit ? wire.submit(prepared, forward) : forward());
            return death ? death.step(`send ${prepared.intent.kind}`, send) : send();
          };
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const door = new UserVenueDoor({
      connect: async () => through,
      appEnv: 'test',
      slippageCapBps: 50,
      closeSlippageBps: 1000,
      store: new SqlPreparedActionStore(sql),
      stepUp: { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) },
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(
        listedTestStore(
          coins.map((coin) => `${coin}-PERP`),
          'practice',
        ),
      ),
      now,
      dailyLoss: new DailyLossGuard({ store: personLimits, now, days: strategyRuns ? new PersonDayCounter() : undefined }),
      strategyRuns,
      wait: async (ms) => void (clock += ms),
    });
    const values = parseAgentAccountValues({
      TRADE_AGENT_ACCOUNT_CEILING: '500',
      TRADE_AGENT_ACCOUNT_ASSET: 'USDC',
      TRADE_AGENT_KEY_SEED: 'intafaced unit TEST signal runs seed',
      TRADE_AGENT_MAX_ORDER_NOTIONAL: '100',
      TRADE_AGENT_WORST_PRICE_BPS: '200',
      TRADE_AGENT_MARKETS: 'ETH-PERP',
    });
    const ideas = ideasLogin(database);
    const store = new SignalStore(death ? mortal(ideas, death) : ideas, sql);
    const live = new SqlLiveRunStore(sql);
    // Other people of the same database trade on an exchange of their own.
    const [listActive, unfinished, endedCopies] = [live.listActive.bind(live), store.unfinished.bind(store), store.endedCopies.bind(store)];
    const isMine = (run: RunKey) => run.userId === userId && (!only || run.runId === only().runId);
    live.listActive = async () => (await listActive()).filter(isMine);
    store.unfinished = async () => (await unfinished()).filter(isMine);
    store.endedCopies = async () => (await endedCopies()).filter(isMine);
    const isOn = over.signals !== false;
    const signals = new SignalRuns({
      door,
      runs: live,
      store,
      personLimits,
      asset: 'USDC',
      worstPriceBps: values.bounds.worstPriceBps,
      closeSlippageBps: 1e3,
      largestOrder: isOn ? a('5000') : null,
      asks,
      asksTrader,
      tellsEnded,
      isOn,
      now,
    });
    const runs = new LiveRuns({
      door,
      store: live,
      values: parseLiveRunValues(
        { TRADE_QUANT_LIVE: 'on', TRADE_QUANT_LIVE_HEARTBEAT_MS: '3000', APP_ENV: 'test' },
        { asset: values.asset, keySeed: values.keySeed, bounds: values.bounds },
      ),
      strategies: null,
      freeze,
      liveTier: async () => 'basic',
      signals,
      halts: over.halted ? { haltOf: async (whose, strategyId) => ({ ...HALT, userId: whose, strategyId }) } : null,
      now,
    });
    return { door, runs, signals, store, live };
  };
  const first = process();

  const hand = new SignedHere();
  const sign = (prepared: PreparedVenueAction) => hand.sign(wallet, prepared);
  let pressed = 0;
  /** The person's own hand, on their main account or on one beside it. */
  const press = async (
    intent: VenueIntent,
    subAccount: string | null = null,
    { on = first, removesStop = false }: { readonly on?: typeof first; readonly removesStop?: boolean } = {},
  ) => {
    const isNamed = 'subAccountKey' in intent || 'moveKey' in intent || 'clientOrderKey' in intent;
    const { actionKey, prepared } = await on.door.prepare(person, {
      owner,
      subAccount,
      signer: {
        role: 'owner',
        address: owner,
      },
      intent,
      actionKey: isNamed ? undefined : `test:press:${userId}:${++pressed}`,
      removesStop,
    });
    const { outcome } = await on.door.submit(person, actionKey, await sign(prepared));
    if (!outcome.definite || !outcome.accepted) throw new Error(`the exchange did not take ${intent.kind}: ${JSON.stringify(outcome)}`);
    return outcome;
  };
  /** The person's wallet at the exchange itself, past our service: no rule of ours can hold that back. */
  const atTheExchange = async (intent: VenueIntent, subAccount: string | null) => {
    const prepared = await venue.prepare({ venueId: 'practice', owner, subAccount }, { role: 'owner', address: owner }, intent);
    const outcome = await venue.submit(prepared, await sign(prepared));
    if (!outcome.definite || !outcome.accepted) throw new Error(`the exchange did not take ${intent.kind}: ${JSON.stringify(outcome)}`);
    return outcome;
  };
  const byHand = (side: 'buy' | 'sell', size: string, over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
    kind: 'place_order',
    symbol: 'BTC-PERP',
    side,
    type: 'market',
    amount: a(size),
    timeInForce: 'IOC',
    reduceOnly: false,
    price: a(String((marks.get(firstCoin) ?? 0) + (side === 'buy' ? 100 : -100))),
    clientOrderKey: `test:order:${randomUUID()}`,
    builderFee: null,
    ...over,
  });

  const main = { venueId: 'practice', owner, subAccount: null };
  let isFeeAgreed = false;
  const agree = async () => {
    if (!isFeeAgreed) await press({ kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('1') });
    isFeeAgreed = true;
  };
  /** An account beside the main one, with money on it. */
  const account = async (amount: string) => {
    await agree();
    const known = new Set((await venue.subAccounts(main)).value.map((one) => one.subAccount));
    await press({ kind: 'create_sub_account', name: `run ${known.size + 1}`, subAccountKey: `own:sub-account:${randomUUID()}` });
    const made = (await venue.subAccounts(main)).value.find((one) => !known.has(one.subAccount));
    if (!made) throw new Error('no account was made');
    await press({
      kind: 'sub_account_transfer',
      subAccount: made.subAccount,
      direction: 'into_sub_account',
      asset: subAccountTransferAssetOf({}, 'USDC'),
      amount: a(amount),
      moveKey: `own:move:${randomUUID()}`,
    });
    return made.subAccount.toLowerCase();
  };

  const asked = (subAccount: string, over: { readonly limits?: object; readonly signal?: object } = {}) => ({
    runId: randomUUID(),
    strategyId: 'trend',
    strategyVersion: 1,
    restartAttempts: 0,
    statePolicy: 'keep',
    owner,
    subAccount,
    signal: {
      name: 'TEST trend',
      symbol: 'BTC-PERP',
      intervalMs: MINUTE,
      orderValue: '1000',
      stopPercent: '1',
      source: 'strategy',
      ...over.signal,
      limits: {
        maxOrder: '1100',
        maxOpen: '2000',
        maxLeverage: '5',
        dailyLoss: '500',
        totalLoss: '500',
        ordersPerMinute: 60,
        markets: ['BTC-PERP'],
        ...over.limits,
      },
    },
  });
  /** The same for a trader, on terms as svc-follow shows them. */
  const askedToFollow = (subAccount: string, followId: string, over: Partial<Shown['terms']> = {}) => {
    const signal = runOfTerms(shownTerms(over, traderOf(followId)), { maxOrder: a('5000') });
    return { ...asked(subAccount), signal: { ...signal, name: 'TEST trader', source: 'trader', followId } };
  };
  const begin = async (
    request: Record<string, unknown> & { readonly runId: string; readonly subAccount: string },
    on = first,
  ): Promise<RunKey & { readonly subAccount: string }> => {
    const { next } = await on.runs.start(person, {}, request, 'DE');
    if (!next?.prepared) throw new Error('nothing to sign');
    await on.runs.submit(person, request.runId, next.actionKey, await sign(next.prepared));
    return { userId, runId: request.runId, subAccount: request.subAccount };
  };
  const start = async (over: Parameters<typeof asked>[1] & { readonly money?: string } = {}) =>
    begin(asked(await account(over.money ?? '1000'), over));

  /** A closed candle and what the strategy wants after it. */
  const signal = async (run: RunKey, target: Target, candle = new Date(Math.floor(clock / MINUTE) * MINUTE)) => {
    await first.store.putSignal(run, { candle, target }, now());
    return candle;
  };

  const at_ = (subAccount: string | null) => ({ ...main, subAccount });
  const look = async (subAccount: string | null) => {
    const [positions, orders, fills, summary] = await Promise.all([
      venue.positions(at_(subAccount)),
      venue.openOrders(at_(subAccount)),
      venue.fills(at_(subAccount), new Date(0)),
      venue.accountSummary(at_(subAccount)),
    ]);
    return {
      positions: positions.value.filter((p) => p.size > ZERO).map((p) => ({ side: p.side, size: formatAmount(p.size) })),
      /** Every market by its coin. Below zero: a short. */
      held: Object.fromEntries(
        positions.value
          .filter((p) => p.size > ZERO)
          .map((p) => [p.symbol.replace('-PERP', ''), formatAmount(p.side === 'long' ? p.size : sub(ZERO, p.size))]),
      ),
      stops: orders.value.map((o) => ({ side: o.side, size: formatAmount(o.remaining), at: o.trigger && formatAmount(o.trigger.price) })),
      stopsOf: (coin: string) =>
        orders.value
          .filter((o) => o.symbol === `${coin}-PERP`)
          .map((o) => `${formatAmount(o.remaining)} at ${formatAmount(o.trigger?.price ?? ZERO)}`),
      fills: fills.value,
      equity: summary.value.equity,
    };
  };
  /** What an account is worth, once more, from every single trade: what it was given, what it made, and every fee. */
  const fromTheTrades = async (subAccount: string, given: Amount): Promise<Amount> => {
    const { fills } = await look(subAccount);
    return fills.reduce((sum, f) => {
      const flow = mul(f.price, f.amount);
      const paid = f.side === 'buy' ? sub(ZERO, flow) : flow;
      return sub(add(sum, paid), add(f.venueFee, f.builderFee));
    }, given);
  };
  const setPersonLimit = (limit: string, mode: 'blocking' | 'advisory' = 'blocking') =>
    personLimits.update({ userId, venueId: 'practice', owner }, () => ({
      userId,
      venueId: 'practice',
      owner,
      asset: 'USDC',
      createdAt: now(),
      updatedAt: now(),
      active: {
        limit: a(limit),
        mode,
      },
      pending: null,
      reachedAt: null,
    }));

  /** A key of ours that may trade on this account, as every engine that trades by itself has one. */
  const ourKey = async (subAccount: string | null = null) => {
    await agree();
    const key = privateKeyToAccount(generatePrivateKey());
    const agent = key.address.toLowerCase();
    const validUntil = new Date(clock + 24 * 60 * MINUTE);
    await press({ kind: 'approve_agent', agentAddress: agent, agentName: 'TEST', validUntil }, subAccount);
    const actor = engineActor(userId, 'basic');
    return async (intent: PlaceUserOrderIntent, on = first) => {
      const { actionKey, prepared } = await on.door.prepare(actor, {
        owner,
        subAccount,
        signer: { role: 'agent', address: agent },
        intent,
      });
      const signature = { ...(await hand.sign(key, prepared)), signedBy: agent };
      const send = async (sentBy?: SentBy | null) => (await on.door.submit(actor, actionKey, signature, sentBy ? { sentBy } : {})).outcome;
      return { actionKey, prepared, send };
    };
  };

  /** What a run sent to the exchange, each action once however often it left. */
  const orders = (of: 'place_orders' | 'place_order') => {
    const all = sent.filter(({ intent, signer }) => intent.kind === of && signer.role === 'agent');
    return { left: all.length, different: new Set(all.map((one) => one.digest)).size };
  };

  return {
    orders,
    ourKey,
    first,
    process,
    person,
    userId,
    owner,
    venue,
    main,
    freeze,
    personLimits,
    sent,
    wire,
    now,
    price,
    sign,
    press,
    atTheExchange,
    byHand,
    agree,
    account,
    asked,
    askedToFollow,
    begin,
    start,
    follows: async (followId: string, over: Partial<Shown['terms']> = {}) =>
      begin(askedToFollow(await account(String(over.money ?? '1000')), followId, over)),
    signal,
    look,
    fromTheTrades,
    setPersonLimit,
    wait: (ms: number) => {
      clock += ms;
      prices();
    },
    state: async (run: RunKey) => {
      const r = await first.live.find(run.userId, run.runId);
      return (
        r && {
          state: r.state,
          endReason: r.endReason,
        }
      );
    },
    said: async (run: RunKey) => (await first.live.events(run.userId, run.runId)).map((e) => `${e.kind}: ${e.detail}`),
    close: () => file.close(),
  };
}
/** Another address for every follow, unless a test wants two follows of one trader. */
export const traderOf = (followId: string): string => `0x${followId.replaceAll('-', '').toLowerCase()}00000000`;
export const shownTerms = (over: Partial<Shown['terms']> = {}, trader = `0x${'ab'.repeat(20)}`): Shown => ({
  trader,
  verdict: 'would_have_made',
  few: false,
  says: 'TEST: it would have made something.',
  terms: {
    money: '1000',
    share: '1',
    mostLeverage: '1',
    mostPerMarket: '1',
    mostLoss: '0.3',
    stop: '0.1',
    delaySeconds: 10,
    days: 30,
    atStart: 'wait',
    ...over,
  },
});
export type SignalWorld = ReturnType<typeof signalWorld>;
