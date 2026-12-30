import { appendFileSync } from 'node:fs';
import type { Sql } from 'postgres';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { TRPCError, type Context } from '@intafaced/contracts/trpc';
import type { TestDatabase } from '@intafaced/db';
import { add, compare, formatAmount, isNegative, mul, parseAmount as a, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  subAccountTransferAssetOf,
  VenueRefusalError,
  type PreparedVenueAction,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { newAlertKey, takeAlert } from './alerts.js';
import { EverythingOff } from './everything-off.js';
import { LiveRunError } from './live-runs.js';
import { BUILDER, Death, madeUpTrader, shownTerms, signalWorld, type MadeUpTrader, type SignalWorld } from './signal-runs.testkit.js';
import { StrategyDoor } from './strategy-door.js';
import { strategyRunsRouter } from './strategy-runs-router.js';
import { OPENS_BY_MS, type TraderWants } from './trader-runs.js';
import type { AskStands } from './trader-stands.js';
import { Unreadable } from './whole-day.js';

/**
 * Random stories of one person with a few strategies and copies of made-up traders, on a pretend exchange in memory. Everything they and the world can do happens in a random
 * order: a start with each of its signatures, stopping, bringing money back, alerts, trades and moves by hand, limits, a freeze, midnight, what the traders do and
 * whether anybody can see it, a permission
 * that runs out after months and is given again, a process that dies. Any answer of the exchange can be lost, late or a refusal. After every step the exchange is the judge of what happened and of what the
 * service says about it. RUNS sets how many, SEED where to begin, and a story that fails says its own seed. With GO_ON it goes on after a fault, up to
 * MOST_MS, and RUNS_LOG gets what happened.
 */
const RUNS = Number(process.env.RUNS ?? 20);
const SEED = Number(process.env.SEED ?? 1);
const STEPS = Number(process.env.STEPS ?? 35);

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
const LOST = { definite: false, reason: 'timeout' } as const;
const NOT_YET = 'the exchange has not said yet';
const DUST = a('0.000001');

function numbers(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const whole = (low: number, high: number) => low + Math.floor(next() * (high - low + 1));
  return {
    next,
    whole,
    is: (share: number) => next() < share,
    id: () => {
      const hex = Array.from({ length: 32 }, () => whole(0, 15).toString(16)).join('');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
    },
    one: <T>(list: readonly T[]): T | undefined => list[whole(0, list.length - 1)],
  };
}
type Numbers = ReturnType<typeof numbers>;

type Caller = ReturnType<ReturnType<typeof strategyRunsRouter>['createCaller']>;
type Asked = Parameters<Caller['start']>[0];
type AskedIdea = Exclude<Asked, { source: 'trader' }>;
type AskedCopy = Extract<Asked, { source: 'trader' }>;
type Started = Awaited<ReturnType<Caller['start']>>;
type Sign = Omit<NonNullable<Started['sign']>, 'step'>;
type RunSeen = NonNullable<Started['run']>;
type Now = Awaited<ReturnType<Caller['now']>>;

/** The markets, with the price each begins at. */
const PRICES = { BTC: 60_000, ETH: 3_000, SOL: 1_000 } as const;
type Coin = keyof typeof PRICES;
const COINS = Object.keys(PRICES) as Coin[];

/** Whom a run follows, and all that was ever said about them: a run may act on nothing else. */
interface Followed {
  readonly trader: MadeUpTrader;
  readonly shown: ReturnType<typeof shownTerms>;
  readonly told: TraderWants[];
}
interface MyRun {
  asked: Asked;
  /** Null: an idea of theirs, which hears alerts. */
  readonly follows: Followed | null;
  sign: NonNullable<Started['sign']> | null;
  key: string | null;
  /** They were told that this start is over, or that it trades no more. How often it had opened something by then. */
  over: number | null;
  opened: number;
  /** What its account had made when it began, and when that was. All that was made there since is its own, until its account goes to a later one. */
  began: { readonly made: Amount; readonly at: number } | null;
  /** They stopped it, or everything, so that it closes. */
  closes: boolean;
  /** What they were asked to sign last so that it goes on after its permission ends. */
  renewal: Sign | null;
}

/** What was sent and has not arrived yet. */
interface Late {
  readonly prepared: PreparedVenueAction;
  readonly arrive: () => Promise<VenueSubmitOutcome>;
}

const negative = (value: Amount): Amount => (isNegative(value) ? sub(ZERO, value) : ZERO);
const sizeOf = (value: Amount): Amount => (isNegative(value) ? sub(ZERO, value) : value);
const movable = (value: Amount): Amount => value - (value % DUST);

class Story {
  readonly log: string[] = [];
  readonly wrong: string[] = [];
  readonly did = new Map<string, number>();
  private readonly w: SignalWorld;
  private readonly runs: MyRun[] = [];
  private readonly homes: { readonly runId: string; readonly sign: Sign }[] = [];
  private readonly late: Late[] = [];
  /** What they do next while money is on its way: the moments in between are where things go wrong, and chance alone meets them too rarely. */
  private readonly next: (() => Promise<void>)[] = [];
  /** The exchange took or refused these, so the same bytes do nothing any more. */
  private readonly done = new Set<string>();
  private readonly signed = new Map<string, PreparedVenueAction>();
  private on: SignalWorld['first'];
  /** The money they moved by hand to or from an account of a strategy: from then on its amounts are their own. */
  private readonly byHand = new Set<string>();
  /** In some stories months go by, and the permissions of what trades run out. */
  private months: number;
  /** The day that began while something else happened at the same moment: which of the two was first nobody can say, so its figures aren't judged. */
  private unsureDay: number | null = null;
  private readonly midnights = new Map<number, ReadonlyMap<string, number>>();
  private readonly traders = new Map<string, Followed>();
  /** Which signed bytes opened something for one trade of theirs: there can never be others. */
  private readonly openedBy = new Map<string, string>();
  private madeBefore = new Map<string, Amount>();
  private trouble = 0;
  private isUp = true;
  /** Several things happen at the same moment, so an answer can be older than what stands now. */
  private isBusy = false;
  private hasDied = false;
  private death: Death | null = null;
  private isFrozen = false;
  private froze = false;
  private limitNow: Amount | null = null;
  private readonly marks = new Map<string, number>(Object.entries(PRICES));

  constructor(
    private readonly sql: Sql,
    private readonly r: Numbers,
  ) {
    this.w = signalWorld(sql, {
      at: r.is(0.5) ? '2026-12-30T23:40:00.000Z' : '2026-12-30T12:00:00.000Z',
      coins: COINS,
      asksTrader: (question) => this.asksAbout(question),
    });
    for (const [coin, px] of this.marks) this.w.price(px, coin);
    this.on = this.w.first;
    this.months = r.is(0.25) ? r.whole(12, STEPS - 8) : Infinity;
    this.unreliable();
    this.w.wire.submit = (prepared, forward) => this.sends(prepared, forward);
  }

  close() {
    this.w.close();
  }

  private say(what: string) {
    this.log.push(what);
  }
  private count(what: string) {
    this.did.set(what, (this.did.get(what) ?? 0) + 1);
  }
  private must(holds: boolean, what: string) {
    if (!holds) this.wrong.push(what);
  }

  // The exchange, and the way to it

  /** Any look at the exchange can go unanswered for a while. The price of midnight is there unless it was lost for good. */
  private unreliable() {
    const { venue } = this.w;
    const fails = () => {
      if (!this.isUp && this.r.is(0.25))
        throw new VenueRefusalError({ venueId: 'practice', code: 'venue_down', detail: 'TEST: nobody answers' });
    };
    const unsure = <T extends readonly unknown[], O>(real: (...args: T) => Promise<O>) => {
      return async (...args: T): Promise<O> => {
        fails();
        return real(...args);
      };
    };
    venue.positions = unsure(venue.positions.bind(venue));
    venue.openOrders = unsure(venue.openOrders.bind(venue));
    venue.fills = unsure(venue.fills.bind(venue));
    venue.accountSummary = unsure(venue.accountSummary.bind(venue));
    venue.fundingPayments = unsure(venue.fundingPayments.bind(venue));
    venue.subAccounts = unsure(venue.subAccounts.bind(venue));
    venue.transfer = unsure(venue.transfer.bind(venue));
    venue.agents = unsure(venue.agents.bind(venue));
    venue.orderByClientId = unsure(venue.orderByClientId.bind(venue));
    const hour = 60 * MINUTE;
    venue.candles = async (symbol, _step, ask) => {
      fails();
      const openBefore = typeof ask === 'object' ? ask.openBefore : undefined;
      const px = openBefore && this.midnights.get(openBefore.getTime())?.get(symbol.replace('-PERP', ''));
      if (!openBefore || px === undefined) return { venueId: 'practice', asOf: this.w.now(), value: [] };
      const price = a(String(px));
      const last = { openPrice: price, highPrice: price, lowPrice: price, closePrice: price, baseVolume: a('1') };
      return { venueId: 'practice', asOf: this.w.now(), value: [{ openAt: new Date(openBefore.getTime() - hour), ...last }] };
    };
  }

  private async sends(prepared: PreparedVenueAction, forward: () => Promise<VenueSubmitOutcome>): Promise<VenueSubmitOutcome> {
    if (!this.done.has(prepared.digest)) await this.mayBeSent(prepared);
    this.signed.set(prepared.digest, prepared);
    const arrive = () => this.arrives(prepared, forward);
    // Moves of money are few, and what can go wrong with them matters most.
    const trouble = prepared.intent.kind === 'sub_account_transfer' ? Math.min(1.6 * this.trouble, 0.6) : this.trouble;
    const fate = this.r.is(trouble) ? this.r.one(['lost', 'late', 'never', 'down', 'down after', 'refused'] as const) : 'taken';
    if (fate !== 'taken') this.say(`   the exchange, ${keyOf(prepared)}: ${fate}`);
    if (fate === 'lost') await arrive();
    if (fate === 'late') this.late.push({ prepared, arrive });
    if (fate === 'late' && prepared.intent.kind === 'sub_account_transfer' && this.r.is(0.6)) this.meanwhile(prepared);
    if (fate === 'down after') await arrive();
    if (fate === 'down' || fate === 'down after')
      throw new VenueRefusalError({ venueId: 'practice', code: 'venue_down', detail: 'TEST: the connection broke' });
    if (fate === 'refused') return this.refuses(prepared, 'venue_rejected');
    return fate === 'taken' ? arrive() : LOST;
  }

  /** While a move is late they stop what it was for, start something else or ask for the money, and only then it arrives. */
  private meanwhile(prepared: PreparedVenueAction) {
    const run = this.runs.find(({ asked }) => keyOf(prepared).includes(asked.runId));
    const [stops, asks] = [this.r.is(0.7), this.r.is(0.4)];
    if (run && stops) this.next.push(() => this.stop(run, 'close'));
    if (run && asks) this.next.push(() => this.back(run));
    this.next.push(
      () => this.startWhole(),
      () => this.arrive(prepared),
    );
  }

  /** A refusal uses the signed bytes up: another copy of them does nothing any more. */
  private refuses(prepared: PreparedVenueAction, code: 'venue_rejected' | 'nonce_rejected'): VenueSubmitOutcome {
    const isUsed = this.done.has(prepared.digest);
    this.done.add(prepared.digest);
    const refusal = { venueId: 'practice', code: isUsed ? ('nonce_rejected' as const) : code, detail: 'TEST: not taken' };
    return { definite: true, accepted: false, refusal, asOf: this.w.now() };
  }

  private async arrives(prepared: PreparedVenueAction, forward: () => Promise<VenueSubmitOutcome>): Promise<VenueSubmitOutcome> {
    if (this.done.has(prepared.digest)) return this.refuses(prepared, 'nonce_rejected');
    const end = prepared.signedExpiryMs ?? prepared.expiresAtMs ?? Infinity;
    if (this.w.now().getTime() >= end) return this.refuses(prepared, 'nonce_rejected');
    const { intent, account } = prepared;
    const key = keyOf(prepared);
    const holders = intent.kind === 'sub_account_transfer' ? await this.holders(intent.subAccount) : [];
    const outcome = await forward();
    if (outcome.definite) this.done.add(prepared.digest);
    if (!outcome.definite || !outcome.accepted) return outcome;
    this.count(intent.kind);
    if (intent.kind === 'sub_account_transfer') {
      const place = intent.subAccount.toLowerCase();
      const forRun = key.startsWith('algo:fund:') ? key.split(':').at(-2) : null;
      if (forRun)
        this.must(
          holders.every((one) => one === forRun),
          `money for ${short(forRun)} arrived on an account that ${holders.map(short).join()} has`,
        );
      else if (key.startsWith('own:move:back:')) {
        // One that is over and is stopped once more while its own money goes home has nothing there to close.
        const others = holders.filter(
          (one) => !(key.includes(one) && this.runs.some(({ asked, over }) => asked.runId === one && over !== null)),
        );
        this.must(others.length === 0, `money left an account that ${others.map(short).join()} has`);
      } else this.byHand.add(place);
    }
    const run = /^algo:order:([0-9a-f-]+):.*:open$/.exec(key)?.[1];
    if (run && (await this.w.venue.positions(account)).value.some((one) => one.size > ZERO)) {
      this.count('opened');
      const mine = this.runs.find((one) => one.asked.runId === run);
      if (mine) mine.opened += 1;
      this.must(!mine || mine.over === null, `${short(run)} opened something after it was said to be over`);
      if (mine?.follows) this.count('copied');
      const before = this.openedBy.get(key) ?? prepared.digest;
      this.openedBy.set(key, prepared.digest);
      this.must(before === prepared.digest, `${key} opened twice`);
    }
    return outcome;
  }

  /** What leaves for the exchange by itself has to be allowed at this moment. */
  private async mayBeSent(prepared: PreparedVenueAction) {
    const key = keyOf(prepared);
    const { intent, account } = prepared;
    const run = /^algo:order:([0-9a-f-]+):.*:open$/.exec(key)?.[1];
    if (!run || intent.kind !== 'place_orders' || account.subAccount === null || this.signed.has(prepared.digest)) return;
    const up = this.isUp;
    this.isUp = true;
    this.must(!(this.isFrozen && !this.froze), `${short(run)} opens while the account is frozen`);
    const until = (await this.w.first.live.find(this.w.userId, run))?.permissionUntil;
    this.must(!until || until > this.w.now(), `${short(run)} opens after its permission ran out`);
    const [entry, stop] = intent.orders;
    if (!entry?.price || !stop?.trigger) return this.must(false, `${short(run)} opens without a stop`);
    const away = compare(entry.price, stop.trigger.price) > 0 ? sub(entry.price, stop.trigger.price) : sub(stop.trigger.price, entry.price);
    const atStop = mul(entry.amount, away);
    const held = await this.w.first.store.limits({ userId: this.w.userId, runId: run }, this.w.now());
    const mine = this.runs.find(({ asked }) => asked.runId === run);
    if (mine?.follows) await this.mayCopy(mine.follows, key, { ...account, subAccount: account.subAccount }, entry);
    const lost = negative(await this.todayOf(mine, account.subAccount));
    if (held && !this.isBusy && this.knowsDay)
      this.must(
        compare(add(lost, atStop), held.limits.dailyLoss) <= 0,
        `${short(run)} lost ${formatAmount(lost)} today, risks ${formatAmount(atStop)}, and may lose ${formatAmount(held.limits.dailyLoss)}`,
      );
    if (this.limitNow !== null && !this.isBusy && this.knowsDay) {
      const all = negative(await this.todayOfAll());
      this.must(
        compare(add(all, atStop), this.limitNow) <= 0,
        `they lost ${formatAmount(all)} today, ${short(run)} risks ${formatAmount(atStop)}, and their limit is ${formatAmount(this.limitNow)}`,
      );
    }
    this.isUp = up;
  }

  /** What opens for a copy answers one trade of theirs that was told not long ago, goes their way, and never makes it larger than their part. */
  private async mayCopy(
    { told }: Followed,
    key: string,
    account: Parameters<SignalWorld['venue']['positions']>[0],
    { symbol, side, amount }: { readonly symbol: string; readonly side: 'buy' | 'sell'; readonly amount: Amount },
  ) {
    const now = this.w.now().getTime();
    const has = heldOf((await this.w.venue.positions(account)).value).get(symbol) ?? ZERO;
    const next = side === 'buy' ? add(has, amount) : sub(has, amount);
    const isTold = told.some(
      ({ asOfMs, wants }) =>
        now - asOfMs <= OPENS_BY_MS + SECOND &&
        wants.some(
          (one) =>
            `${one.symbol}-PERP` === symbol &&
            key.includes(`:t${one.id.split(':').at(-1)}:`) &&
            now < one.opensUntilMs + SECOND &&
            isNegative(one.size) === isNegative(next) &&
            compare(sizeOf(next), sizeOf(one.size)) <= 0,
        ),
    );
    this.must(isTold, `${key} makes it hold ${formatAmount(next)} ${symbol}, and nobody said that it should`);
  }
  /** Answers about a trader that arrive with the next look. */
  private readonly answersLate: (() => void)[] = [];
  /** svc-follow, as a run asks it. Its answer can fail, or arrive so late that nobody waits for it. */
  private async asksAbout(question: Parameters<MadeUpTrader['asks']>[0]): Promise<TraderWants> {
    const { trader, told } = this.traders.get(question.followId)!;
    if (this.r.is(this.trouble / 4)) throw new Unreadable('TEST: no answer about the trader');
    const says = await trader.asks(question);
    told.push(says);
    if (this.r.is(this.trouble / 10)) await new Promise<void>((arrives) => this.answersLate.push(arrives));
    return says;
  }
  private readonly stands: AskStands = async ({ followId, userId }) => {
    const followed = this.traders.get(followId);
    if (!followed || userId !== this.w.userId) return { is: 'not_theirs' };
    return this.r.is(this.trouble / 4) ? { is: 'unread' } : { is: 'may_run', shown: followed.shown };
  };

  /** The runs that trade on an account, wait for a signature there or still close something, as they are stored. */
  private async holders(subAccount: string): Promise<readonly string[]> {
    const rows = await this.sql<{ run_id: string }[]>`
      SELECT r.run_id::text FROM trade.quant_live_runs r JOIN trade.quant_signal_runs s USING (user_id, run_id)
      WHERE r.user_id = ${this.w.userId} AND lower(r.sub_account) = ${subAccount.toLowerCase()} AND (
        r.state IN ('signing', 'running', 'unknown') OR s.wants_flat OR EXISTS (
          SELECT 1 FROM trade.quant_live_run_orders o WHERE o.user_id = s.user_id AND o.run_id = s.run_id AND o.settled_at IS NULL))`;
    return rows.map((one) => one.run_id);
  }

  /** What is stored about them, for whoever looks into a fault. */
  async stored(): Promise<string> {
    const { sql } = this;
    const user = this.w.userId;
    const rows = {
      runs: await sql`
        SELECT r.run_id, r.state, r.end_reason, r.permission, r.sub_account, s.wants_flat, s.holds_account
        FROM trade.quant_live_runs r LEFT JOIN trade.quant_signal_runs s USING (user_id, run_id) WHERE r.user_id = ${user}`,
      signals: await this
        .sql`SELECT run_id, candle, target, received_at, acted_at, outcome FROM trade.quant_run_signals WHERE user_id = ${user}`,
      orders: await sql`
        SELECT action_key, state, side, size, reduce_only, created_at, settled_at FROM trade.quant_live_run_orders WHERE user_id = ${user}`,
      log: await sql`SELECT run_id, at, kind, detail FROM trade.quant_live_run_events WHERE user_id = ${user} ORDER BY at`,
      moves: await sql`
        SELECT business_key, kind, signature IS NOT NULL AS signed, last_outcome ->> 'definite' AS definite, last_outcome ->> 'accepted' AS accepted
        FROM trade.user_venue_actions WHERE user_id = ${user}`,
    };
    return Object.entries(rows)
      .map(([of, them]) => `${of}\n${them.map((one) => `  ${JSON.stringify(Object.values(one))}`).join('\n')}`)
      .join('\n');
  }

  // What the exchange says

  /** What stands there, whatever anybody else hears. */
  private async really<T>(look: () => Promise<T>): Promise<T> {
    const up = this.isUp;
    this.isUp = true;
    try {
      return await look();
    } finally {
      this.isUp = up;
    }
  }
  private async places(): Promise<readonly string[]> {
    return (await this.w.venue.subAccounts(this.w.main)).value.map((one) => one.subAccount.toLowerCase());
  }
  private async moved(subAccount: string | null): Promise<Amount> {
    const moves = (await this.w.venue.ownMoves({ ...this.w.main, subAccount })).value;
    return moves.reduce((sum, one) => (one.direction === 'in' ? add(sum, one.amount) : sub(sum, one.amount)), ZERO);
  }
  private async equity(subAccount: string | null): Promise<Amount> {
    return (await this.w.venue.accountSummary({ ...this.w.main, subAccount })).value.equity;
  }
  /** What an account made since it was opened. */
  private async made(subAccount: string | null): Promise<Amount> {
    const [worth, given] = [await this.equity(subAccount), await this.moved(subAccount)];
    return sub(sub(worth, given), subAccount === null ? a('10000') : ZERO);
  }
  private async today(subAccount: string | null): Promise<Amount> {
    return sub(await this.made(subAccount), this.madeBefore.get(subAccount ?? '') ?? ZERO);
  }
  /** The day of one strategy: of its account, and on the day it began only what it made itself. */
  private async todayOf(run: MyRun | undefined, subAccount: string): Promise<Amount> {
    const midnight = Math.floor(this.w.now().getTime() / DAY) * DAY;
    if (!run?.began || run.began.at < midnight) return this.today(subAccount);
    return sub(await this.made(subAccount), run.began.made);
  }
  private get knowsDay(): boolean {
    return this.unsureDay !== Math.floor(this.w.now().getTime() / DAY) * DAY;
  }
  private async todayOfAll(): Promise<Amount> {
    let sum = await this.today(null);
    for (const one of await this.places()) sum = add(sum, await this.today(one));
    return sum;
  }

  // The person

  private get caller(): Caller {
    return this.callerOn(this.on);
  }
  private callerOn({ door, runs, signals, live }: SignalWorld['first']): Caller {
    const everything = new EverythingOff({ byItself: door.byItself, runs, others: [], still: [] });
    const service = new StrategyDoor({
      door,
      live: runs,
      runs: live,
      signals,
      everything,
      lab: null,
      follows: this.stands,
      builder: BUILDER,
      asset: 'USDC',
      now: this.w.now,
    });
    const forwardedPrincipal = { raw: 'TEST who asks', signature: 'TEST signed by the front door', region: 'DE' };
    const context = { principal: this.w.person, service: null, region: 'DE', requestId: 'r', forwardedPrincipal } as Context;
    return strategyRunsRouter(service).createCaller(context);
  }

  /** An answer, or the words of a refusal. Anything nobody made words for is wrong, unless a process died in just this step. */
  private async asks<T>(
    what: string,
    does: () => Promise<T>,
  ): Promise<{ readonly is: T } | { readonly no: string; readonly code: string }> {
    // Time never stands still between two presses.
    await this.pass(1);
    const { death } = this;
    try {
      const answer = await does();
      // A process that ended in the middle of it answers nobody.
      if (death?.isDead) throw new Error('TEST: the process ended before it answered');
      this.say(`${what}: ok`);
      return { is: answer };
    } catch (error) {
      const cause = error instanceof TRPCError ? error.cause : error;
      const code = cause instanceof LiveRunError ? cause.code : error instanceof TRPCError ? error.code : 'none';
      const words = error instanceof Error ? error.message : String(error);
      this.say(`${what}: ${words} (${code})`);
      if (error instanceof TRPCError && error.code === 'INTERNAL_SERVER_ERROR' && !this.hasDied && !words.includes('TEST'))
        this.must(false, `${what} broke: ${words}`);
      return { no: words, code };
    }
  }

  private seen(one: RunSeen) {
    const mine = this.runs.find((r) => r.asked.runId === one.runId);
    if (mine && !one.trades) mine.over ??= mine.opened;
  }
  private seenAll(now: Now, before: readonly MyRun[]) {
    if (now.isOff) for (const one of before) one.over ??= one.opened;
    this.count(now.isOff ? 'said off' : 'said not off');
  }

  private async startWhole(isCopy = this.r.is(0.4)) {
    await this.start(isCopy);
    const run = this.runs.at(-1)!;
    for (let signs = 5; signs > 0 && run.over === null && run.key === null; signs -= 1) await this.goOn(run, false);
  }
  private async start(isCopy = this.r.is(0.4)) {
    const { idea, copy } = isCopy ? { idea: null, copy: this.newCopy() } : { idea: this.newIdea(), copy: null };
    const asked = idea ?? copy!.asked;
    const run: MyRun = {
      asked,
      follows: copy?.follows ?? null,
      sign: null,
      key: null,
      over: null,
      opened: 0,
      began: null,
      closes: false,
      renewal: null,
    };
    this.runs.push(run);
    this.count(copy ? 'started to follow' : 'started');
    await this.goOn(run, false);
  }
  private newCopy(): { readonly asked: AskedCopy; readonly follows: Followed } {
    const followId = this.r.id();
    const shown = shownTerms({
      money: String(this.r.whole(1, 20) * 100),
      stop: this.r.one(['0.01', '0.03', '0.1'])!,
      mostLeverage: this.r.one(['2', '5'])!,
      mostPerMarket: this.r.one(['1', '2'])!,
      mostLoss: this.r.one(['0.05', '0.3', '0.5'])!,
    });
    const follows = { trader: madeUpTrader(followId), shown, told: [] };
    follows.trader.of(this.w.now);
    this.traders.set(followId, follows);
    const yes = { followId, verdict: shown.verdict, terms: shown.terms };
    // Some press before they were shown what it is about, or with a yes to something else.
    const says = this.r.one([
      yes,
      yes,
      yes,
      null,
      { ...yes, verdict: 'TEST another one' },
      { ...yes, terms: { ...yes.terms, stop: '0.2' } },
    ]);
    const asked = { runId: this.r.id(), owner: this.w.owner, name: 'TEST trader', source: 'trader' as const, followId, yes: says ?? null };
    return { asked, follows };
  }
  private newIdea(): AskedIdea {
    const [money, each] = [this.r.whole(1, 20) * 100, this.r.whole(1, 12) * 100];
    return {
      runId: this.r.id(),
      owner: this.w.owner,
      name: 'TEST trend',
      symbol: 'BTC-PERP',
      intervalMs: MINUTE,
      money: String(money),
      orderValue: String(each),
      stopPercent: this.r.one(['1', '3', '8'])!,
      source: 'alert',
      testId: null,
      limits: {
        maxOrder: '2500',
        maxOpen: '5000',
        maxLeverage: '10',
        dailyLoss: this.r.one(['15', '60', '200', '200'])!,
        totalLoss: this.r.one(['40', '200', '400', '400'])!,
        ordersPerMinute: 60,
        markets: ['BTC-PERP'],
      },
    };
  }
  private moneyOf({ asked, follows }: MyRun): string {
    return follows ? String(follows.shown.terms.money) : (asked as AskedIdea).money;
  }

  /** The next step of a start: what was asked for last is signed, or the start is asked for again. */
  private async goOn(run: MyRun, isTwice: boolean) {
    const { caller } = this;
    const { asked, sign } = run;
    const signed = sign && { actionKey: sign.actionKey, signature: await this.hand(sign) };
    const what = `${run.follows ? 'follow' : 'start'} ${short(asked.runId)} with $${this.moneyOf(run)}${sign ? `, signs ${sign.step}` : ''}${isTwice ? ', twice' : ''}`;
    const press = () => this.asks(what, () => caller.start({ ...asked, signed }));
    for (const answer of await Promise.all(isTwice ? [press(), press()] : [press()])) {
      if ('no' in answer) {
        if (answer.code === 'quant.run_not_signing') run.over ??= run.opened;
        continue;
      }
      run.sign = answer.is.sign;
      const { follow } = answer.is;
      if (run.follows && follow?.needsYes) {
        this.count('asked for a yes');
        this.must(answer.is.sign === null, `${short(asked.runId)} is to be signed before its person said yes to it`);
        run.asked = {
          ...(asked as AskedCopy),
          yes: { followId: follow.followId, verdict: follow.verdict, terms: follow.terms },
        };
      }
      if (answer.is.run) this.seen(answer.is.run);
      if (!answer.is.sign && answer.is.run?.state === 'running') await this.hasBegun(run, answer.is.run);
    }
  }
  private hand({ digest, typedData }: Sign) {
    return this.w.sign({ digest, typedData } as PreparedVenueAction);
  }

  private async hasBegun(run: MyRun, { account }: RunSeen) {
    if (run.key !== null) return;
    this.count(run.follows ? 'following' : 'running');
    if (run.follows) {
      const yes = (run.asked as AskedCopy).yes;
      this.must(
        yes?.verdict === run.follows.shown.verdict && yes.terms['stop'] === run.follows.shown.terms['stop'],
        `${short(run.asked.runId)} runs without a yes to it`,
      );
      run.key = 'none: it follows a trader';
    } else {
      const { key, sha256 } = newAlertKey();
      await this.w.first.store.setAlertKey({ userId: this.w.userId, runId: run.asked.runId }, sha256, this.w.now());
      run.key = key;
    }
    run.began = { made: await this.really(() => this.made(account)), at: this.w.now().getTime() };
    if (this.byHand.has(account) || this.isBusy) return;
    const stands = await this.really(() => this.equity(account));
    const money = this.moneyOf(run);
    this.must(compare(stands, a(money)) <= 0, `${short(run.asked.runId)} was given ${formatAmount(stands)} and its person said ${money}`);
    this.must(compare(add(stands, DUST), a(money)) >= 0, `${short(run.asked.runId)} trades with only ${formatAmount(stands)}`);
  }

  private async stop(run: MyRun, positions: 'close' | 'keep') {
    const { runId } = run.asked;
    const answer = await this.asks(`stop ${short(runId)}, ${positions}`, () => this.caller.stop({ runId, positions }));
    if ('no' in answer) return;
    if (positions === 'close') run.closes = true;
    this.seen(answer.is);
    this.must(answer.is.state === 'over', `${short(runId)} was stopped and is ${answer.is.state}`);
  }
  private async stopAll(positions: 'close' | 'keep') {
    const before = [...this.runs];
    const answer = await this.asks(`stop everything, ${positions}`, () => this.caller.stopEverything({ positions }));
    if ('no' in answer) return;
    const stored = new Set(answer.is.runs.map((one) => one.runId));
    this.seenAll(answer.is, before);
    // Whatever could not be read at that moment, an answer means that each of them is stopped.
    for (const one of this.isBusy ? [] : answer.is.runs)
      this.must(!one.trades || one.isOnItsWay, `everything was stopped, and ${short(one.runId)} still trades`);
    if (positions === 'close') for (const one of before) if (stored.has(one.asked.runId)) one.closes = true;
  }

  private async back(run: MyRun) {
    const { runId } = run.asked;
    const closes = this.r.is(0.5);
    const answer = await this.asks(`bring back ${short(runId)}${closes ? ' and close' : ''}`, () =>
      this.caller.bringBack({ runId, closes }),
    );
    if ('no' in answer) return;
    await this.heardOfHome(runId, answer.is);
    if (answer.is.sign && this.r.is(0.7)) await this.sendsHome({ runId, sign: answer.is.sign }, this.r.is(0.1));
  }
  private async sendsHome({ runId, sign }: Story['homes'][number], isTwice = false) {
    const signed = { actionKey: sign.actionKey, signature: await this.hand(sign) };
    const { caller } = this;
    const press = () =>
      this.asks(`bring back ${short(runId)}, signs ${sign.actionKey.slice(-6)}`, () => caller.bringBack({ runId, signed }));
    for (const answer of await Promise.all(isTwice ? [press(), press()] : [press()]))
      if (!('no' in answer)) await this.heardOfHome(runId, answer.is);
  }
  private async heardOfHome(runId: string, { amount, sign, closing }: Awaited<ReturnType<Caller['bringBack']>>) {
    if (sign) this.homes.push({ runId, sign });
    if (this.isBusy || closing) return;
    const account = (await this.w.first.live.find(this.w.userId, runId))!.subAccount;
    const stands = movable(await this.really(() => this.equity(account)));
    this.must(
      formatAmount(stands) === (amount ?? '0'),
      `${short(runId)}: ${amount ?? 'nothing'} is said to be there, and ${formatAmount(stands)} is`,
    );
    const comes = this.late.filter(({ prepared }) => this.mayArrive(prepared) && isMoveOf(prepared, account));
    this.must(
      comes.length === 0,
      `${short(runId)}: ${amount ?? 'nothing'} is said to be there while ${comes.map(({ prepared }) => keyOf(prepared)).join()} is on its way`,
    );
  }
  private mayArrive({ digest, expiresAtMs, signedExpiryMs }: PreparedVenueAction): boolean {
    return !this.done.has(digest) && this.w.now().getTime() < (signedExpiryMs ?? expiresAtMs ?? Infinity);
  }

  /** The trader does something, or nobody can see it for a while, or not for good. */
  private theyTrade(run: MyRun, { trader }: Followed) {
    const { r } = this;
    const of = `whom ${short(run.asked.runId)} follows`;
    const roll = r.whole(1, 100);
    if (roll <= 8) {
      trader.state.isSilent = !trader.state.isSilent;
      return this.say(`${of}: ${trader.state.isSilent ? 'nobody can see them' : 'they can be seen again'}`);
    }
    if (roll <= 14) {
      const old = trader.state.asOf ? null : new Date(this.w.now().getTime() - r.one([30, 70, 4 * 60])! * SECOND);
      trader.state.asOf = old;
      return this.say(`${of}: what is known ${old ? `is from ${old.toISOString()}` : 'is new again'}`);
    }
    if (roll <= 17) {
      trader.state.over = 'TEST: they took their money out.';
      return this.say(`${of}: it is over`);
    }
    // Mostly somebody who trades does it more than once.
    for (let trades = r.one([1, 1, 2, 3])!; trades > 0; trades -= 1) {
      const coin = r.one(COINS)!;
      const part = r.one([0, 0, 0.02, 0.2, 0.5, 0.9, 1.7, 4])! * (r.is(0.35) ? -1 : 1);
      const size = ((part * Number(this.moneyOf(run))) / this.marks.get(coin)!).toFixed(5);
      const lasts = r.one([2 * SECOND, MINUTE, MINUTE, 10 * MINUTE])!;
      const id = trader.holds(coin, Number(size) === 0 ? '0' : size, lasts);
      this.count('their trades');
      this.say(`${of}: trade ${id.split(':').at(-1)}, a copy holds ${size} ${coin}`);
    }
  }
  private async alert(run: MyRun) {
    if (run.key === null) return;
    if (run.follows) return this.theyTrade(run, run.follows);
    const want = this.r.one(['long', 'long', 'short', 'flat'] as const)!;
    const at = new Date(this.w.now().getTime() - this.r.whole(-3, 20) * SECOND).toISOString();
    const deps = { runs: this.on.live, store: this.on.store, now: this.w.now };
    const answer = await this.asks(`alert to ${short(run.asked.runId)}: ${want}`, () => takeAlert(deps, { key: run.key, want, at }));
    if (!('no' in answer)) this.say(`   it is answered ${answer.is.status}`);
  }

  private async trades() {
    await this.asks('they agree to our fee', () => this.w.agree());
    const side = this.r.one(['buy', 'sell'] as const)!;
    await this.asks(`by hand: ${side}`, () => this.w.press(this.w.byHand(side, this.r.one(['0.01', '0.03'])!), null, this.on));
  }
  private async movesByHand() {
    const subAccount = this.r.one(await this.places());
    if (!subAccount) return;
    const direction = this.r.one(['into_sub_account', 'out_of_sub_account'] as const)!;
    this.byHand.add(subAccount);
    const asset = subAccountTransferAssetOf({}, 'USDC');
    const intent = {
      kind: 'sub_account_transfer' as const,
      subAccount,
      direction,
      asset,
      amount: a(String(this.r.whole(1, 200))),
      moveKey: `own:move:${this.r.id()}`,
    };
    await this.asks(`by hand: ${direction} ${subAccount.slice(0, 6)}`, () => this.w.press(intent, null, this.on));
  }

  /** They let it go on: first they are asked for a signature, and then they give it. */
  private async renews(run: MyRun, isTwice = false) {
    const { runId } = run.asked;
    const { caller } = this;
    for (let signs = 0; signs < 2; signs += 1) {
      const { renewal: sign } = run;
      const signed = sign && { actionKey: sign.actionKey, signature: await this.hand(sign) };
      const press = () =>
        this.asks(`renew ${short(runId)}${sign ? `, signs ${sign.actionKey.slice(-2)}` : ''}`, () => caller.renew({ runId, signed }));
      for (const answer of await Promise.all(isTwice ? [press(), press()] : [press()])) {
        // What wasn't taken can't be signed again, so they ask for a new one.
        run.renewal = 'no' in answer ? (answer.code === 'quant.live_request_invalid' ? null : run.renewal) : answer.is.sign;
        if (!('no' in answer) && sign && !answer.is.sign) this.count('renewed');
      }
      if (run.renewal === null) return;
    }
  }
  /** Months go by in one go, to the days before the first permissions end, or past that. */
  private async monthsPass() {
    this.months = Infinity;
    const trades = () => this.runs.filter((one) => one.key !== null && one.over === null);
    if (this.isFrozen) await this.freezes();
    const { trouble } = this;
    this.trouble = 0;
    if (trades().length === 0) await this.startWhole();
    if (this.r.is(0.6)) for (const one of trades()) await this.alert(one);
    await this.tick();
    this.trouble = trouble;
    const days = this.r.one([77, 85, 89, 90, 91])!;
    this.say(`${days} days go by`);
    this.count('months');
    await this.pass(days * DAY - this.r.whole(0, 30) * MINUTE);
    // The service was there all the time.
    await this.sql`UPDATE trade.quant_live_runs SET heartbeat_at = ${this.w.now()} WHERE user_id = ${this.w.userId} AND state = 'running'`;
    for (const one of trades())
      this.next.push(
        () => this.alert(one),
        () => this.renews(one, this.r.is(0.2)),
        () => this.alert(one),
        () => this.renews(one),
      );
  }

  /** At the exchange itself, or with another app of theirs. */
  private async takesPermissionAway() {
    const subAccount = this.r.one(await this.places());
    const [agent] = subAccount ? (await this.really(() => this.w.venue.agents({ ...this.w.main, subAccount }))).value : [];
    if (!subAccount || !agent) return;
    this.count('taken away');
    await this.asks(`by hand: the permission on ${subAccount.slice(0, 6)} is taken away`, () =>
      this.w.press({ kind: 'revoke_agent', agentAddress: agent.address }, subAccount, this.on),
    );
  }

  private async limits(run: MyRun) {
    const { asked } = run;
    const before = run.follows ? await this.limitsOf(asked.runId) : (asked as AskedIdea).limits;
    if (!before) return;
    const limits = { ...before, dailyLoss: this.r.one(['5', '50', '150'])!, totalLoss: this.r.one(['20', '300', '300'])! };
    await this.asks(`limits of ${short(asked.runId)}: ${limits.dailyLoss} a day`, () => this.caller.limits({ runId: asked.runId, limits }));
  }
  private async limitsOf(runId: string) {
    return (await this.w.first.store.limits({ userId: this.w.userId, runId }, this.w.now()))
      ? ((await this.callerOn(this.w.first).get({ runId })).limits ?? null)
      : null;
  }
  private async ownLimit() {
    const limit = this.r.one(['20', '100', '300'])!;
    this.say(`their own limit for the day: ${limit}`);
    await this.w.setPersonLimit(limit);
    this.limitNow = a(limit);
  }

  // The world

  private price() {
    const coin = this.r.one(['BTC', 'BTC', ...COINS] as const)!;
    const moved = this.marks.get(coin)! * (1 + (this.r.next() - 0.5) * this.r.one([0.01, 0.04, 0.12])!);
    const px = Math.max(PRICES[coin] / 3, Math.min(PRICES[coin] * 2, Math.round(moved)));
    this.marks.set(coin, px);
    this.say(`the price of ${coin} is ${px}`);
    this.w.price(px, coin);
  }

  /** The day turns at midnight, at the price of just that moment. */
  private async pass(ms: number) {
    const now = this.w.now().getTime();
    const midnight = Math.floor(now / DAY) * DAY + DAY;
    if (now + ms < midnight) return this.w.wait(ms);
    this.w.wait(midnight - now);
    this.unsureDay = this.isBusy ? midnight : null;
    this.madeBefore = new Map();
    for (const one of [null, ...(await this.really(() => this.places()))])
      this.madeBefore.set(one ?? '', await this.really(() => this.made(one)));
    const isLost = this.r.is(0.25);
    if (!isLost) this.midnights.set(midnight, new Map(this.marks));
    this.say(`midnight${isLost ? ', and nobody has its price' : ''}`);
    this.count('midnight');
    // A limit that was changed keeps its number the next day.
    if (now + ms > midnight) await this.pass(now + ms - midnight);
  }

  private async tick(times = 1) {
    for (let look = 0; look < times; look += 1) {
      for (const arrives of this.answersLate.splice(0)) arrives();
      await this.on.runs.tick();
    }
  }

  private async arrive(which?: PreparedVenueAction) {
    const at = which ? this.late.findIndex(({ prepared }) => prepared === which) : this.r.whole(0, Math.max(0, this.late.length - 1));
    const [one] = at < 0 ? [] : this.late.splice(at, 1);
    if (!one) return;
    this.say(`arrives late: ${keyOf(one.prepared)}`);
    await one.arrive();
  }

  private async freezes() {
    this.isFrozen = !this.isFrozen;
    this.froze = true;
    this.say(this.isFrozen ? 'the account is frozen' : 'the freeze is lifted');
    if (this.isFrozen) this.w.freeze.frozenUsers.add(this.w.userId);
    else this.w.freeze.frozenUsers.delete(this.w.userId);
    if (this.isFrozen && this.r.is(0.5)) await this.on.runs.applySelfFreeze(this.w.userId);
  }

  private async does(): Promise<void> {
    const { r } = this;
    if (this.next.length > 0 && r.is(0.6)) return this.next.shift()!();
    const run = r.one(this.runs);
    const roll = r.whole(1, 100);
    if (!run || (roll <= 9 && this.runs.length < 5)) return this.start();
    if (roll <= 26) {
      const next = r.one(this.runs.filter((one) => one.over === null && one.key === null)) ?? run;
      // Most people sign what they are asked for right away.
      for (let signs = r.one([1, 4, 4])!; signs > 0 && next.over === null && next.key === null; signs -= 1)
        await this.goOn(next, r.is(0.1));
      return;
    }
    if (roll <= 30) return this.stop(run, r.one(['close', 'keep'] as const)!);
    if (roll <= 32) return this.stopAll(r.one(['close', 'keep'] as const)!);
    // Mostly the money of one that is over, for there it comes home.
    const past = r.is(0.8) ? (r.one(this.runs.filter((one) => one.over !== null)) ?? run) : run;
    if (roll <= 38) return this.back(past);
    if (roll <= 44) {
      const home = r.one(this.homes);
      return home ? this.sendsHome(home, r.is(0.2)) : this.back(past);
    }
    if (roll <= 66) return this.alert(r.one(this.runs.filter((one) => one.key !== null && one.over === null)) ?? run);
    if (roll <= 72) return this.trades();
    if (roll <= 74) return r.is(0.25) ? this.takesPermissionAway() : this.movesByHand();
    if (roll <= 78) return this.price();
    if (roll <= 84) return this.pass(r.one([SECOND, 5 * SECOND, 25 * SECOND, 70 * SECOND, 6 * MINUTE, 6 * MINUTE, 3 * 60 * MINUTE])!);
    if (roll <= 87) return this.arrive();
    if (roll <= 89) return this.freezes();
    if (roll <= 91) return this.limits(run);
    if (roll <= 93) return this.ownLimit();
    if (roll <= 95) {
      const before = [...this.runs];
      const now = await this.asks('what trades now', () => this.caller.now({}));
      return 'no' in now || this.isBusy ? undefined : this.seenAll(now.is, before);
    }
    return this.tick();
  }

  private async step() {
    const { r } = this;
    this.froze = false;
    if ((this.months -= 1) <= 0) await this.monthsPass();
    this.isUp = r.is(0.85);
    this.isBusy = r.is(0.2);
    if (!this.isUp) this.say('   (some looks at the exchange go unanswered)');
    const dies = r.is(0.06);
    if (dies) {
      this.hasDied = true;
      this.say('   (the process dies somewhere in this)');
      this.death = new Death(r.whole(1, 12), r.one(['before', 'after'] as const)!);
      this.on = this.w.process({ death: this.death });
    }
    const together = this.isBusy ? r.whole(2, 3) : 1;
    if (this.isBusy) this.say('   (at the same moment)');
    await Promise.all(Array.from({ length: together }, () => this.does().catch((error: unknown) => this.broke(error))));
    // The traders and the market don't wait for what this person does.
    for (const run of this.runs) if (run.follows && run.key !== null && run.over === null && r.is(0.4)) this.theyTrade(run, run.follows);
    if (this.traders.size > 0 && r.is(0.2)) this.price();
    if (r.is(0.7)) await this.pass(r.whole(0, 4) * SECOND);
    if (r.is(0.7)) await this.tick().catch((error: unknown) => this.broke(error));
    if (dies || r.is(0.05)) {
      this.say('a new process');
      this.on = this.w.process();
      this.death = null;
      this.hasDied = false;
    }
    this.isUp = true;
    this.isBusy = false;
    await this.judge();
  }
  private broke(error: unknown) {
    const words = error instanceof Error ? error.message : String(error);
    if (!this.hasDied && !words.includes('TEST')) throw error;
    this.say(`   ${words}`);
  }

  // The judge

  private async judge() {
    const places = await this.places();
    await this.moneyIsWhole(places);
    const { runs } = await this.callerOn(this.w.first).list({});
    for (const one of runs) this.seen(one);
    for (const place of places)
      await this.saysWhatStands(
        place,
        runs.filter((one) => one.account === place),
      );
    expect(this.wrong).toEqual([]);
  }

  /** Every dollar is somewhere, and each move that somebody signed was made at most once, and no other. */
  private async moneyIsWhole(places: readonly string[]) {
    const { venue, main } = this.w;
    const sums = new Map<string, Amount>();
    let all = ZERO;
    for (const prepared of this.signed.values()) {
      const { intent, nonce } = prepared;
      if (intent.kind !== 'sub_account_transfer' || (await venue.transfer(main, nonce)).value === null) continue;
      const place = intent.subAccount.toLowerCase();
      const into = intent.direction === 'into_sub_account' ? intent.amount : sub(ZERO, intent.amount);
      sums.set(place, add(sums.get(place) ?? ZERO, into));
      all = add(all, into);
    }
    for (const place of places) {
      const moved = await this.moved(place);
      this.must(
        moved === (sums.get(place) ?? ZERO),
        `${place.slice(0, 6)} was given ${formatAmount(moved)}, signed was ${formatAmount(sums.get(place) ?? ZERO)}`,
      );
    }
    this.must(add(await this.moved(null), all) === ZERO, 'money left the main account that did not arrive');
  }

  private async saysWhatStands(place: string, said: readonly RunSeen[]) {
    const { positions, stops, equity } = await this.w.look(place);
    const all = (await this.w.venue.positions({ ...this.w.main, subAccount: place })).value.filter((one) => one.size > ZERO);
    const orders = (await this.w.venue.openOrders({ ...this.w.main, subAccount: place })).value;
    const holders = await this.holders(place);
    this.must(holders.length <= 1, `${holders.map(short).join(' and ')} have the same account`);
    const agents = (await this.w.venue.agents({ ...this.w.main, subAccount: place })).value;
    this.must(agents.length <= 1, `${place.slice(0, 6)} has ${agents.length} permissions at the exchange`);
    const isCopy = said.some(({ source }) => source === 'trader');
    if (!isCopy)
      for (const one of positions)
        this.must(
          stops.some((stop) => stop.side !== (one.side === 'long' ? 'buy' : 'sell') && stop.size === one.size),
          `${one.side} ${one.size} on ${place.slice(0, 6)} has no whole stop`,
        );
    // A copy adds to what it holds, and each part has its own stop. Together they close all of it.
    for (const { symbol, side, size } of isCopy ? all : []) {
      const closing = orders.filter((one) => one.symbol === symbol && one.trigger && one.side === (side === 'long' ? 'sell' : 'buy'));
      const closed = closing.reduce((sum, one) => add(sum, one.remaining), ZERO);
      this.must(
        compare(closed, size) >= 0,
        `${side} ${formatAmount(size)} ${symbol} on ${place.slice(0, 6)} has stops for ${formatAmount(closed)}`,
      );
    }
    if (said.length === 0) return;
    // An account can be named by two of its runs: the newest that began, and a newer one that never did. Both say the same.
    const listed = (those: readonly { readonly symbol: string; readonly side: string; readonly size: string }[]) =>
      JSON.stringify(those.map(({ symbol, side, size }) => `${symbol} ${side} ${size}`).toSorted());
    const stands = listed(all.map((one) => ({ ...one, size: formatAmount(one.size) })));
    const open = said.map((one) => listed(one.open ?? []));
    this.must(
      said.every((one) => one.open !== null) && open.every((one) => one === stands || one === '[]') && open.includes(stands),
      `${place.slice(0, 6)} holds ${stands}, and said is ${open.join()}`,
    );
    const worth = [...new Set(said.flatMap((one) => one.worth ?? []))];
    this.must(
      worth.length === 1 && worth[0] === formatAmount(equity),
      `${place.slice(0, 6)} is worth ${formatAmount(equity)}, and said is ${worth.join()}`,
    );
    for (const one of said) {
      const mine = this.runs.find(({ asked }) => asked.runId === one.runId);
      if (mine?.closes && one.state === 'over' && !one.isClosing && !one.isOnItsWay && !one.needsThem)
        this.must((one.open ?? []).length === 0, `${short(one.runId)} was to be closed, says that it is, and holds something`);
      if (!mine?.began) continue;
      if (one.made && one.open !== null && one.worth !== null) {
        const [total, today] = [sub(await this.made(place), mine.began.made), await this.todayOf(mine, place)];
        this.must(near(a(one.made.total), total), `${short(one.runId)} made ${formatAmount(total)}, and says ${one.made.total}`);
        if (!this.hasOldDay(one) && this.knowsDay)
          this.must(near(a(one.made.today), today), `${short(one.runId)} made ${formatAmount(today)} today, and says ${one.made.today}`);
      }
      const after = said.flatMap(({ runId }) =>
        this.runs.filter(({ asked, began }) => asked.runId === runId && began && began.at > mine.began!.at),
      );
      const next = after.toSorted((x, y) => x.began!.at - y.began!.at)[0];
      const inAll = sub(next?.began?.made ?? (await this.made(place)), mine.began.made);
      this.must(near(a(one.madeInAll ?? '0'), inAll), `${short(one.runId)} made ${formatAmount(inAll)} in all, and says ${one.madeInAll}`);
    }
  }
  private hasOldDay({ made }: RunSeen): boolean {
    return made !== null && made !== undefined && Date.parse(made.asOf) < Math.floor(this.w.now().getTime() / DAY) * DAY;
  }

  // The whole of it

  async go() {
    // Some stories go without a fault, or an ordinary one would be seen too rarely.
    const trouble = this.r.one([0, 0.1, 0.3, 0.5])!;
    this.say(`from ${this.w.now().toISOString()}, ${trouble * 100}% of what is sent goes wrong`);
    // In half of them a copy trades from the beginning: what can go wrong with it needs one that holds something.
    if (this.r.is(0.5)) await this.startWhole(true);
    for (let step = 0; step < STEPS; step += 1) {
      this.trouble = trouble;
      await this.step();
    }
    await this.ends();
  }

  /** Everything answers and the traders do nothing new: then a copy holds their part, or less of it with a reason that its person can read. */
  private async copiesHoldTheirPart() {
    for (const { follows } of this.runs) if (follows) Object.assign(follows.trader.state, { isSilent: false, asOf: null });
    // An order that nobody knows about can still arrive for some minutes, and until then nothing is said about it. Their newest trade may be copied
    // for ten minutes, and while the day can't be read a copy waits that long before it notes why not.
    for (const seconds of [180, 180, 180, 180, 3, 3, 3, 3, 3]) {
      await this.pass(seconds * SECOND);
      await this.tick();
    }
    const { runs } = await this.callerOn(this.w.first).list({});
    for (const one of runs) {
      const mine = this.runs.find(({ asked }) => asked.runId === one.runId);
      const says = mine?.follows?.told.at(-1);
      if (one.state !== 'running' || one.permission?.isOver || !says) continue;
      this.count('held to their part');
      this.must(says.over === null, `${short(one.runId)} still runs, and the trader is over`);
      const held = heldOf((await this.w.venue.positions({ ...this.w.main, subAccount: one.account })).value);
      const noted = JSON.stringify((await this.callerOn(this.w.first).result({ runId: one.runId })).copied ?? null);
      for (const coin of COINS) {
        const has = held.get(`${coin}-PERP`) ?? ZERO;
        const want = says.wants.find(({ symbol }) => symbol === coin);
        const should = want?.size ?? ZERO;
        const words = `${short(one.runId)} holds ${formatAmount(has)} ${coin}, their part is ${formatAmount(should)}`;
        if (has === should) continue;
        this.must(has === ZERO || isNegative(has) === isNegative(should), `${words}: the other way round`);
        this.must(noted.includes(`"${want?.id}"`), `${words}, and nobody says why`);
        // Too little to take off for the exchange is all that may stay above their part.
        const over = sub(sizeOf(has), sizeOf(should));
        if (compare(over, ZERO) > 0)
          this.must(compare(mul(over, a(String(this.marks.get(coin)!))), a('10')) < 0, `${words}: more than they have`);
      }
    }
    await this.judge();
  }

  /** Nobody can say any more what the traders do. A way out of theirs can be among it, so within minutes a copy that holds something closes and ends. */
  private async nobodySeesThem() {
    await this.startWhole(true);
    const last = this.runs.at(-1)!;
    const size = ((this.r.one([-0.4, 0.3, 0.8])! * Number(this.moneyOf(last))) / this.marks.get('ETH')!).toFixed(5);
    last.follows?.trader.holds('ETH', size);
    for (let look = 0; look < 2; look += 1) {
      await this.pass(3 * SECOND);
      await this.tick();
    }
    this.say('nobody can see the traders any more');
    for (const { follows } of this.runs) if (follows) follows.trader.state.isSilent = true;
    const holds = async () =>
      (await this.callerOn(this.w.first).list({})).runs.filter(
        (one) => one.source === 'trader' && one.state === 'running' && !one.permission?.isOver && one.open?.length !== 0,
      );
    const before = (await holds()).map((one) => one.runId);
    // It counts only while somebody looks, as often as the service does. Once in a while the exchange is away for one look, and the count goes on after it.
    for (let look = 0; look < 12; look += 1) {
      if (this.r.is(0.15)) {
        await this.pass(3 * SECOND);
        const away = vi.spyOn(this.w.venue, 'positions').mockRejectedValue(new Error('TEST: no answer'));
        await this.tick().finally(() => away.mockRestore());
        await this.pass(3 * SECOND);
        await this.tick();
      }
      await this.pass(27 * SECOND);
      await this.tick();
    }
    for (let look = 0; look < 3; look += 1) {
      await this.pass(3 * SECOND);
      await this.tick();
    }
    const after = await holds();
    this.must(after.length === 0, `${after.map((one) => short(one.runId)).join()} still holds what nobody can see the end of`);
    for (const one of (await this.callerOn(this.w.first).list({})).runs)
      if (before.includes(one.runId) && one.ended?.why === 'trader_unread') this.count('closed unseen');
    await this.judge();
  }

  /** What still trades goes on with a permission that the exchange knows, after one signature at most. */
  private async goesOn() {
    for (let look = 0; look < 3; look += 1) {
      await this.pass(3 * MINUTE);
      await this.tick();
    }
    for (const run of this.runs) {
      const said = await this.caller.get({ runId: run.asked.runId }).catch(() => null);
      if (said?.state !== 'running') continue;
      for (let tries = 0; tries < 4 && (await this.caller.get({ runId: said.runId })).permission?.mayRenew; tries += 1) {
        await this.renews(run);
        // One that never arrived can still come, until its signature runs out.
        if (tries > 0) await this.pass(DAY);
      }
      await this.tick();
      const { state, permission } = await this.caller.get({ runId: said.runId });
      if (state !== 'running') continue;
      this.must(permission?.isOver === false && !permission.mayRenew, `${short(said.runId)} can not go on`);
      const { agentAddress } = (await this.w.first.live.find(this.w.userId, said.runId))!;
      const agents = (await this.w.venue.agents({ ...this.w.main, subAccount: said.account })).value;
      this.must(
        agents.some((one) => one.address.toLowerCase() === agentAddress),
        `${short(said.runId)} is said to trade, and the exchange knows nothing of its permission`,
      );
    }
  }

  /** The exchange answers again. Everything can be turned off, closed and brought home, and nothing of it is left behind or comes twice. */
  private async ends() {
    const { r } = this;
    this.trouble = 0;
    this.say('from here on everything answers');
    if (this.isFrozen) await this.freezes();
    this.on = this.w.process();
    this.death = null;
    while (this.late.length > 0) {
      if (r.is(0.5)) await this.arrive();
      else this.say(`never arrives: ${keyOf(this.late.pop()!.prepared)}`);
    }
    await this.judge();
    if (r.is(0.5)) await this.goesOn();
    await this.judge();
    await this.copiesHoldTheirPart();
    if (r.is(0.5)) await this.nobodySeesThem();
    let isDone = false;
    for (let look = 0; look < 12 && !isDone; look += 1) {
      const { is } = (await this.asks('stop everything, close', () => this.caller.stopEverything({ positions: 'close' }))) as { is: Now };
      // What only its person can close is closed below, by their own hand. Until then nobody may say "off".
      const isTheirs = is.runs.some((one) => one.needsThem);
      this.must(!(isTheirs && is.isOff), 'it is said to be off, and something is left for its person to close');
      isDone = (is.isOff || (isTheirs && is.tradesNothing)) && is.runs.every((one) => !one.isClosing);
      await this.tick(2);
      await this.pass(look < 6 ? 15 * SECOND : 10 * MINUTE);
      await this.judge();
    }
    this.must(isDone, 'it can not be turned off');
    // A move that never arrived can still be under way until its signature runs out.
    for (const run of this.runs) {
      if (!(await this.w.first.store.terms({ userId: this.w.userId, runId: run.asked.runId }))) continue;
      for (let tries = 0; ; tries += 1) {
        const ask = { runId: run.asked.runId, closes: true };
        const answer = await this.asks(`bring back ${short(run.asked.runId)}`, () => this.caller.bringBack(ask));
        if (!('no' in answer) && answer.is.sign === null) break;
        if (tries === 6) {
          this.must(false, `the money of ${short(run.asked.runId)} does not come home`);
          break;
        }
        if ('no' in answer) {
          await this.pass(tries === 0 ? 2 * MINUTE : DAY);
          await this.tick(2);
        } else {
          await this.sendsHome({ runId: run.asked.runId, sign: answer.is.sign! });
          // A process that ended while it sent this keeps its place for a minute.
          if (this.log.at(-1)?.includes(NOT_YET)) await this.pass(2 * MINUTE);
        }
      }
    }
    await this.pass(2 * MINUTE);
    await this.tick(2);
    this.must((await this.callerOn(this.w.first).now({})).isOff, 'everything is closed and came home, and it is not said to be off');
    for (const one of (await this.callerOn(this.w.first).list({})).runs) {
      this.count(`over: ${one.ended?.why}`);
      for (const { outcome } of one.signals) {
        this.must(outcome !== null, `${short(one.runId)} is over and does not say what became of a signal`);
        this.count(`signal: ${outcome?.replace(/[0-9.]+/g, '#').slice(0, 80)}`);
      }
    }
    for (const place of await this.places()) {
      if (this.runs.length === 0) break;
      const { positions, equity } = await this.w.look(place);
      this.must(positions.length === 0, `something is still open on ${place.slice(0, 6)}`);
      const isTheirs = (await this.callerOn(this.w.first).list({})).runs.some((one) => one.account === place);
      if (isTheirs) this.must(compare(equity, DUST) < 0, `${formatAmount(equity)} is still on ${place.slice(0, 6)}`);
    }
    await this.judge();
  }
}

/** By market. Below zero: a short. */
const heldOf = (positions: readonly { readonly symbol: string; readonly side: 'long' | 'short'; readonly size: Amount }[]) =>
  new Map(positions.map(({ symbol, side, size }) => [symbol, side === 'long' ? size : sub(ZERO, size)]));
const near = (one: Amount, other: Amount): boolean =>
  compare(negative(sub(one, other)), a('0.01')) <= 0 && compare(negative(sub(other, one)), a('0.01')) <= 0;
const short = (runId: string): string => runId.slice(0, 4);
const keyOf = ({ intent }: PreparedVenueAction): string =>
  'moveKey' in intent
    ? intent.moveKey
    : 'actionKey' in intent
      ? intent.actionKey
      : 'clientOrderKey' in intent
        ? String(intent.clientOrderKey)
        : intent.kind;
const isMoveOf = ({ intent }: PreparedVenueAction, account: string): boolean =>
  intent.kind === 'sub_account_transfer' && intent.subAccount.toLowerCase() === account.toLowerCase();

let db: TestDatabase;
beforeAll(async () => {
  db = await createTradeDatabase();
}, 120_000);
afterAll(async () => db?.drop(), 30_000);

/** One story, and with its fault everything that led to it. */
async function tell(seed: number): Promise<ReadonlyMap<string, number>> {
  const story = new Story(db.sql, numbers(seed));
  try {
    await story.go();
    if (process.env.TELL_ALL) appendFileSync(process.env.TELL_ALL, `seed ${seed}\n${story.log.join('\n')}\n\n`);
    return story.did;
  } catch (error) {
    const why = story.wrong.length > 0 ? story.wrong.join('\n') : error instanceof Error ? (error.stack ?? error.message) : String(error);
    throw new Error(`seed ${seed}: ${why}\n\n${story.log.join('\n')}\n\n${await story.stored()}`, { cause: error });
  } finally {
    story.close();
  }
}

it(
  `${RUNS} random stories of strategies from seed ${SEED}`,
  async () => {
    const did = new Map<string, number>();
    const failed: string[] = [];
    const [from, most] = [Date.now(), Number(process.env.MOST_MS ?? Infinity)];
    let told = 0;
    // Stories in which nothing trades and no money moves prove nothing. A few stories can by chance hold too little of one thing: then more are told.
    const tooRare = () =>
      ['running', 'opened', 'sub_account_transfer', 'said off'].filter((what) => (did.get(what) ?? 0) <= Math.min(told, RUNS) / 5);
    const more = () => told < RUNS || (told >= 20 && told < RUNS * 3 && tooRare().length > 0);
    for (; more() && Date.now() - from < most; told += 1) {
      try {
        for (const [what, times] of await tell(SEED + told)) did.set(what, (did.get(what) ?? 0) + times);
      } catch (error) {
        if (!process.env.GO_ON || failed.length > 20) throw error;
        failed.push(error instanceof Error ? error.message : String(error));
      }
    }
    if (process.env.RUNS_LOG)
      appendFileSync(
        process.env.RUNS_LOG,
        `${JSON.stringify({ stories: told, seed: SEED, failed: failed.length, did: Object.fromEntries(did) })}\n${failed.join('\n\n')}`,
      );
    expect(failed).toEqual([]);
    if (told >= 20) expect(tooRare(), JSON.stringify(Object.fromEntries(did))).toEqual([]);
  },
  Math.min(RUNS, 100_000) * 60_000,
);
