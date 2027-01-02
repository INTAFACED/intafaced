import { appendFileSync } from 'node:fs';
import type { Sql } from 'postgres';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { TRPCError, type Context } from '@intafaced/contracts/trpc';
import { storySeeds } from '../../../../../tooling/vitest/seeds.mjs';
import type { TestDatabase } from '@intafaced/db';
import {
  add,
  compare,
  formatAmount,
  isNegative,
  mul,
  parseAmount as a,
  SCALE,
  sub,
  ZERO,
  type Amount,
} from '@intafaced/ledger-client/money';
import {
  subAccountTransferAssetOf,
  VenueRefusalError,
  type PreparedVenueAction,
  type UserVenueAgent,
  type VenueIntent,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { COPY_HAS_IT, IDEA_HAS_IT } from '../../venue/account-use.js';
import { newAlertKey, takeAlert } from './alerts.js';
import { EverythingOff } from './everything-off.js';
import type { TestStands } from './lab-tests.js';
import { LiveRunError } from './live-runs.js';
import type { LabQuestion } from './lab-wants.js';
import { DAY, dayOf, exchangeOf, keyOf, openingOf, riskOfOne, RunsJudge, short, sizeOf, type Exchange } from './runs-judge.testkit.js';
import {
  BUILDER,
  Death,
  madeUpTrader,
  Pause,
  shownTerms,
  traderOf,
  signalWorld,
  type MadeUpTrader,
  type SignalWorld,
} from './signal-runs.testkit.js';
import type { Target } from './signal-store.js';
import { Unreadable } from './whole-day.js';
import { StrategyDoor } from './strategy-door.js';
import { strategyRunsRouter } from './strategy-runs-router.js';
import type { TraderWants } from './trader-runs.js';
import { runOfTerms, type AskStands } from './trader-stands.js';

/**
 * Random stories of one person with a few ideas that trade by themselves and traders they follow, on a pretend exchange in memory. Everything they and
 * the world can do happens in a random order: a start with each of its signatures, stopping, bringing money back, alerts, what one of our strategies
 * wants, what a trader does and whether anybody can see it, trades and moves by hand, limits, a freeze, midnight with its price or without, a permission that runs out or is taken away and given again, a process that
 * dies, one that is held up at any step while other things happen, two tabs at once, and an exchange that is away. Any answer of the exchange can be
 * lost, late or a refusal. After every step `RunsJudge` says what really happened, and what the service says about it has to be just that.
 *
 * Catches: a trade after a stop, a word to hold nothing, a freeze, a limit that was reached or a permission that ran out; an order or money that goes
 * twice; "off" while something may still trade or is left open; a figure that isn't what they own; and a way out that is shut. And a copy that borrows, is
 * closed by force, sends two orders at once or one too late, stands beside another one of the same trader, or shares its account with somebody's hand.
 *
 * RUNS sets how many, SEED where to begin, and a story that fails says its own seed. With GO_ON it goes on after a fault, up to MOST_MS, and RUNS_LOG
 * gets what happened.
 */
const RUNS = Number(process.env.RUNS ?? 20);
/** New ones where the code that they are about changed, and the same as ever for everybody else. New ones for main itself come each night. */
const ABOUT = [
  'services/svc-trade/src/quant/live-run',
  'services/svc-trade/src/venue',
  'services/svc-trade/drizzle',
  'packages/venue-practice',
];
/**
 * Told each time. Two for each of: "off" while one trades, a strategy that was never asked, a day that is over and begins again, and a trade that is
 * closed by force before its stop. The last one waited for ever for a process that it held up itself.
 */
const FAILED = [45, 93, 142, 190, 455, 479, 80_160_008, 80_160_060, 70_960_219, 42_020_330_007];
/** Three times as many: a few stories can by chance hold too little of one thing. A number says what happens only until the stories change. */
const SEEDS = storySeeds({ count: 3 * RUNS, from: process.env.SEED, failed: FAILED, about: ABOUT });
const STEPS = Number(process.env.STEPS ?? 35);

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const LOST = { definite: false, reason: 'timeout' } as const;
const NOT_YET = 'the exchange hasn’t confirmed';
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
type Input = Parameters<Caller['start']>[0];
type AskedIdea = Exclude<Input, { source: 'trader' }>;
type AskedCopy = Extract<Input, { source: 'trader' }>;
type Started = Awaited<ReturnType<Caller['start']>>;
type Sign = Omit<NonNullable<Started['sign']>, 'step'>;
type RunSeen = NonNullable<Started['run']>;
type Now = Awaited<ReturnType<Caller['now']>>;

/** Who tells an idea what to hold: an alert from outside, one of our strategies, or a trader who is followed. */
type Source = Input['source'];
/** An idea as its person wants it. For a trader the money, the stop and the limits come from the terms, and `orderValue` is what the trader does. */
interface Asked extends Omit<AskedIdea, 'source'> {
  readonly source: Source;
  /** Whom it follows. */
  readonly followId?: string;
  /** The same trader as in this one, followed anew. */
  readonly sameAs?: string;
}

/** The markets, with the price each begins at. An idea trades the first one, and a trader that one, the second and one of the others. */
const PRICES = { BTC: 60_000, ETH: 3_000, SOL: 1_000, XRP: 2.1, kPEPE: 0.0039 } as const;
type Coin = keyof typeof PRICES;
/** The others: one like the first two, one that is only sold whole, and one that costs less than a cent and is only sold whole. */
const THIRD = ['SOL', 'XRP', 'kPEPE'] as const;
/** Whole ones only. */
const WHOLE: ReadonlySet<Coin> = new Set(['XRP', 'kPEPE']);
/** How much of the money may be in one market, and in all. A copy never borrows, so nobody can say more than all of it. */
const PER_MARKET = ['1', '1', '0.5'] as const;
const LEVERAGE = ['1', '1', '0.6'] as const;

/** Somebody who is followed, and on which terms. */
interface Followed {
  readonly trader: MadeUpTrader;
  readonly shown: ReturnType<typeof shownTerms>;
}
type Process = SignalWorld['first'];

interface MyRun {
  readonly asked: Asked;
  sign: NonNullable<Started['sign']> | null;
  /** For its alerts, once it trades. A strategy has one here too, and nothing takes it. */
  key: string | null;
  /** They were told that this start is over, or that it trades no more. How often it had opened something by then. */
  over: number | null;
  opened: number;
  /** What a strategy of ours says next, and once: then it wants to hold what is held. */
  wants: Target | null;
  /** What its account had made when it began, and when that was. All that was made there since is its own, until its account goes to a later one. */
  began: { readonly made: Amount; readonly at: number } | null;
  /** What stood on its account then. Null: something else went on in that moment. */
  stood: Amount | null;
  /** They stopped it, or everything, so that it closes. */
  closes: boolean;
  /** What they were asked to sign last so that it goes on after its permission ends. */
  renewal: Sign | null;
  readonly follows: Followed | null;
  /** What they said yes to when they began to follow. */
  yes: AskedCopy['yes'];
}

/** What was sent and has not arrived yet. */
interface Late {
  readonly prepared: PreparedVenueAction;
  readonly arrive: () => Promise<VenueSubmitOutcome>;
}

/** An idea that can lose little with each trade, so there is room for several. */
const ROOMY = {
  money: '1000',
  orderValue: '300',
  stopPercent: '1',
  limits: {
    maxOrder: '2500',
    maxOpen: '5000',
    maxLeverage: '10',
    dailyLoss: '200',
    totalLoss: '400',
    ordersPerMinute: 60,
    markets: ['BTC-PERP'],
  },
} satisfies Partial<Asked>;

/**
 * Where only its own money stands behind a trade, and not all that lies on the account: in a market that knows nothing else, with this leverage at most,
 * or in any market once its person set it so by hand.
 */
type Alone = 3 | 10 | 'by hand';
/** In every fourth story, by its number: what the others tell stays as it was. */
const aloneIn = (seed: number): Alone | null => (seed % 4 === 0 ? ([10, 3, 10, 'by hand'] as const)[(seed / 4) % 4]! : null);

/**
 * Markets that no copy trades, beside others that it does: only the money of a trade stands behind it there, or the exchange lends less than five times
 * that. Which of a copy's markets that is, and the leverage of the others.
 */
interface Beside {
  readonly apart: readonly ('second' | 'third')[];
  readonly rule: { readonly maxLeverage: number; readonly onlyIsolated?: boolean };
  readonly shared: number;
}
/** In every fourth story too, in others than those. */
const BESIDE: readonly Beside[] = [
  { apart: ['second', 'third'], rule: { maxLeverage: 10, onlyIsolated: true }, shared: 5 },
  { apart: ['third'], rule: { maxLeverage: 3 }, shared: 20 },
  { apart: ['second'], rule: { maxLeverage: 4 }, shared: 10 },
  { apart: ['second', 'third'], rule: { maxLeverage: 5, onlyIsolated: true }, shared: 40 },
];
const besideIn = (seed: number): Beside | null => (seed % 4 === 2 ? BESIDE[Math.floor(seed / 4) % 4]! : null);

const movable = (value: Amount): Amount => value - (value % DUST);

class Story {
  readonly log: string[] = [];
  readonly judge: RunsJudge;
  readonly did = new Map<string, number>();
  private readonly w: SignalWorld;
  private readonly runs: MyRun[] = [];
  private readonly homes: { readonly runId: string; readonly sign: Sign }[] = [];
  private readonly late: Late[] = [];
  /** Orders that had left already when a press on start was told that the run is over. */
  private readonly leftBefore = new Set<string>();
  private readonly deck: (() => Promise<void>)[] = [];
  /** What they do next while money is on its way: the moments in between are where things go wrong, and chance alone meets them too rarely. */
  private readonly next: (() => Promise<unknown>)[] = [];
  /** The exchange took or refused these, so the same bytes do nothing any more. */
  private readonly done = new Set<string>();
  private readonly signed = new Map<string, PreparedVenueAction>();
  private on: SignalWorld['first'];
  /** The money they moved by hand to or from an account of a strategy: from then on its amounts are their own. */
  private readonly byHand = new Set<string>();
  /** So many times its first price a coin costs at most. */
  private highest = 2;
  /** Account and market where they put an order of their own once no copy had it. What is open there is theirs too, and an order of theirs has no stop. */
  private readonly traded = new Set<string>();
  /** Account and market whose stop couldn't fill: the price jumped past the worst one that it takes. What is open there then has none. */
  private readonly jumped = new Set<string>();
  /** In some stories months go by, and the permissions of what trades run out. */
  private months: number;
  private readonly midnights = new Map<number, ReadonlyMap<string, number>>();
  private readonly exchange: Exchange;
  private trouble = 0;
  private isUp = true;
  /** Nothing at the exchange answers, and nothing gets there. */
  private isAway = false;
  /** What they laid with their own hand beside what trades by itself, until it is gone again. */
  private hands: { readonly place: string; readonly key: string }[] = [];
  /** Who had a permission before the last change, for an answer from a moment ago. */
  private readonly agentsBefore = new Map<string, { readonly value: readonly UserVenueAgent[]; readonly at: number }>();
  private isStale = false;
  /** The next opening, or the next move of money, leaves, and the exchange says nothing of it for a while. */
  private nextLate: 'opening' | 'move' | null = null;
  /** What our strategies said, on its way into the database. */
  private readonly words: { readonly of: Process; readonly is: Promise<unknown> }[] = [];
  /** A process that stands still in the middle of something: what it writes down is done only once it goes on. */
  private standsStill: Process | null = null;
  private isLabDown = false;
  /** Several things happen at the same moment, so an answer can be older than what stands now. */
  private isBusy = false;
  private hasDied = false;
  private death: Death | null = null;
  private isFrozen = false;
  private froze = false;
  /** The word of a freeze that isn't done yet is said again. */
  private isWordWaiting = false;
  private readonly third: Coin;
  private readonly coins: readonly Coin[];
  private readonly marks: Map<string, number>;
  private readonly traders = new Map<string, Followed>();
  /** By trade of theirs and market: the most a copy may go on holding, since its money no longer carried all of it. */
  private readonly carries = new Map<string, Amount>();
  /** Answers about a trader that arrive with the next look. */
  private readonly answersLate: (() => void)[] = [];
  /** The price of the next midnight. Null: it is lost as often as chance has it. */
  private isPriceLost: boolean | null = null;

  /** `first`: the number of the scene it begins with. */
  constructor(
    private readonly sql: Sql,
    private readonly r: Numbers,
    private first: number | null,
    private readonly alone: Alone | null,
    private readonly beside: Beside | null = null,
  ) {
    this.third = r.one(THIRD)!;
    this.coins = ['BTC', 'ETH', this.third];
    const apart = (beside?.apart ?? []).map((one) => (one === 'second' ? 'ETH' : this.third));
    this.marks = new Map(this.coins.map((coin) => [coin, PRICES[coin]]));
    this.w = signalWorld(sql, {
      market: typeof alone === 'number' ? { maxLeverage: alone, onlyIsolated: true } : beside ? { maxLeverage: beside.shared } : {},
      markets: Object.fromEntries(apart.map((coin) => [coin, beside!.rule])),
      at: r.is(0.5) ? '2026-12-30T23:40:00.000Z' : '2026-12-30T12:00:00.000Z',
      asks: async (question) => this.strategySays(question),
      coins: this.coins,
      whole: WHOLE,
      asksTrader: (question) => this.asksAbout(question),
    });
    for (const [coin, price] of this.marks) this.w.price(price, coin);
    this.exchange = exchangeOf(this.w);
    this.judge = new RunsJudge({ world: this.w, exchange: this.exchange, sql, mayArrive: (one) => this.mayArrive(one) });
    this.judge.notCopied = new Set([...apart, ...(typeof alone === 'number' ? ['BTC'] : [])].map((coin) => `${coin}-PERP`));
    this.on = this.heard(this.w.first);
    this.months = r.is(0.35) ? r.whole(12, STEPS - 8) : Infinity;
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
    this.judge.must(holds, what);
  }
  /** One more process of the service. */
  private process(over: Parameters<SignalWorld['process']>[0] = {}): Process {
    this.judge.begins();
    return this.heard(this.w.process(over));
  }
  /** What our strategies say is taken in while nobody waits for it. A story has to know when that is done. */
  private heard(on: Process): Process {
    const put = on.store.putSignal.bind(on.store);
    on.store.putSignal = async (...word) => {
      const taken = put(...word);
      this.words.push({ of: on, is: taken.catch(() => undefined) });
      const is = await taken;
      const [{ runId }, { candle, target }] = word;
      if (is === 'new' && target === 'flat') await this.judge.wentFlat(runId, candle.getTime());
      return is;
    };
    return on;
  }

  // The exchange, and the way to it

  /** Any look at the exchange can go unanswered for a while. The price of midnight is there unless it was lost for good. */
  private unreliable() {
    const { venue } = this.w;
    const fails = () => {
      if (this.isAway || (!this.isUp && this.r.is(0.25)))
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
    venue.ownMoves = unsure(venue.ownMoves.bind(venue));
    venue.book = unsure(venue.book.bind(venue));
    const agents = venue.agents.bind(venue);
    venue.agents = async (account) => {
      fails();
      const now = await agents(account);
      const before = this.agentsBefore.get(account.subAccount ?? '');
      // One of its machines can lag behind the others for a moment.
      const isOld = before && this.w.now().getTime() - before.at < 10 * SECOND && (this.isStale || (!this.isUp && this.r.is(0.25)));
      if (!isOld) return now;
      this.isStale = false;
      this.say('   (an answer from a moment ago)');
      return { ...now, value: before.value };
    };
    venue.orderByClientId = unsure(venue.orderByClientId.bind(venue));
    const hour = 60 * MINUTE;
    venue.candles = async (symbol, _step, ask) => {
      fails();
      const openBefore = typeof ask === 'object' ? ask.openBefore : undefined;
      const mark = openBefore && this.midnights.get(openBefore.getTime())?.get(symbol.replace('-PERP', ''));
      if (!openBefore || mark === undefined) return { venueId: 'practice', asOf: this.w.now(), value: [] };
      const price = a(String(mark));
      const last = { openPrice: price, highPrice: price, lowPrice: price, closePrice: price, baseVolume: a('1') };
      return { venueId: 'practice', asOf: this.w.now(), value: [{ openAt: new Date(openBefore.getTime() - hour), ...last }] };
    };
  }

  private async sends(prepared: PreparedVenueAction, forward: () => Promise<VenueSubmitOutcome>): Promise<VenueSubmitOutcome> {
    if (!this.signed.has(prepared.digest)) await this.mayBeSent(prepared);
    this.signed.set(prepared.digest, prepared);
    if (this.isAway) throw new VenueRefusalError({ venueId: 'practice', code: 'venue_down', detail: 'TEST: nobody is there' });
    const arrive = () => this.arrives(prepared, forward);
    // Moves of money are few, and what can go wrong with them matters most.
    const trouble = prepared.intent.kind === 'sub_account_transfer' ? Math.min(1.6 * this.trouble, 0.6) : this.trouble;
    const is = openingOf(prepared) ? 'opening' : prepared.intent.kind === 'sub_account_transfer' ? 'move' : null;
    const isLate = is !== null && this.nextLate === is;
    if (isLate) this.nextLate = null;
    const fate = isLate
      ? 'late'
      : this.r.is(trouble)
        ? this.r.one(['lost', 'late', 'never', 'down', 'down after', 'refused'] as const)
        : 'taken';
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
    // One that is given more than lies on an account may take that one over.
    this.next.push(
      () => this.startWhole(this.r.is(0.6) ? { money: '2000' } : {}),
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
    const holders = intent.kind === 'sub_account_transfer' ? await this.judge.holders(intent.subAccount) : [];
    const arrived = await this.judge.arrives(prepared);
    const agents = intent.kind === 'approve_agent' || intent.kind === 'revoke_agent' ? (await this.exchange.agents(account)).value : null;
    const outcome = await forward();
    if (outcome.definite) this.done.add(prepared.digest);
    if (!outcome.definite || !outcome.accepted) return outcome;
    if (agents) this.agentsBefore.set(account.subAccount ?? '', { value: agents, at: this.w.now().getTime() });
    await arrived();
    this.count(intent.kind);
    if (intent.kind === 'sub_account_transfer') {
      const place = intent.subAccount.toLowerCase();
      const forRun = key.startsWith('algo:fund:') ? key.split(':').at(-2) : null;
      const asked = this.runs.find((one) => one.asked.runId === forRun)?.asked;
      if (forRun && asked) this.judge.funded(forRun, intent.amount, a(asked.money));
      if (forRun)
        this.must(
          holders.every((one) => one === forRun),
          `money for ${short(forRun)} arrived on an account that ${holders.map(short).join()} has`,
        );
      else if (key.startsWith('own:move:back:')) {
        // One that is stopped, or stopped once more, in this moment has nothing to close, as long as nothing is open there.
        const isIdle = await Promise.all(holders.map((one) => this.judge.hasNothingToDo(one, place)));
        const others = holders.filter((_, nth) => !isIdle[nth]);
        this.must(others.length === 0, `money left an account that ${others.map(short).join()} has`);
      } else this.byHand.add(place);
    }
    const run = openingOf(prepared)?.run;
    if (run && (await this.judge.open(account.subAccount)).length > 0) {
      this.count('opened');
      const mine = this.runs.find((one) => one.asked.runId === run);
      if (mine) mine.opened += 1;
      if (mine?.follows) this.count('copied');
      const mayOpen = !mine || mine.over === null || this.leftBefore.has(prepared.digest);
      this.must(mayOpen, `${short(run)} opened something after it was said to be over`);
    }
    return outcome;
  }

  /** What leaves for the exchange by itself has to be allowed at this moment. */
  private async mayBeSent(prepared: PreparedVenueAction) {
    const opening = openingOf(prepared);
    if (opening) this.must(!(this.isFrozen && !this.froze), `${short(opening.run)} opens while the account is frozen`);
    await this.judge.leaves(prepared);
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

  // The person

  private get caller(): Caller {
    return this.callerOn(this.on);
  }
  private callerOn({ door, runs, signals, live }: Process): Caller {
    const everything = new EverythingOff({ paired: async () => [], byItself: door.byItself, runs, others: [], still: [] });
    const service = new StrategyDoor({
      door,
      live: runs,
      runs: live,
      signals,
      everything,
      lab: async (testId) => this.wasTested(testId),
      follows: this.stands,
      builder: BUILDER,
      asset: 'USDC',
      now: this.w.now,
    });
    const forwardedPrincipal = { raw: 'TEST who asks', signature: 'TEST signed by the front door', region: 'DE' };
    const context = { principal: this.w.person, service: null, region: 'DE', requestId: 'r', forwardedPrincipal } as Context;
    return strategyRunsRouter(service).createCaller(context);
  }

  // The lab

  /** Every idea of our own was tested just as it is started. */
  private wasTested(testId: string): TestStands {
    const asked = this.runs.find((one) => one.asked.testId === testId)?.asked;
    if (!asked) return { is: 'not_theirs' };
    const { stopPercent, intervalMs } = asked;
    const amounts = { money: a(asked.money), orderValue: a(asked.orderValue) };
    const says = { verdict: 'nothing_against_it', says: '', notNamed: [], takeProfitPercent: null };
    return { is: 'may_run', tested: { coin: 'BTC', intervalMs, stopPercent, ...amounts, ...says, strategy: { idea: asked.runId } } };
  }
  /** What a strategy wants after a candle. Once it said something new it wants that until it says something else. */
  private strategySays({ strategy, held }: LabQuestion): Target {
    const run = this.runs.find((one) => JSON.stringify(strategy).includes(one.asked.runId));
    if (!run) throw new Error('TEST: the lab was asked about an idea that nobody has');
    this.judge.asked(run.asked.runId, !this.isLabDown);
    if (this.isLabDown) throw new Unreadable('TEST: the lab is away');
    const want = run.wants ?? held?.side ?? 'flat';
    run.wants = null;
    this.say(`   the strategy of ${short(run.asked.runId)} wants ${want}`);
    this.count(`strategy: ${want}`);
    return want;
  }

  // The trader

  /** What is known about a trader, as a run asks for it. An answer can fail, or arrive so late that nobody waits for it. */
  private async asksAbout(question: Parameters<MadeUpTrader['asks']>[0]): Promise<TraderWants> {
    const { followId } = question;
    if (this.r.is(this.trouble / 4)) throw new Unreadable('TEST: no answer about the trader');
    const says = this.carried(await this.traders.get(followId)!.trader.asks(question), question);
    if (this.r.is(this.trouble / 10)) await new Promise<void>((arrives) => this.answersLate.push(arrives));
    this.judge.hears(followId, says);
    return says;
  }
  /** As svc-follow does it: where the copy's money no longer carries all that is open, it holds less, until the next trade of theirs. */
  private carried(says: TraderWants, { held, stays }: Parameters<MadeUpTrader['asks']>[0]): TraderWants {
    const wants = says.wants.map((one) => {
      const [id, has] = [`${one.id} ${one.symbol}`, held.get(one.symbol)?.size ?? ZERO];
      if (stays < SCALE && has !== ZERO && isNegative(has) === isNegative(one.size)) {
        const part = mul(sizeOf(has), stays, 'floor');
        const most = part - (part % a(WHOLE.has(one.symbol as Coin) ? '1' : '0.00001'));
        const before = this.carries.get(id);
        if (before === undefined || compare(most, before) < 0) this.carries.set(id, most);
        this.count('holds less');
      }
      const most = this.carries.get(id);
      if (most === undefined || compare(sizeOf(one.size), most) <= 0) return one;
      return { ...one, size: isNegative(one.size) ? sub(ZERO, most) : most };
    });
    return { ...says, wants };
  }
  private readonly stands: AskStands = async ({ followId, userId }) => {
    const followed = this.traders.get(followId);
    if (!followed || userId !== this.w.userId) return { is: 'not_theirs' };
    return this.r.is(this.trouble / 4) ? { is: 'unread' } : { is: 'may_run', shown: followed.shown };
  };
  /** A trader on terms that say what this idea says. */
  private followed({ money, stopPercent, limits, followId, sameAs }: Asked): Followed & { readonly followId: string } {
    const id = followId ?? this.r.id();
    const known = this.traders.get(id);
    if (known) return { ...known, followId: id };
    const least = Math.min(Number(limits.dailyLoss), Number(limits.totalLoss));
    const shown = shownTerms(
      {
        money,
        stop: String(Number(stopPercent) / 100),
        mostLeverage: this.r.one(LEVERAGE)!,
        mostPerMarket: this.r.one(PER_MARKET)!,
        mostLoss: String(Math.min(0.5, least / Number(money))),
      },
      (sameAs && this.traders.get(sameAs)?.shown.trader) ?? traderOf(id),
    );
    const trader = madeUpTrader(id);
    trader.of(this.w.now);
    this.traders.set(id, { trader, shown });
    return { trader, shown, followId: id };
  }
  private theyHold(run: MyRun, coin: Coin, { dollars, lasts = MINUTE }: { readonly dollars: number; readonly lasts?: number }) {
    const size = (dollars / this.marks.get(coin)!).toFixed(WHOLE.has(coin) ? 0 : 5);
    const id = run.follows!.trader.holds(coin, Number(size) === 0 ? '0' : size, lasts);
    this.count('their trades');
    this.say(`   whom ${short(run.asked.runId)} follows: trade ${id.split(':').at(-1)}, a copy holds ${size} ${coin}`);
  }
  /** The trader does something, or nobody can see it for a while, or not for good. */
  private theyTrade(run: MyRun, { state }: MadeUpTrader) {
    const { r } = this;
    const say = (what: string) => this.say(`   whom ${short(run.asked.runId)} follows: ${what}`);
    const roll = r.whole(1, 100);
    if (roll <= 6) {
      state.isSilent = !state.isSilent;
      return say(state.isSilent ? 'nobody can see them' : 'they can be seen again');
    }
    if (roll <= 11) {
      // Nothing newer comes from now on. What was known once is never known less well later.
      state.asOf = state.asOf ? null : this.w.now();
      return say(`what is known ${state.asOf ? `stays as of ${state.asOf.toISOString()}` : 'is new again'}`);
    }
    if (roll <= 13) {
      state.over = 'TEST: they took their money out.';
      return say('it is over');
    }
    // Mostly somebody who trades does it more than once.
    for (let trades = r.one([1, 1, 2, 3])!; trades > 0; trades -= 1) {
      const part = r.one([0, 0, 0.005, 0.02, 0.2, 0.5, 0.9, 1.7, 4])! * (r.is(0.35) ? -1 : 1);
      const lasts = r.one([2 * SECOND, MINUTE, MINUTE, 10 * MINUTE])!;
      this.theyHold(run, r.one(this.coins)!, { dollars: part * Number(run.asked.money), lasts });
    }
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
  private async seenAll(now: Now, before: readonly MyRun[]) {
    if (now.isOff) for (const one of before) one.over ??= one.opened;
    const unread = now.runs.filter(({ open }) => open === null).map((one) => one.runId);
    if (now.isOff && !this.isBusy) await this.judge.off({ late: this.late.map(({ prepared }) => prepared), unread });
    this.count(now.isOff ? 'said off' : 'said not off');
  }

  /** `until`: the step they are asked to sign next, and stop at. */
  private async startWhole(
    over: Partial<Asked> = {},
    until?: NonNullable<Started['sign']>['step'],
    saw: readonly string[] = [],
  ): Promise<MyRun> {
    const run = await this.start(over, saw);
    for (let signs = 5; signs > 0 && run.over === null && run.key === null && (!until || run.sign?.step !== until); signs -= 1)
      await this.goOn(run, false);
    return run;
  }
  /** `saw`: the ones of the same test that they were shown, when they said that they want one more. */
  private async start(over: Partial<Asked> = {}, saw: readonly string[] = []): Promise<MyRun> {
    const [money, each] = [this.r.whole(1, 20) * 100, this.r.whole(1, 12) * 100];
    const source: Source = this.r.one(['strategy', 'trader', 'alert', 'alert', 'trader', 'alert'] as const)!;
    const asked: Asked = {
      runId: this.r.id(),
      owner: this.w.owner,
      name: 'TEST trend',
      symbol: 'BTC-PERP',
      intervalMs: MINUTE,
      money: String(money),
      orderValue: String(each),
      // A copy's stop may be half of the price away, and an idea of theirs keeps to what it was tested with.
      stopPercent: this.r.one(source === 'trader' ? ['1', '3', '8', '25', '50'] : ['1', '3', '8'])!,
      source,
      testId: null,
      limits: {
        maxOrder: '2500',
        maxOpen: '5000',
        maxLeverage: '10',
        dailyLoss: this.r.one(['15', '60', '200', '200'])!,
        totalLoss: this.r.one(['40', '200', '400', '400'])!,
        ordersPerMinute: this.r.one([1, 2, 60, 60, 60])!,
        markets: ['BTC-PERP'],
      },
      beside: [...saw],
      ...over,
    };
    const follows = asked.source === 'trader' ? this.followed(asked) : null;
    const terms = follows && runOfTerms(follows.shown, { maxOrder: a('5000') });
    const says = follows && { followId: follows.followId, verdict: follows.shown.verdict, terms: follows.shown.terms };
    const run: MyRun = {
      asked: {
        ...asked,
        ...(follows && { followId: follows.followId }),
        // Whoever follows them once more on the same terms has the money of those.
        ...(terms && { money: terms.money, stopPercent: terms.stopPercent, limits: terms.limits }),
        testId: asked.source === 'strategy' ? (asked.testId ?? `test-${asked.runId}`) : null,
      },
      follows,
      // Some press before they were shown what it is about, or with a yes to something else.
      yes:
        says &&
        this.r.one([says, says, says, null, { ...says, verdict: 'TEST another one' }, { ...says, terms: { ...says.terms, stop: '0.2' } }])!,
      sign: null,
      key: null,
      over: null,
      opened: 0,
      began: null,
      stood: null,
      closes: false,
      renewal: null,
      wants: null,
    };
    this.runs.push(run);
    this.judge.chosen.set(asked.runId, terms ? { ...terms, leverage: terms.limits.maxLeverage } : asked);
    this.judge.saw.set(asked.runId, new Set(saw));
    if (follows) this.judge.trader.set(asked.runId, follows.shown.trader);
    this.count(`started: ${run.asked.source}`);
    await this.goOn(run, false);
    return run;
  }

  /** The next step of a start: what was asked for last is signed, or the start is asked for again. */
  private async goOn(run: MyRun, isTwice: boolean) {
    const { caller } = this;
    const { asked, sign } = run;
    const signed = sign && { actionKey: sign.actionKey, signature: await this.hand(sign) };
    const what = `start ${short(asked.runId)} with $${asked.money}${sign ? `, signs ${sign.step}` : ''}${isTwice ? ', twice' : ''}`;
    const press = () => this.asks(what, () => caller.start({ ...inputOf(run), signed }));
    for (const answer of await Promise.all(isTwice ? [press(), press()] : [press()])) {
      if ('no' in answer) {
        if (answer.code === 'quant.run_not_signing') {
          // It says that this press started nothing. Nobody can call back what left before it.
          for (const { prepared } of this.late) if (openingOf(prepared)?.run === asked.runId) this.leftBefore.add(prepared.digest);
          run.over ??= run.opened;
        }
        if (answer.code === 'quant.stop_too_wide') {
          run.over ??= run.opened;
          this.count('stop too wide');
          this.must(
            typeof this.alone === 'number' && sign === null,
            `${short(asked.runId)} is told that its stop is too wide: ${answer.no}`,
          );
        }
        if (answer.code === 'quant.copy_still_closing') {
          this.count('the last copy still closes');
          const { runId } = asked;
          this.must(!(await this.judge.stored()).some((one) => one.run_id === runId), `${short(runId)} is refused, and it stands`);
          this.must(
            this.isBusy || (await this.judge.isStillThere(run.follows?.shown.trader ?? '')),
            `${short(runId)} has to wait for another copy of the same trader, and none of them has anything left to send or to close`,
          );
        }
        continue;
      }
      if (answer.is.run && answer.is.run.runId !== asked.runId) {
        // They are shown the one of this test that stands already, and this one never was.
        this.count('stands already');
        this.must(
          this.judge.trader.get(answer.is.run.runId) === (run.follows?.shown.trader ?? '') ||
            (await this.judge.isSame(answer.is.run.runId, asked.followId ?? asked.testId ?? null)),
          `${short(asked.runId)} is answered with another test, or another trader`,
        );
        run.over ??= 0;
        continue;
      }
      run.sign = answer.is.sign;
      const { follow } = answer.is;
      if (run.follows && follow?.needsYes) {
        this.count('asked for a yes');
        this.must(answer.is.sign === null, `${short(asked.runId)} is to be signed before its person said yes to it`);
        run.yes = { followId: follow.followId, verdict: follow.verdict, terms: follow.terms };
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
    this.count('running');
    const shown = run.follows?.shown;
    this.must(
      !shown || (run.yes?.verdict === shown.verdict && run.yes.terms['stop'] === shown.terms['stop']),
      `${short(run.asked.runId)} follows somebody, and its person never said yes to just that`,
    );
    const { key, sha256 } = newAlertKey();
    if (run.asked.source === 'alert')
      await this.w.first.store.setAlertKey({ userId: this.w.userId, runId: run.asked.runId }, sha256, this.w.now());
    run.key = key;
    run.began = { made: await this.judge.made(account), at: this.w.now().getTime() };
    this.judge.began.set(run.asked.runId, run.began);
    if (this.byHand.has(account) || this.isBusy) return;
    const stands = await this.judge.equity(account);
    run.stood = stands;
    this.must(
      compare(stands, a(run.asked.money)) <= 0,
      `${short(run.asked.runId)} was given ${formatAmount(stands)} and its person said ${run.asked.money}`,
    );
    this.must(compare(add(stands, DUST), a(run.asked.money)) >= 0, `${short(run.asked.runId)} trades with only ${formatAmount(stands)}`);
  }

  private async stop(run: MyRun, positions: 'close' | 'keep') {
    const { runId } = run.asked;
    const { caller } = this;
    const answer = await this.asks(`stop ${short(runId)}, ${positions}`, () => caller.stop({ runId, positions }));
    if ('no' in answer) return this.isLetOut(answer, `stop ${short(runId)}`);
    await this.judge.stopped([runId], 'they had stopped it');
    if (positions === 'close') await this.saysClose([run]);
    this.seen(answer.is);
    this.must(answer.is.state === 'over', `${short(runId)} was stopped and is ${answer.is.state}`);
  }
  /** Whether it was said to be off. */
  private async stopAll(positions: 'close' | 'keep'): Promise<boolean> {
    const before = [...this.runs];
    const traded = new Set(before.filter(({ key }) => key !== null).map(({ asked }) => asked.runId));
    const { caller } = this;
    // It says so to each of them, also where the answer never comes.
    if (positions === 'close') for (const { asked } of before) this.judge.saidClose.set(asked.runId, this.w.now().getTime() + 1);
    const answer = await this.asks(`stop everything, ${positions}`, () => caller.stopEverything({ positions }));
    if ('no' in answer) {
      this.isLetOut(answer, 'stop everything');
      return false;
    }
    // One that began only after the press can be named as still on. Then nobody was told that it is stopped.
    const certain = answer.is.runs.filter((one) => one.isCertain && (traded.has(one.runId) || !one.trades)).map((one) => one.runId);
    await this.judge.stopped(certain, 'they had stopped everything');
    await this.seenAll(answer.is, before);
    // Whatever could not be read at that moment, an answer means that each of them is stopped.
    for (const one of this.isBusy ? [] : answer.is.runs)
      this.must(!one.trades || one.isOnItsWay, `everything was stopped, and ${short(one.runId)} still trades`);
    // One that was only being set up has nothing to close. Its person can still sign it afterwards, and then their next word counts.
    const over = new Set((await this.judge.stored()).filter((one) => one.state === 'stopped').map((one) => one.run_id));
    if (positions === 'close') await this.saysClose(before.filter((one) => over.has(one.asked.runId)));
    return answer.is.isOff;
  }
  private async saysClose(which: readonly MyRun[]) {
    const began = new Set((await this.judge.stored()).map((one) => one.run_id));
    for (const one of which) {
      one.closes = true;
      this.judge.saidClose.set(one.asked.runId, this.w.now().getTime());
      this.judge.beganByThen.set(one.asked.runId, began);
    }
  }

  /** Stopping never has to wait for anything. Only what never stood can't be stopped. */
  private isLetOut({ code, no }: { readonly code: string; readonly no: string }, what: string) {
    if (!this.hasDied) this.must(code === 'quant.run_not_found', `they can't ${what}: ${no}`);
  }

  private async back(run: MyRun) {
    const { runId } = run.asked;
    const closes = this.r.is(0.5);
    const { caller } = this;
    const answer = await this.asks(`bring back ${short(runId)}${closes ? ' and close' : ''}`, () => caller.bringBack({ runId, closes }));
    if ('no' in answer) return;
    await this.heardOfHome(runId, answer.is);
    if (answer.is.sign && this.r.is(0.7)) await this.sendsHome({ runId, sign: answer.is.sign }, this.r.is(0.1));
  }
  private async sendsHome({ runId, sign }: Story['homes'][number], isTwice = false): Promise<boolean> {
    const signed = { actionKey: sign.actionKey, signature: await this.hand(sign) };
    const { caller } = this;
    const press = () =>
      this.asks(`bring back ${short(runId)}, signs ${sign.actionKey.slice(-6)}`, () => caller.bringBack({ runId, signed }));
    let isTaken = false;
    for (const answer of await Promise.all(isTwice ? [press(), press()] : [press()])) {
      if ('no' in answer) continue;
      isTaken = true;
      await this.heardOfHome(runId, answer.is);
    }
    return isTaken;
  }
  private async heardOfHome(runId: string, { amount, sign, closing }: Awaited<ReturnType<Caller['bringBack']>>) {
    if (sign) this.homes.push({ runId, sign });
    if (this.isBusy || closing) return;
    const account = (await this.w.first.live.find(this.w.userId, runId))!.subAccount;
    const stands = movable(await this.judge.mayLeave(account));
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

  private async alert(run: MyRun) {
    if (run.key === null) return;
    if (run.follows) return this.theyTrade(run, run.follows.trader);
    const want = this.r.one(['long', 'long', 'short', 'flat'] as const)!;
    if (run.asked.source === 'strategy') return this.hears(run, want);
    const at = new Date(this.w.now().getTime() - this.r.whole(-3, 20) * SECOND).toISOString();
    await this.tells(run, want, at);
  }
  private async tells(run: MyRun, want: Target, at = this.w.now().toISOString()) {
    const deps = { runs: this.on.live, store: this.on.store, now: this.w.now };
    const answer = await this.asks(`alert to ${short(run.asked.runId)}: ${want}`, () => takeAlert(deps, { key: run.key, want, at }));
    if ('no' in answer) return;
    this.say(`   it is answered ${answer.is.status}`);
    if (answer.is.status === 200 && want === 'flat')
      await this.judge.wentFlat(run.asked.runId, Math.floor(Date.parse(at) / SECOND) * SECOND);
  }
  /** An idea hears what it should hold, whoever says so, and acts on it. */
  private async hears(run: MyRun, want: Target) {
    if (run.asked.source === 'alert') await this.tells(run, want);
    else if (run.follows) {
      const { trader } = run.follows;
      const dollars = Number(run.asked.orderValue) * (want === 'short' ? -1 : 1);
      if (want === 'flat') for (const coin of this.coins) this.theyHold(run, coin, { dollars: 0 });
      else for (const coin of this.r.is(0.4) ? this.coins.toReversed() : (['BTC'] as const)) this.theyHold(run, coin, { dollars });
      this.say(`   ${trader.state.isSilent || trader.state.asOf ? '(and nobody sees it)' : '(and it can be seen)'}`);
    } else {
      run.wants = want;
      const now = this.w.now().getTime();
      await this.pass(MINUTE - (now % MINUTE) + SECOND);
      // On the first look it is asked, and on the next one it acts.
      await this.tick();
    }
  }

  private async trades() {
    await this.asks('they agree to our fee', () => this.w.agree());
    await this.tradesNow(this.r.one(['buy', 'sell'] as const)!, this.r.one(['0.01', '0.03'])!);
  }
  private async tradesNow(side: 'buy' | 'sell', size: string) {
    const { on } = this;
    await this.asks(`by hand: ${side} ${size}`, () => this.w.press(this.w.byHand(side, size), null, { on }));
    this.judge.changed();
    await this.pass(1);
  }
  /** On an account beside their main one. False: a copy or an idea trades there, so it was refused. */
  private async byTheirHand(what: string, intent: VenueIntent, place: string): Promise<boolean> {
    const { on } = this;
    const [copy, idea] = [await this.judge.copyOn(place), await this.judge.ideaOn(place)];
    const isMove = intent.kind === 'sub_account_transfer';
    this.judge.isFreeFor(copy === null ? place : null);
    const answer = await this.asks(`by hand: ${what} ${place.slice(0, 6)}`, () => this.w.press(intent, isMove ? null : place, { on }));
    this.judge.isFreeFor(null);
    if ('no' in answer && answer.no.includes(COPY_HAS_IT)) {
      this.count('hands off a copy');
      this.must(this.isBusy || copy !== null, `${intent.kind} on ${place.slice(0, 6)} is refused for a copy, and none has it`);
      await this.pass(1);
      return false;
    }
    if ('no' in answer && answer.no.includes(IDEA_HAS_IT)) {
      this.count('hands off an idea');
      this.must(this.isBusy || idea !== null, `${intent.kind} on ${place.slice(0, 6)} is refused for an idea, and none trades there`);
      await this.pass(1);
      return false;
    }
    this.must(
      this.isBusy || copy === null || 'no' in answer,
      `${intent.kind} by hand was taken on the account of ${short(copy ?? '')}, a copy`,
    );
    if (isMove) this.byHand.add(place);
    if (intent.kind === 'place_order') this.traded.add(`${place} ${intent.symbol}`);
    this.judge.theirHand(place);
    await this.pass(1);
    return true;
  }
  private async movesByHand(at?: string): Promise<boolean> {
    const subAccount = at ?? this.r.one(await this.judge.places());
    if (!subAccount) return false;
    const direction = this.r.one(['into_sub_account', 'out_of_sub_account'] as const)!;
    const asset = subAccountTransferAssetOf({}, 'USDC');
    const intent = {
      kind: 'sub_account_transfer' as const,
      subAccount,
      direction,
      asset,
      amount: a(String(this.r.whole(1, 200))),
      moveKey: `own:move:${this.r.id()}`,
    };
    return this.byTheirHand(direction, intent, subAccount);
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
    const days = this.r.one([77, 89, 90, 91])!;
    this.say(`${days} days go by`);
    this.count('months');
    await this.pass(days * DAY - this.r.whole(0, 30) * MINUTE);
    this.w.price(this.mark);
    // The service was there until two minutes ago. What it asked and heard in all that time isn't told, so it may not count as silence.
    const seen = new Date(this.w.now().getTime() - 2 * MINUTE);
    await this.sql`UPDATE trade.quant_live_runs SET heartbeat_at = ${seen} WHERE user_id = ${this.w.userId} AND state = 'running'`;
    for (const one of trades())
      this.next.push(
        () => this.hears(one, this.r.one(['long', 'short'] as const)!),
        () => this.renews(one, this.r.is(0.2)),
        () => this.alert(one),
        () => this.renews(one),
      );
  }

  /** At the exchange itself, or with another app of theirs. */
  private async takesPermissionAway(at?: string) {
    const subAccount = at ?? this.r.one(await this.judge.places());
    const [agent] = subAccount ? (await this.exchange.agents({ ...this.w.main, subAccount })).value : [];
    if (!subAccount || !agent) return;
    this.count('taken away');
    const { on } = this;
    await this.asks(`by hand: the permission on ${subAccount.slice(0, 6)} is taken away`, () =>
      this.w.press({ kind: 'revoke_agent', agentAddress: agent.address }, subAccount, { on }),
    );
  }

  private async limits(run: MyRun) {
    const { asked } = run;
    const limits = { ...asked.limits, dailyLoss: this.r.one(['5', '50', '150'])!, totalLoss: this.r.one(['20', '300', '300'])! };
    const { caller } = this;
    const before = await this.judge.limitsOf(asked.runId);
    const answer = await this.asks(`limits of ${short(asked.runId)}: ${limits.dailyLoss} a day`, () =>
      caller.limits({ runId: asked.runId, limits }),
    );
    if (!('no' in answer) && !this.isBusy) await this.judge.limited(asked.runId, limits, before);
    this.judge.changed();
    await this.pass(1);
  }
  private async ownLimit() {
    await this.limitsThemselves(this.r.one(['20', '100', '300', '300'])!);
  }
  private async limitsThemselves(limit: string, mode = this.r.one(['blocking', 'advisory'] as const)!) {
    // A looser one holds 24 hours later, so one that begins now was asked for the day before. A day that is over stays over all the same.
    // The desk only warns of some limits. Nobody is there to read that when an idea trades, so it holds an idea back like any other.
    this.say(`their own limit for the day: ${limit}, ${mode}`);
    await this.w.setPersonLimit(limit, mode);
    this.judge.limit = a(limit);
    this.judge.changed();
    await this.pass(1);
  }

  // The world

  private async price(by = (this.r.next() - 0.5) * this.r.one([0.01, 0.04, 0.12])!) {
    await this.priceOf('BTC', by);
  }
  private get mark(): number {
    return this.marks.get('BTC')!;
  }
  private async priceOf(coin: Coin, by: number) {
    const [first, moved] = [PRICES[coin], this.marks.get(coin)! * (1 + by)];
    const mark = Math.max(first / 3, Math.min(first * this.highest, moved > 1_000 ? Math.round(moved) : Number(moved.toPrecision(4))));
    this.marks.set(coin, mark);
    for (const place of await this.judge.places())
      for (const one of (await this.exchange.openOrders(this.judge.at(place))).value)
        if (one.symbol === `${coin}-PERP` && one.trigger && one.price !== null && compare(a(String(mark)), one.price) !== 0)
          if (compare(a(String(mark)), one.price) > 0 === (one.side === 'buy')) this.jumped.add(`${place} ${one.symbol}`);
    this.say(`the price of ${coin} is ${mark}`);
    this.w.price(mark, coin);
    this.judge.changed();
    await this.pass(1);
  }

  /** The day turns at midnight, at the price of just that moment. */
  private async pass(ms: number) {
    const missed = this.judge.missedMidnight;
    if (missed !== null) await this.judge.midnight(missed, { isPriceKnown: false, isUnsure: true });
    const now = this.w.now().getTime();
    const midnight = Math.floor(now / DAY) * DAY + DAY;
    if (now + ms < midnight) return this.w.wait(ms);
    this.w.wait(midnight - now);
    const isLost = this.isPriceLost ?? this.r.is(0.25);
    await this.judge.midnight(midnight, { isPriceKnown: !isLost, isUnsure: this.isBusy });
    if (!isLost) this.midnights.set(midnight, new Map(this.marks));
    this.say(`midnight${isLost ? ', and nobody has its price' : ''}`);
    this.count('midnight');
    // A limit that was changed keeps its number the next day.
    if (now + ms > midnight) await this.pass(now + ms - midnight);
  }

  private async tick(times = 1) {
    const { on } = this;
    for (let look = 0; look < times; look += 1) {
      // It comes after whatever was decided without it.
      if (this.answersLate.length > 0) await this.pass(1);
      for (const arrives of this.answersLate.splice(0)) arrives();
      await on.runs.tick();
      if (this.isWordWaiting) await this.saysFreeze(on);
      for (let next = 0; next >= 0;) {
        next = this.words.findIndex((one) => one.of !== this.standsStill);
        if (next >= 0) await this.words.splice(next, 1)[0]!.is;
      }
    }
  }

  private async arrive(which?: PreparedVenueAction) {
    const at = which ? this.late.findIndex(({ prepared }) => prepared === which) : this.r.whole(0, Math.max(0, this.late.length - 1));
    const [one] = at < 0 ? [] : this.late.splice(at, 1);
    if (!one) return;
    this.say(`arrives late: ${keyOf(one.prepared)}`);
    await one.arrive();
  }

  /** While the exchange is away it can't take the orders back. Then the word of the freeze comes again until all of it is done, and nothing opens meanwhile. */
  private async saysFreeze({ runs }: Process) {
    this.isWordWaiting = false;
    await runs.applySelfFreeze(this.w.userId).catch((error: unknown) => {
      if (!(error instanceof Error && error.message.startsWith('the freeze waits for the venue'))) throw error;
      this.say('   (the freeze waits for the exchange)');
      this.count('a freeze waits');
      this.isWordWaiting = true;
    });
  }

  private async freezes() {
    this.isFrozen = !this.isFrozen;
    this.froze = true;
    this.say(this.isFrozen ? 'the account is frozen' : 'the freeze is lifted');
    if (this.isFrozen) this.w.freeze.frozenUsers.add(this.w.userId);
    else this.w.freeze.frozenUsers.delete(this.w.userId);
    if (!this.isFrozen || this.r.is(0.5)) return;
    // One whose start was refused never was, and may begin once the freeze is lifted.
    const all = (await this.judge.stored()).map((one) => one.run_id);
    await this.saysFreeze(this.on);
    await this.judge.stopped(all, 'they had frozen their account');
  }

  private async does(): Promise<void> {
    const { r } = this;
    if (this.next.length > 0 && r.is(0.6)) return void (await this.next.shift()!());
    const run = r.one(this.runs);
    const roll = r.whole(1, 100);
    if (!run || (roll <= 9 && this.runs.length < 5)) return void (await this.start());
    if (roll <= 26) {
      const next = r.one(this.runs.filter((one) => one.over === null && one.key === null)) ?? run;
      // Most people sign what they are asked for right away.
      for (let signs = r.one([1, 4, 4])!; signs > 0 && next.over === null && next.key === null; signs -= 1)
        await this.goOn(next, r.is(0.1));
      return;
    }
    if (roll <= 30) return this.stop(run, r.one(['close', 'keep'] as const)!);
    if (roll <= 32) return void (await this.stopAll(r.one(['close', 'keep'] as const)!));
    // Mostly the money of one that is over, for there it comes home.
    const past = r.is(0.8) ? (r.one(this.runs.filter((one) => one.over !== null)) ?? run) : run;
    if (roll <= 38) return this.back(past);
    if (roll <= 44) {
      const home = r.one(this.homes);
      return home ? void (await this.sendsHome(home, r.is(0.2))) : this.back(past);
    }
    if (roll <= 66) return this.alert(r.one(this.runs.filter((one) => one.key !== null && one.over === null)) ?? run);
    if (roll <= 72) return this.trades();
    if (roll <= 74) return r.is(0.25) ? this.takesPermissionAway() : void (await this.movesByHand());
    if (roll <= 78) return this.price();
    if (roll <= 84) return this.pass(r.one([SECOND, 5 * SECOND, 25 * SECOND, 70 * SECOND, 6 * MINUTE, 6 * MINUTE, 3 * 60 * MINUTE])!);
    if (roll <= 87) return this.arrive();
    if (roll <= 89) return this.freezes();
    if (roll <= 91) return this.limits(run);
    if (roll <= 93) return this.ownLimit();
    if (roll <= 95) {
      const before = [...this.runs];
      const { caller } = this;
      const now = await this.asks('what trades now', () => caller.now({}));
      if (!('no' in now) && !this.isBusy) await this.seenAll(now.is, before);
      return;
    }
    return this.tick();
  }

  // Moments that chance alone meets too rarely

  private readonly scenes = [
    () => this.flatWhileItOpens(),
    () => this.stopsWhileItOpens(),
    () => this.takesItsPlace(),
    () => this.twoAtOnce(),
    () => this.comesBackAfterTheirLimit(),
    () => this.nightWithoutPrice(),
    () => this.exchangeIsAway(),
    () => this.permissionComesBack(),
    () => this.closesByThemselves(),
    () => this.twoTabs(),
    () => this.heldUp(),
    () => this.orderIsLate(),
    () => this.losesItsDay(),
    () => this.moneyIsLate(),
    () => this.freezesWhileItTrades(),
    () => this.freezesWhileItCloses(),
    () => this.withoutTrouble(() => this.freezesWhileItCloses()),
    () => this.handWhileItStarts(),
    () => this.withoutTrouble(() => this.handWhileItStarts()),
    () => this.freezesWhileItCloses('trader'),
    () => this.withoutTrouble(() => this.freezesWhileItCloses('trader')),
    () => this.handWhileItStarts('trader'),
    () => this.withoutTrouble(() => this.handWhileItStarts('trader')),
    () => this.theyLeaveTwice(),
    () => this.withoutTrouble(() => this.theyLeaveTwice()),
    () => this.startComesBack(),
    () => this.stopsAtOnce(),
    () => this.oneMoreOnTwoDevices(),
    () => this.asksBeforeTheOthers(),
    () => this.permissionAfterTheStop(),
    () => this.startDiesAndComesBack(),
    () => this.theyTradeAtOnce(),
    () => this.nobodySeesThem(),
    () => this.theyAreOver(),
    () => this.followsOnTwoDevices(),
    () => this.followsAgainAtOnce(),
    () => this.followsAgainWhileItHolds(),
    () => this.handsOffACopy(),
    () => this.withoutTrouble(() => this.putsAllIn()),
    () => this.withoutTrouble(() => this.risesALot()),
    () => this.withoutTrouble(() => this.changesTheirMind()),
    () => this.withoutTrouble(() => this.comesTooLate()),
    () => this.exchangeIsAway('trader'),
    () => this.closesByThemselves('trader'),
    () => this.permissionComesBack('trader'),
    () => this.withoutTrouble(() => this.stopsAllWhileOneStarts()),
    () => this.takenBackWhileItSigns(),
    () => this.withoutTrouble(() => this.takenBackWhileItSigns()),
    () => this.withoutTrouble(() => this.lookTakesHours()),
    () => this.withoutTrouble(() => this.widerLimitBegins()),
  ];

  /** Each of them comes once before one comes again, in another order each time. */
  private nextScene(): (() => Promise<void>) | undefined {
    if (this.deck.length === 0) {
      this.deck.push(...this.scenes);
      if (this.alone !== null)
        this.deck.push(
          () => this.withoutTrouble(() => this.standsAlone()),
          () => this.withoutTrouble(() => this.exchangeTakesOver()),
        );
      if (this.beside !== null) {
        this.deck.push(() => this.withoutTrouble(() => this.putsAllIn()));
        // Half of these stories begin with what they are about.
        if (this.first !== null && this.r.is(0.5)) this.first = this.deck.length - 1;
      }
      // Each story begins with another one, so a few stories in a row hold them all.
      if (this.first !== null) {
        const [first] = this.deck.splice(this.first % this.deck.length, 1);
        this.first = null;
        return first;
      }
    }
    return this.deck.splice(this.r.whole(0, this.deck.length - 1), 1)[0];
  }

  /** One that trades: one of theirs, or a new one. Null: it didn't begin. */
  private async trader(source?: Source): Promise<MyRun | null> {
    const isIt = (one: MyRun) => one.key !== null && one.over === null && (!source || one.asked.source === source);
    const run = this.r.one(this.runs.filter(isIt)) ?? (await this.startWhole(source ? { source } : {}));
    return isIt(run) ? run : null;
  }
  /** One that holds something. */
  private async holder(source?: Source): Promise<MyRun | null> {
    // One that trades already may have no room left for another trade. Then a new one is started that has.
    for (const find of [() => this.trader(source), () => this.startWhole({ ...ROOMY, ...(source && { source }) })]) {
      const run = await find();
      if (!run || run.key === null || run.over !== null) continue;
      if (!(await this.holds(run))) await this.hears(run, this.r.one(['long', 'short'] as const)!);
      await this.tick(2);
      if (await this.holds(run)) return run;
    }
    return null;
  }
  private async holds(run: MyRun): Promise<boolean> {
    const place = (await this.judge.stored()).find((one) => one.run_id === run.asked.runId)?.place;
    return place !== undefined && (await this.judge.open(place)).length > 0;
  }

  /** Another process does something and stands still at one step of it. Meanwhile other things happen, and then it goes on. */
  private async meanwhileHeld(
    does: (on: Process) => Promise<unknown>,
    others: () => Promise<unknown>,
    { most = 12, only, admits = 0.4 }: { readonly most?: number; readonly only?: MyRun; readonly admits?: number } = {},
  ): Promise<boolean> {
    // An order is let through in a transaction. Whatever happens right before that is what its figures can't know.
    const [held, { on, isBusy }] = [new Pause(this.r.is(admits) ? 'transaction' : this.r.whole(1, most)), this];
    this.isBusy = true;
    const other = this.process({ death: held, ...(only && { only: () => this.numberOf(only) }) });
    this.on = other;
    // Whatever it begins with is asked of the process that is on right now.
    const work = does(other);
    this.on = on;
    const isHeld = await held.stands(work);
    if (isHeld) this.say(`   (a process stands still before "${held.stoodAt}")`);
    if (isHeld) this.count('held up');
    if (isHeld) this.standsStill = other;
    try {
      await others();
    } finally {
      if (isHeld) this.say('   (it goes on)');
      held.goOn();
      this.standsStill = null;
      await work;
      this.isBusy = isBusy;
    }
    return isHeld;
  }
  private numberOf({ asked: { runId } }: MyRun) {
    return { userId: this.w.userId, runId };
  }
  private async looksIn(on: Process): Promise<void> {
    await on.runs.tick();
  }

  private async flatWhileItOpens() {
    const run = await this.trader('alert');
    if (!run) return;
    if (await this.holds(run)) await this.hears(run, 'flat');
    await this.tick();
    await this.tells(run, this.r.one(['long', 'short'] as const)!);
    await this.pass(this.r.whole(1, 2) * SECOND);
    await this.meanwhileHeld(
      (on) => this.looksIn(on),
      () => this.tells(run, 'flat'),
    );
  }
  private async stopsWhileItOpens() {
    const run = await this.trader();
    if (!run) return;
    if (run.asked.source === 'alert') await this.tells(run, this.r.one(['long', 'short'] as const)!);
    else await this.hears(run, this.r.one(['long', 'short'] as const)!);
    const closes = this.r.one(['close', 'keep'] as const)!;
    const stops = this.r.one([() => this.stop(run, closes), () => this.stopAll(closes)])!;
    await this.meanwhileHeld((on) => this.looksIn(on), stops);
  }

  /** The exchange takes and answers everything, for what needs several things to go right before it begins. */
  private async withoutTrouble(does: () => Promise<void>) {
    const { trouble } = this;
    [this.trouble, this.isUp] = [0, true];
    await does().finally(() => {
      this.trouble = trouble;
    });
  }

  /** "Stop everything" takes long with the first one that it stops. Meanwhile they finish the start of another one, and that one trades. */
  private async stopsAllWhileOneStarts() {
    const { r } = this;
    if (!(await this.trader())) return;
    // Before its first signature nothing of it is written down, so the press can't know that it is on its way.
    const next = r.is(0.7) ? await this.start(ROOMY) : await this.startWhole(ROOMY, r.one(['move_money', 'let_it_trade'] as const)!);
    if (next.over !== null || next.key !== null) return;
    let isOff = false;
    const isHeld = await this.meanwhileHeld(
      async () => (isOff = await this.stopAll(r.one(['close', 'keep'] as const)!)),
      async () => {
        for (let signs = 5; signs > 0 && next.over === null && next.key === null; signs -= 1) await this.goOn(next, false);
        if (next.key !== null && r.is(0.6)) await this.hears(next, r.one(['long', 'short'] as const)!);
        await this.tick(r.whole(0, 2));
      },
      { admits: 1 },
    );
    if (!isHeld || next.key === null) return;
    this.count('started while everything stops');
    // The answer came last, so it has to know of this one.
    const { state } = (await this.judge.stored()).find((one) => one.run_id === next.asked.runId)!;
    this.must(!isOff || state !== 'running', `everything is said to be off, and ${short(next.asked.runId)} trades`);
  }

  /** They sign the next step of a start on one device, and take the start back on another one while that signature is on its way. */
  private async takenBackWhileItSigns() {
    const { r } = this;
    const next = await this.startWhole(ROOMY, r.one(['move_money', 'let_it_trade'] as const)!);
    if (next.over !== null || next.key !== null || !next.sign) return;
    const ends = r.one([
      () => this.stop(next, 'close'),
      () => this.stopAll(r.one(['close', 'keep'] as const)!),
      ...(this.isFrozen ? [] : [() => this.freezes()]),
    ])!;
    if (await this.meanwhileHeld(() => this.goOn(next, false), ends, { most: 16, admits: 0.3 })) this.count('taken back while it signs');
    await this.namesWhatIsLeft();
    if (r.is(0.5)) await this.back(next);
  }

  /** A look at one of our strategies stands still for hours: a machine that slept. In that time nobody asked the strategy anything. */
  private async lookTakesHours() {
    const { r } = this;
    const run = await this.trader('strategy');
    if (!run) return;
    await this.tick(2);
    const isHeld = await this.meanwhileHeld(
      (on) => this.looksIn(on),
      () => this.pass(r.one([20 * MINUTE, 3 * 60 * MINUTE])!),
      { only: run, admits: 0, most: 4 },
    );
    if (isHeld) this.count('a look takes hours');
    await this.tick();
  }

  /** What was signed for one idea is on its way for long. By then it is over, and its account went to the next one. */
  private async takesItsPlace() {
    const { r } = this;
    const ending = r.one(this.runs.filter((one) => one.renewal !== null && one.over === null));
    const old = ending ?? (await this.startWhole({}, r.one(['let_it_trade', 'let_it_trade', 'move_money'] as const)!));
    if (old.over !== null || (!ending && old.key !== null)) return;
    if (ending && (await this.holds(old))) await this.hears(old, 'flat');
    await this.meanwhileHeld(
      () => (ending ? this.renews(old) : this.goOn(old, false)),
      async () => {
        await this.stop(old, 'keep');
        const next = await this.startWhole({ money: String(Number(old.asked.money) + 100 * r.whole(0, 3)) });
        if (next.key !== null && r.is(0.7)) await this.hears(next, 'long');
        await this.tick(2);
        await this.pass(r.whole(0, 9) * SECOND);
      },
      { most: 8, admits: 0.75 },
    );
  }

  /** Two of theirs want something in the same moment, two processes look, and their own limit has room for one alone. */
  private async twoAtOnce() {
    const { r } = this;
    for (const one of this.runs.filter(({ key, over }) => key !== null && over === null))
      if (await this.holds(one)) await this.hears(one, 'flat');
    const [one, other] = [await this.startWhole({ source: 'alert' }), await this.startWhole({ source: 'alert' })];
    if (one.key === null || other.key === null || one.over !== null || other.over !== null) return;
    await this.tick(2);
    const risks = [one, other].map(({ asked }) => riskOfOne(asked.orderValue, asked.stopPercent));
    const larger = risks.reduce((most, risk) => (compare(risk, most) > 0 ? risk : most), ZERO);
    await this.limitsThemselves(formatAmount(add(add(await this.judge.lostToday(), larger), mul(larger, a('0.4')))));
    await this.tells(one, 'long');
    await this.tells(other, r.one(['long', 'short'] as const)!);
    const beside = this.process({ only: () => this.numberOf(other) });
    await this.meanwhileHeld(
      (on) => this.looksIn(on),
      () => this.looksIn(beside),
      { only: one, admits: 0.9 },
    );
    await this.nextDay();
  }

  /** Their limit is reached with something that they hold themselves, and then the price comes back. */
  private async comesBackAfterTheirLimit() {
    const { r } = this;
    const run = await this.trader();
    const [held] = await this.judge.open(null);
    const side = held ? (held.side === 'long' ? 'buy' : 'sell') : r.one(['buy', 'sell'] as const)!;
    await this.asks('they agree to our fee', () => this.w.agree());
    await this.tradesNow(side, '0.03');
    if (r.is(0.5)) await this.hears(run ?? (await this.startWhole()), 'long');
    await this.limitsThemselves(formatAmount(add(await this.judge.lostToday(), a('70'))));
    const { mark } = this;
    await this.price(side === 'buy' ? -0.06 : 0.06);
    await this.tick();
    // Sometimes the desk sees it, when they trade by hand.
    if (r.is(0.4)) await this.tradesNow(side, '0.01');
    await this.pass(r.one([SECOND, 40 * SECOND])!);
    await this.tick();
    if (r.is(0.5)) await this.quiet();
    await this.price(mark / this.mark - 1);
    const next = await this.startWhole({ orderValue: '300', stopPercent: '1' });
    if (next.key !== null && next.over === null) await this.hears(next, r.one(['long', 'short'] as const)!);
    await this.tick(2);
    await this.nextDay();
  }

  /** The desk sees that they reached their limit, and then a wider one begins that they asked for the day before. */
  private async widerLimitBegins() {
    const { r } = this;
    const run = await this.startWhole({ ...ROOMY, source: 'alert' });
    if (run.key === null || run.over !== null) return;
    const [held] = await this.judge.open(null);
    const side = held ? (held.side === 'long' ? 'buy' : 'sell') : r.one(['buy', 'sell'] as const)!;
    await this.asks('they agree to our fee', () => this.w.agree());
    await this.tradesNow(side, '0.03');
    await this.limitsThemselves(formatAmount(add(await this.judge.lostToday(), a('70'))), 'blocking');
    await this.price(side === 'buy' ? -0.06 : 0.06);
    await this.tradesNow(side, '0.01');
    if (r.is(0.2)) await this.tick();
    await this.limitsThemselves('800');
    this.count('a wider limit begins');
    // What an idea reads of the exchange can be some seconds old.
    await this.pass(r.one([10 * SECOND, 40 * SECOND])!);
    await this.hears(run, r.one(['long', 'short'] as const)!);
    await this.tick(2);
    await this.nextDay();
  }

  /** A limit that was reached holds everything back until the day turns. So that a story goes on, it mostly turns soon. */
  private async nextDay() {
    const now = this.w.now().getTime();
    if (this.r.is(0.6)) await this.pass(dayOf(now) + DAY - now + this.r.whole(1, 90) * SECOND);
  }

  /** Something is open at midnight, and nobody has the price of that moment. */
  private async nightWithoutPrice() {
    const run = await this.holder();
    if (!run) return;
    this.isPriceLost = true;
    const now = this.w.now().getTime();
    await this.pass(dayOf(now) + DAY - now + this.r.whole(1, 60) * SECOND);
    if (this.r.is(0.6)) await this.hears(run, this.r.one(['long', 'short'] as const)!);
    await this.tick();
    if (this.r.is(0.7)) await this.quiet(true);
  }

  private async exchangeIsAway(source?: Source) {
    const { r } = this;
    const run = r.is(0.7) ? await this.holder(source) : await this.trader(source);
    if (!run) return;
    this.say('the exchange is away');
    this.isAway = true;
    if (r.is(0.4)) await this.hears(run, r.one(['long', 'short', 'flat'] as const)!);
    await this.tick();
    await r.one([() => this.stop(run, 'close'), () => this.stopAll('close'), () => this.stopAll('keep')])!();
    await this.pass(r.one([SECOND, MINUTE])!);
    await this.tick();
    this.say('the exchange is back');
    this.isAway = false;
    await this.quiet();
  }

  /** Its permission is taken away at the exchange, and they give it another one a while later. */
  private async permissionComesBack(source?: Source) {
    const { r } = this;
    const run = r.is(0.6) ? await this.holder(source) : await this.trader(source);
    const stored = run && (await this.judge.stored()).find((one) => one.run_id === run.asked.runId);
    if (!run || !stored) return;
    const { on } = this;
    const revoke = { kind: 'revoke_agent' as const, agentAddress: stored.agent_address };
    await this.asks(`by hand: the permission of ${short(run.asked.runId)} is taken away`, () => this.w.press(revoke, stored.place, { on }));
    this.count('taken away');
    for (let look = r.whole(2, 9); look > 0; look -= 1) {
      await this.pass(125 * SECOND);
      await this.tick();
    }
    await this.renews(run, r.is(0.2));
    this.isStale = r.is(0.7);
    await this.pass(r.whole(1, 3) * SECOND);
    await this.tick(2);
    this.isStale = false;
    if (r.is(0.7)) await this.quiet(r.is(0.5));
  }

  /** An order left, and nobody hears of it before it arrives. What they say in between holds all the same, and what it may lose is spoken for. */
  private async orderIsLate() {
    const { r } = this;
    const way = () => r.one(['long', 'short'] as const)!;
    const run = await this.startWhole({ ...ROOMY, source: 'alert' });
    const other = r.is(0.5) ? await this.startWhole({ ...ROOMY, source: 'alert' }) : null;
    if (run.key === null || run.over !== null) return;
    await this.tick(2);
    const risk = riskOfOne(ROOMY.orderValue, ROOMY.stopPercent);
    if (other) await this.limitsThemselves(formatAmount(add(await this.judge.lostToday(), mul(risk, a('1.6')))));
    this.nextLate = 'opening';
    await this.hears(run, way());
    await this.tick(2);
    this.nextLate = null;
    const late = this.late.find(({ prepared }) => openingOf(prepared)?.run === run.asked.runId)?.prepared;
    if (!late) return;
    this.count('an order is late');
    if (other?.key && other.over === null) {
      await this.hears(other, way());
      await this.tick(2);
    }
    const says = r.one([() => this.stop(run, 'close'), () => this.stopAll('close'), () => this.hears(run, 'flat'), async () => undefined]);
    await says?.();
    await this.tick(r.whole(0, 2));
    await this.arrive(late);
    await this.quiet();
  }

  /** The money of one that is over is on its way home, and nobody hears of it. Meanwhile another idea looks for an account. */
  private async moneyIsLate() {
    const { caller } = this;
    const run = await this.startWhole({ ...ROOMY, money: '500' });
    if (run.key === null) return;
    await this.stop(run, 'close');
    await this.tick(2);
    const { runId } = run.asked;
    const answer = await this.asks(`bring back ${short(runId)}`, () => caller.bringBack({ runId }));
    if ('no' in answer || !answer.is.sign) return;
    this.nextLate = 'move';
    await this.sendsHome({ runId, sign: answer.is.sign });
    this.nextLate = null;
    const late = this.late.find(({ prepared }) => keyOf(prepared) === answer.is.sign?.actionKey)?.prepared;
    if (!late) return;
    this.count('money is late');
    const next = await this.startWhole({ ...ROOMY, money: '2000' });
    if (next.key !== null && this.r.is(0.5)) await this.hears(next, 'long');
    if (this.r.is(0.8)) await this.arrive(late);
    await this.quiet();
  }

  /** A start stands still, or its process ends, before it has an account for itself. Another idea has that one meanwhile and leaves something there. */
  private async startComesBack() {
    const { r } = this;
    const first = await this.startWhole(ROOMY);
    if (first.key === null) return;
    // So one of their accounts is free, and the next one gets it.
    await this.stop(first, 'close');
    await this.tick(2);
    const others = async () => {
      if (r.is(0.2)) await this.stopAll('close');
      // Its account is kept for it for a minute.
      await this.pass(r.one([SECOND, 61 * SECOND, 61 * SECOND, 3 * MINUTE])!);
      const next = await this.startWhole(ROOMY);
      if (next.key === null || next.over !== null) return;
      await this.hears(next, r.one(['long', 'short'] as const)!);
      await this.tick(2);
      if (r.is(0.8)) await this.stop(next, 'keep');
      if (await this.holds(next)) this.count('left something open');
      left.push(next);
    };
    const [left, before]: [MyRun[], number] = [[], this.runs.length];
    await this.meanwhileHeld(() => this.start(ROOMY), others, { most: 10, admits: 0.5 });
    const came = this.runs[before];
    for (let signs = 5; signs > 0 && came?.over === null && came.key === null; signs -= 1) await this.goOn(came, false);
    await this.tick(2);
    for (const one of left) await this.stop(one, 'close');
    await this.quiet();
  }

  /** The same with a process that ends at any step of the start, once or more often, and another idea that takes the account in between. */
  private async startDiesAndComesBack() {
    const { r } = this;
    const before = this.runs.length;
    const money = { ...ROOMY, money: '1000' };
    for (let times = r.whole(1, 4); times > 0; times -= 1) {
      this.hasDied = true;
      // Its money was made ready by then, and nobody knows of the idea yet.
      const isHalfway = r.is(0.5);
      this.death = new Death(
        isHalfway ? 'INSERT INTO trade.quant_live_runs ' : r.whole(1, 14),
        isHalfway ? 'before' : r.one(['before', 'after'] as const)!,
      );
      this.on = this.process({ death: this.death });
      for (let signs = isHalfway ? 3 : r.whole(1, 3); signs > 0; signs -= 1) {
        const came = this.runs[before];
        await (came ? this.goOn(came, false) : this.start(money));
      }
      this.say('a new process');
      this.on = this.process();
      this.death = null;
      this.hasDied = false;
    }
    const came = this.runs[before];
    if (!came) return;
    await this.pass(r.one([61 * SECOND, 3 * MINUTE])!);
    const next = await this.startWhole(money);
    if (next.key !== null && next.over === null) {
      if (r.is(0.5)) await this.hears(next, r.one(['long', 'short'] as const)!);
      await this.tick(2);
      await this.stop(next, 'close');
      await this.tick(2);
    }
    for (let signs = 6; signs > 0 && came.over === null && came.key === null; signs -= 1) await this.goOn(came, false);
    await this.quiet();
  }

  /** One is stopped before the service ever looked at it. The next one gets its account and trades there, and then they open the page of the first. */
  private async stopsAtOnce() {
    const { r } = this;
    const first = await this.startWhole(ROOMY);
    if (first.key === null) return;
    await this.stop(first, r.one(['close', 'keep'] as const)!);
    if (r.is(0.3)) await this.tick();
    const next = await this.startWhole(ROOMY);
    if (next.key === null) return;
    await this.hears(next, r.one(['long', 'short'] as const)!);
    await this.tick(2);
    await this.price(r.one([-0.006, 0.006])!);
    if (r.is(0.7)) await this.stop(next, 'close');
    await this.tick(2);
    await this.openPages([first, next]);
  }

  /** They are shown the move that brings their money home, and don't sign it. Meanwhile other ideas have that account, and their money goes home. */
  private async asksBeforeTheOthers() {
    const { r } = this;
    const same = { ...ROOMY, money: '1000' };
    const first = await this.startWhole(same);
    if (first.key === null || first.over !== null) return;
    await this.stop(first, 'keep');
    await this.asks(`bring back ${short(first.asked.runId)}`, () => this.caller.bringBack({ runId: first.asked.runId, closes: false }));
    for (const trades of [true, false]) {
      await this.pass(r.one([61 * SECOND, 3 * MINUTE])!);
      const next = await this.startWhole(same);
      if (next.key === null || next.over !== null) return;
      if (trades) await this.hears(next, r.one(['long', 'short'] as const)!);
      await this.tick(2);
      await this.stop(next, trades ? 'close' : 'keep');
      await this.tick(2);
      await this.bringsHome(next);
    }
  }
  /** Nothing is in its way, so their money is home after the first move that they sign, or after the next one. */
  private async bringsHome({ asked: { runId } }: MyRun) {
    const { caller } = this;
    for (let tries = 0; tries < 3; tries += 1) {
      await this.pass(2 * SECOND);
      const isFree = !this.isShaky && (await this.judge.isFree(runId));
      const answer = await this.asks(`bring back ${short(runId)}`, () => caller.bringBack({ runId, closes: false }));
      if (!('no' in answer) && answer.is.sign === null) return;
      const isTaken = !('no' in answer) && (await this.sendsHome({ runId, sign: answer.is.sign! }));
      this.must(isTaken || !isFree || this.isShaky, `nothing is on its way, and the money of ${short(runId)} can't come home`);
    }
  }

  /** Its permission is about to end and they sign the next one. While that is on its way they stop it. */
  private async permissionAfterTheStop() {
    const { r } = this;
    const run = await this.startWhole(ROOMY);
    if (run.key === null || run.over !== null) return;
    if (r.is(0.5)) await this.hears(run, r.one(['long', 'short'] as const)!);
    await this.tick(2);
    const { trouble } = this;
    this.trouble = 0;
    this.say('85 days go by');
    await this.pass(85 * DAY);
    this.w.price(this.mark);
    const seen = new Date(this.w.now().getTime() - 2 * MINUTE);
    await this.sql`UPDATE trade.quant_live_runs SET heartbeat_at = ${seen} WHERE user_id = ${this.w.userId} AND state = 'running'`;
    await this.tick();
    const { runId } = run.asked;
    const answer = await this.asks(`renew ${short(runId)}`, () => this.caller.renew({ runId, signed: null }));
    this.trouble = trouble;
    if ('no' in answer || answer.is.sign === null || run.over !== null) return;
    run.renewal = answer.is.sign;
    const stops = async () => {
      await this.stop(run, r.one(['keep', 'close'] as const)!);
      await this.pass(r.one([1, 4 * SECOND, 20 * SECOND])!);
      if (r.is(0.5)) await this.tick(2);
    };
    await this.meanwhileHeld(() => this.renews(run), stops, { most: 8, admits: 0.4 });
    await this.tick(2);
  }

  /** Two devices show the same one that trades. On both they say that they want one more, and that is one more. */
  private async oneMoreOnTwoDevices() {
    const testId = `test-${this.r.id()}`;
    const same = { ...ROOMY, source: 'strategy' as const, testId };
    const first = await this.startWhole(same);
    if (first.key === null || first.over !== null) return;
    if (this.r.is(0.5)) await this.hears(first, 'long');
    const busy = this.isBusy;
    this.isBusy = true;
    const press = () => this.startWhole(same, undefined, [first.asked.runId]);
    await Promise.all([press(), press()]);
    this.isBusy = busy;
    this.count('one more on two devices');
    await this.hears(first, this.r.one(['long', 'short'] as const)!);
    await this.tick(2);
  }

  /** They freeze their account while an idea trades, and lift it a while later. */
  private async freezesWhileItTrades() {
    const run = await this.trader();
    if (!run || this.isFrozen) return;
    const way = () => this.r.one(['long', 'short'] as const)!;
    // The exchange answers nobody while the freeze lasts. What it was asked for is over all the same.
    if (this.r.is(0.4)) {
      this.say('the exchange is away');
      this.isAway = true;
    }
    await this.freezes();
    if (this.r.is(0.8)) await this.hears(run, way());
    await this.tick(2);
    this.froze = false;
    await this.pass(this.r.whole(1, 30) * SECOND);
    await this.tick();
    await this.freezes();
    this.isAway = false;
    await this.hears(run, way());
    await this.tick();
  }

  /** It was told to close and hasn't yet when they freeze their account, also in the middle of a look. From then on only they can close it, and they can. */
  private async freezesWhileItCloses(source?: Source) {
    const run = await this.holder(source);
    if (!run || this.isFrozen) return;
    const { runId } = run.asked;
    const { place } = (await this.judge.stored()).find((one) => one.run_id === runId)!;
    await this.stop(run, 'close');
    if (this.r.is(0.5)) await this.freezes();
    else
      await this.meanwhileHeld(
        (on) => this.looksIn(on),
        () => this.freezes(),
      );
    await this.tick(this.r.whole(1, 2));
    if (await this.holds(run)) this.count('frozen while it still closes');
    for (let tries = 2; tries > 0 && (await this.holds(run)); tries -= 1) {
      const { caller } = this;
      const mayWait = await this.judge.isCloseOnItsWay(place);
      const answer = await this.asks(`close ${short(runId)} themselves`, () => caller.bringBack({ runId, closes: true }));
      if (!('no' in answer) && answer.is.sign) await this.sendsHome({ runId, sign: answer.is.sign });
      else if ('no' in answer && !this.isShaky && !mayWait && (await this.holds(run)))
        this.must(false, `the account is frozen, and they can't close what ${short(runId)} holds: ${answer.no}`);
      await this.pass(20 * SECOND);
    }
    if (this.isFrozen) await this.freezes();
  }

  /** They trade by hand on an account beside their own in the moment in which a start takes it. One of the two has it, never both. */
  private async handWhileItStarts(source?: Source) {
    const { r } = this;
    const rest = async (place: string) => (await this.exchange.openOrders(this.judge.at(place))).value.filter(({ trigger }) => !trigger);
    const empty = async (place: string) =>
      (await this.judge.holders(place)).length + (await this.judge.open(place)).length + (await rest(place)).length === 0 &&
      compare(await this.judge.equity(place), ZERO) > 0;
    let place: string | undefined;
    for (const one of await this.judge.places()) if (await empty(one)) place = one;
    if (place === undefined) return this.count('by hand while it starts: no account');
    // One can have begun there without a word to its person, because their account was frozen in that moment. It traded nothing, so it began with what the
    // next one began with, or with what there is now.
    const there = (await this.judge.stored()).filter((one) => one.place === place);
    for (const one of there) {
      const run = this.runs.find(({ asked, began }) => asked.runId === one.run_id && !began);
      if (!run || one.started_at === null) continue;
      const at = one.started_at.getTime();
      const later = there.flatMap(({ run_id }) => this.judge.began.get(run_id) ?? []).filter((next) => next.at >= at);
      const [next] = later.toSorted((x, y) => x.at - y.at);
      run.began = { made: next?.made ?? (await this.judge.made(place)), at };
      this.judge.began.set(one.run_id, run.began);
    }
    const rests = r.is(0.5);
    const far = String(Math.round(this.mark * 0.9));
    const order = this.w.byHand('buy', '0.002', rests ? { type: 'limit', timeInForce: 'GTC', price: a(far) } : {});
    this.judge.handLays(order.clientOrderKey);
    this.hands.push({ place, key: order.clientOrderKey });
    const hand = () => {
      const { on } = this;
      return this.asks(`by hand on ${place.slice(0, 6)}: ${rests ? 'an order that rests' : 'buys'}`, () =>
        this.w.press(order, place, { on }),
      );
    };
    const starts = () => this.startWhole({ ...ROOMY, ...(source && { source }) });
    const [does, others] = r.is(0.5) ? [hand, starts] : [starts, hand];
    if (await this.meanwhileHeld(does, others, { most: 16, admits: 0.5 })) this.count('by hand while it starts');
    this.judge.theirHand(place);
    await this.handsOff();
  }
  /**
   * What they laid there goes again, with their own wallet at the exchange itself, so that the account can serve the next one. Our service has no part in
   * it: whether it lets them do that is what other scenes are about. An idea that trades never has any of it beside its own.
   */
  private async handsOff() {
    if (this.hands.length === 0) return;
    const { isAway } = this;
    this.isAway = false;
    await this.withoutTrouble(async () => {
      for (const { place, key } of this.hands) {
        const resting = (await this.exchange.openOrders(this.judge.at(place))).value.some((one) =>
          this.judge.isByHand(one.venueClientOrderId),
        );
        const [open] = await this.judge.open(place);
        const held = open ? await this.judge.heldByHand(place) : ZERO;
        const trades = (await this.judge.stored()).filter((one) => one.place === place && one.state === 'running');
        const isBeside = trades.length > 0 && (resting || compare(held, ZERO) !== 0);
        this.must(!isBeside, `${trades.map((one) => short(one.run_id)).join()} trades beside what they laid there by hand`);
        if (resting) {
          this.count('by hand while it starts: it rests');
          await this.w.atTheExchange({ kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey: key }, place);
        }
        if (compare(held, ZERO) <= 0) continue;
        this.count('by hand while it starts: it has it');
        const sells = this.w.byHand('sell', formatAmount(held), { reduceOnly: true });
        this.judge.handLays(sells.clientOrderKey);
        await this.w.atTheExchange(sells, place);
        this.judge.theirHand(place);
      }
    });
    this.isAway = isAway;
    // One that the exchange has not answered yet can still arrive.
    this.hands = this.hands.filter(({ key }) => this.late.some(({ prepared }) => keyOf(prepared) === key));
  }

  /** The price jumps over its stop, so one trade loses more than it may on a day. Then the price comes back, and it is told to open. */
  private async losesItsDay() {
    const { r } = this;
    const run = await this.startWhole({ ...ROOMY, limits: { ...ROOMY.limits, dailyLoss: '6' } });
    if (run.key === null || run.over !== null) return;
    const want = r.one(['long', 'short'] as const)!;
    await this.hears(run, want);
    await this.tick(2);
    if (!(await this.holds(run))) return;
    this.count('loses its day');
    await this.price(want === 'long' ? -0.05 : 0.05);
    await this.tick();
    if (r.is(0.7)) await this.quiet();
    await this.price(want === 'long' ? 0.05 : -0.05);
    if (run.over === null) await this.hears(run, want);
    await this.tick(2);
  }

  /** Only its own money stands behind a trade. Then the price goes almost as far as its stop, and up to there nothing may take it away. */
  private async standsAlone() {
    const { r, alone } = this;
    const wide = r.one(['1', '2', '3', '5', '8', '12'])!;
    const run = await this.startWhole({ ...ROOMY, stopPercent: wide });
    if (run.key === null || run.over !== null) return;
    const place = (await this.judge.stored()).find((one) => one.run_id === run.asked.runId)!.place;
    if (alone === 'by hand') await this.standsAloneByHand(place, r.one([40, 20, 10, 5])!);
    const want = r.one(['long', 'short'] as const)!;
    await this.hears(run, want);
    await this.tick(2);
    if (!(await this.holds(run))) return this.count('alone: opens nothing');
    this.count('alone: opens');
    const from = this.mark;
    for (const share of [0.5, 0.85]) {
      const to = from * (1 + ((want === 'long' ? -1 : 1) * share * Number(wide)) / 100);
      await this.price(to / this.mark - 1);
      this.must(
        await this.holds(run),
        `${short(run.asked.runId)} holds nothing any more at ${this.mark}, and its stop stands ${wide}% from ${from}`,
      );
      await this.judge.stands();
    }
    await this.tick();
  }

  private async standsAloneByHand(place: string, leverage: number) {
    const intent = {
      kind: 'update_leverage' as const,
      symbol: 'BTC-PERP',
      leverageBps: leverage * 10_000,
      marginMode: 'isolated' as const,
    };
    await this.byTheirHand(`${leverage}x alone on`, intent, place);
  }

  /**
   * The price jumps past the stop and past where the exchange closes by force. Where little is left of the money behind the trade the exchange keeps it,
   * and what was lost beyond that money it covers. What the idea says it made is what its account lost, either way.
   */
  private async exchangeTakesOver() {
    const { r, alone } = this;
    const run = await this.startWhole(ROOMY);
    if (run.key === null || run.over !== null) return;
    const place = (await this.judge.stored()).find((one) => one.run_id === run.asked.runId)!.place;
    if (alone === 'by hand') await this.standsAloneByHand(place, r.one([40, 20, 10])!);
    await this.hears(run, r.one(['long', 'short'] as const)!);
    await this.tick(2);
    const [held] = await this.judge.open(place);
    if (!held) return this.count('taken over: opens nothing');
    if (!held.liquidationPrice.known) return this.count('taken over: never');
    // What has to stand behind it at that price, as a part of what it is worth. Below two thirds of it the exchange takes all.
    const least = 1 / (2 * (typeof alone === 'number' ? alone : 40));
    const beyond = r.one([0.1, 0.5, 0.7, 0.9, 1.5, 3])! * least;
    const forcedAt = Number(formatAmount(held.liquidationPrice.value));
    await this.price((forcedAt * (1 + (held.side === 'long' ? -beyond : beyond))) / this.mark - 1);
    await this.tick(2);
    const [all, { value: fills }] = [await this.judge.made(place), await this.exchange.fills(this.judge.at(place), new Date(0))];
    const byTrades = fills.reduce((sum, one) => {
      const money = mul(one.price, one.amount);
      return sub(one.side === 'buy' ? sub(sum, money) : add(sum, money), add(one.venueFee, one.builderFee));
    }, ZERO);
    if (!(await this.holds(run)))
      this.count(
        near(all, byTrades) ? 'taken over: nothing beside' : compare(all, byTrades) > 0 ? 'taken over: covered' : 'taken over: kept',
      );
    if (r.is(0.5)) await this.openPages([run]);
  }

  /** What an idea left open they close with their own wallet, and not always with the first order they are shown. */
  private async closesByThemselves(source?: Source) {
    const { r } = this;
    const run = await this.holder(source);
    if (!run) return;
    await this.stop(run, 'keep');
    const { runId } = run.asked;
    const { caller } = this;
    const place = (await this.judge.stored()).find((one) => one.run_id === runId)?.place;
    const shown: Sign[] = [];
    for (let looks = r.whole(1, run.follows ? 5 : 3); looks > 0; looks -= 1) {
      const mayWait = place !== undefined && ((await this.judge.isCloseOnItsWay(place)) || (await this.judge.isOpeningOnItsWay(place)));
      const answer = await this.asks(`close ${short(runId)} themselves`, () => caller.bringBack({ runId, closes: true }));
      if (!('no' in answer) && answer.is.sign) shown.push(answer.is.sign);
      else if ('no' in answer && !this.isShaky && !mayWait && (await this.holds(run)))
        this.must(false, `they can't close what ${short(runId)} holds: ${answer.no}`);
      await this.pass(r.one([SECOND, 20 * SECOND])!);
      await this.tick();
      // At another price the order they were shown closes nothing any more, and they are shown another one.
      if (looks > 1 && r.is(0.5)) await this.price(r.one([-0.01, 0.01])!);
    }
    for (const sign of r.is(0.5) ? shown.toReversed() : shown) await this.sendsHome({ runId, sign }, r.is(0.2));
  }
  /** Something of what is asked or sent can go wrong right now. */
  private get isShaky(): boolean {
    return !this.isUp || this.isAway || this.hasDied || this.trouble > 0 || this.isFrozen;
  }

  /** The same test, started in two tabs at the same moment: two ideas, and each gets its own account and only its own money. */
  private async twoTabs() {
    this.isBusy = true;
    const [source, orderValue] = [this.r.one(['alert', 'strategy', 'trader'] as const)!, String(this.r.whole(1, 12) * 100)];
    // One test that they start on two devices at once is one idea.
    const testId = source === 'strategy' && this.r.is(0.7) ? `test-${this.r.id()}` : null;
    const same = { money: String(this.r.whole(1, 20) * 100), orderValue, stopPercent: '3', source, testId };
    await Promise.all([this.startWhole(same), this.startWhole(same)]);
    this.isBusy = false;
  }

  // Somebody who is followed

  /** They get into several markets, turn one, leave another and add to the third, all before the next look. Meanwhile their follower stops it, or not. */
  private async theyTradeAtOnce() {
    const { r } = this;
    const run = await this.startWhole({ ...ROOMY, source: 'trader' });
    if (run.key === null || run.over !== null || !run.follows) return;
    for (const coin of this.coins) this.theyHold(run, coin, { dollars: r.one([-300, 200, 500])! });
    await this.tick(2);
    if (r.is(0.5)) await this.priceOf(r.one(this.coins)!, r.one([-0.006, 0.006])!);
    await this.pass(3 * SECOND);
    for (const [coin, dollars] of [
      ['BTC', r.one([-400, 0, 700])!],
      ['ETH', r.one([-400, 0, 700])!],
      [this.third, r.one([-400, 0, 20])!],
    ] as const)
      this.theyHold(run, coin, { dollars });
    const says = r.one([
      () => this.stop(run, 'close'),
      () => this.stopAll('close'),
      async () => this.theyHold(run, 'BTC', { dollars: 0 }),
      async () => undefined,
    ])!;
    await this.meanwhileHeld((on) => this.looksIn(on), says, { most: 20, only: run });
    await this.tick(2);
    this.count('they trade at once');
    await this.holdTheirPart();
  }

  /** They sell a part, and right after that another one or some of it back. One process heard of the first, the other of both, and each closes its part. */
  private async theyLeaveTwice() {
    const { r } = this;
    const run = await this.startWhole({ ...ROOMY, source: 'trader' });
    if (run.key === null || run.over !== null || !run.follows) return;
    const way = r.one([1, -1])!;
    this.theyHold(run, 'BTC', { dollars: way * 800 });
    await this.tick(2);
    if (!(await this.holds(run))) return this.count('they leave twice: nothing was held');
    await this.pass(3 * SECOND);
    const parts = r.one([
      [450, 550],
      [550, 450],
      [300, 500],
    ] as const)!;
    this.theyHold(run, 'BTC', { dollars: way * parts[0] });
    const isHeld = await this.meanwhileHeld(
      (on) => this.looksIn(on),
      async () => {
        this.theyHold(run, 'BTC', { dollars: way * parts[1] });
        await this.pass(3 * SECOND);
        await this.looksIn(this.on);
      },
      { most: 24, only: run, admits: 0.6 },
    );
    if (isHeld) this.count('they leave twice');
    await this.tick(2);
    await this.holdTheirPart();
  }

  /** Nobody can say any more what they do. A way out of theirs can be among it, so within minutes a copy that holds something closes and ends. */
  private async nobodySeesThem() {
    const { r } = this;
    const run = await this.holder('trader');
    if (!run?.follows || this.isFrozen || this.hasDied) return;
    const { trouble, isUp } = this;
    [this.trouble, this.isUp] = [0, true];
    const { state } = run.follows.trader;
    this.say(`   nobody can see whom ${short(run.asked.runId)} follows any more`);
    if (r.is(0.5)) state.isSilent = true;
    else state.asOf ??= this.w.now();
    // It counts only while somebody looks, as often as the service does. Now and then the exchange is away for one look, and the count goes on after it.
    // The first question can still bring something new, and only the next one begins to count. While an order of its own has no answer it asks nothing.
    const trades = r.whole(4, 8);
    const { questions } = run.follows.trader;
    const before = questions.length;
    let looks = 0;
    for (let look = 0; looks < 14 && look < 24; look += 1) {
      // What they do meanwhile is heard of only with news that is too old to open anything.
      if (look === trades) this.theyHold(run, r.one(this.coins)!, { dollars: r.one([-700, 700])!, lasts: 10 * MINUTE });
      if (r.is(0.15)) {
        await this.pass(3 * SECOND);
        this.isAway = true;
        await this.tick();
        this.isAway = false;
        await this.pass(3 * SECOND);
        await this.tick();
      }
      await this.pass(27 * SECOND);
      await this.tick();
      if (questions.length > before) looks += 1;
    }
    for (let look = 0; look < 3; look += 1) {
      await this.pass(3 * SECOND);
      await this.tick();
    }
    const said = await this.callerOn(this.w.first).get({ runId: run.asked.runId });
    // Stopped before, by its person who keeps what it holds or by a freeze, it follows nobody any more: what is left stays theirs, with its stop.
    const why = said.ended?.why;
    const isTheirs = why === 'account_frozen' || (why === 'user_stop' && !run.closes);
    if (!said.permission?.isOver && !isTheirs)
      this.must(!(await this.holds(run)), `nobody sees whom ${short(run.asked.runId)} follows for minutes, and it still holds something`);
    if (why === 'trader_unread') this.count('closed unseen');
    [this.trouble, this.isUp] = [trouble, isUp];
  }

  /** It can't go on with them, and that is said while something of theirs is about to be copied. */
  private async theyAreOver() {
    const { r } = this;
    const run = await this.holder('trader');
    if (!run?.follows) return;
    this.theyHold(run, 'ETH', { dollars: r.one([-900, 900])! });
    const { state } = run.follows.trader;
    await this.meanwhileHeld(
      (on) => this.looksIn(on),
      async () => {
        state.over = 'TEST: they took their money out.';
        await this.pass(r.whole(1, 4) * SECOND);
      },
      { most: 16, only: run },
    );
    this.count('they are over');
    if (r.is(0.7)) await this.quiet();
  }

  /** One press on two devices follows them once. */
  private async followsOnTwoDevices() {
    const { isBusy } = this;
    this.isBusy = true;
    const same = { ...ROOMY, source: 'trader' as const, followId: this.r.id() };
    const both = await Promise.all([this.startWhole(same), this.startWhole(same)]);
    this.isBusy = isBusy;
    this.count('follows on two devices');
    for (const one of both) if (one.over === null && one.key !== null) await this.hears(one, this.r.one(['long', 'short'] as const)!);
    await this.tick(2);
  }

  /** Their copy of somebody still closes, or an order of it has no answer yet, and they begin to follow the same trader anew. */
  private async followsAgainAtOnce() {
    const { r } = this;
    const run = await this.holder('trader');
    if (!run?.follows) return;
    const { followId } = run.asked;
    if (r.is(0.4)) {
      this.nextLate = 'opening';
      await this.hears(run, r.one(['long', 'short'] as const)!);
      await this.tick(2);
      this.nextLate = null;
    }
    const isLate = this.late.some(({ prepared }) => openingOf(prepared)?.run === run.asked.runId);
    await this.stop(run, isLate ? r.one(['close', 'keep'] as const)! : 'close');
    // Often they press before the service has looked again, and sometimes after a look or two.
    await this.tick(r.one([0, 0, 0, 1, 2])!);
    if (isLate) this.count('follows again: an order has no answer');
    else if (await this.holds(run)) this.count('follows again: it still closes');
    const same = { ...ROOMY, source: 'trader' as const, ...(r.is(0.3) ? { followId } : { sameAs: followId }) };
    const again = await this.startWhole(same);
    await this.judge.stands();
    if (again.key !== null && again.over === null) await this.hears(again, r.one(['long', 'short'] as const)!);
    await this.tick(2);
    await this.judge.stands();
    // Once the first one has nothing left to send, nobody is kept from following them.
    while (this.late.length > 0) await this.arrive();
    await this.quiet(true);
    if (this.isFrozen || this.hasDied || (await this.judge.isStillThere(run.follows.shown.trader))) return;
    const last = await this.startWhole(same);
    const stands = (await this.judge.stored()).find((one) => one.run_id === last.asked.runId);
    this.must(
      this.isShaky || stands !== undefined,
      `nothing of whom ${short(run.asked.runId)} followed is left, and nobody can follow them`,
    );
    if (stands) this.count('follows again');
  }

  /**
   * A copy that puts all of its money to work, some of it in coins that go against it together, down to right before their stops. It has borrowed nothing,
   * so nothing is closed by force until then. In some stories a few coins are ones that no copy trades, and those stay out.
   */
  private async putsAllIn() {
    const { r } = this;
    const stop = r.one(['5', '10', '30', '50', '50'])!;
    const limits = { ...ROOMY.limits, dailyLoss: '500', totalLoss: '500' };
    const run = await this.startWhole({ ...ROOMY, source: 'trader', stopPercent: stop, limits });
    if (run.key === null || run.over !== null) return;
    const [{ place }, lasts] = [(await this.judge.stored()).find((one) => one.run_id === run.asked.runId)!, 10 * MINUTE];
    const from = new Map(this.marks);
    for (const coin of r.is(0.5) ? this.coins : this.coins.toReversed()) {
      this.theyHold(run, coin, { dollars: r.one([1, 1, -1])! * r.one([300, 600, 990, 2_500])!, lasts });
      await this.tick(2);
    }
    if (r.is(0.4)) {
      // What is won on paper opens nothing.
      await this.priceOf('BTC', r.one([-0.04, 0.04])!);
      this.theyHold(run, r.one(this.coins)!, { dollars: r.one([-990, 990, 2_500])!, lasts });
      await this.tick(3);
    }
    const open = await this.judge.open(place);
    if (open.length === 0) return this.count('all in: opens nothing');
    this.count(`all in: opens ${open.length}`);
    await this.judge.stands();
    for (const share of [0.4, 0.8, 0.97]) {
      for (const { symbol, side } of open) {
        const coin = this.coins.find((one) => `${one}-PERP` === symbol)!;
        const against = ((side === 'long' ? -1 : 1) * share * Number(stop)) / 100;
        await this.priceOf(coin, (from.get(coin)! * (1 + against)) / this.marks.get(coin)! - 1);
        // The rule about what the exchange closes by force looks at what was open the time before.
        await this.judge.stands();
      }
      await this.tick();
      if (r.is(0.3)) await this.pass(r.one([MINUTE, 3 * 60 * MINUTE])!);
    }
    if (r.is(0.5)) await this.quiet();
  }

  /** What a copy holds becomes worth far more than its money. A bad day of funding would cost too much of that, so it holds less. */
  private async risesALot() {
    const { r } = this;
    const run = await this.startWhole({
      ...ROOMY,
      source: 'trader',
      stopPercent: '50',
      limits: { ...ROOMY.limits, dailyLoss: '500', totalLoss: '500' },
    });
    if (run.key === null || run.over !== null) return;
    const { place } = (await this.judge.stored()).find((one) => one.run_id === run.asked.runId)!;
    const coin = r.one(this.coins.filter((one) => !this.judge.notCopied.has(`${one}-PERP`)));
    if (!coin) return;
    this.theyHold(run, coin, { dollars: 985, lasts: 10 * MINUTE });
    await this.tick(2);
    const { booked, worthNow } = await this.judge.moneyOn(place);
    const times = worthNow === ZERO ? Infinity : (r.one([2.6, 3])! * Number(formatAmount(booked))) / Number(formatAmount(worthNow));
    // The coin can stand high already when this begins. A price beyond the highest there is would never come.
    const most = this.marks.get(coin)! * times;
    if (!(most <= PRICES[coin] * 7)) return;
    this.highest = 7;
    this.count('worth too much');
    while (this.marks.get(coin)! < most) {
      await this.priceOf(coin, 0.1);
      if (r.is(0.3)) await this.tick();
    }
    await this.quiet(true);
  }

  /** They leave one coin for another while a copy is about to follow them into the first. Only one of the two orders is ever on its way. */
  private async changesTheirMind() {
    const { r } = this;
    const run = await this.startWhole({ ...ROOMY, source: 'trader', stopPercent: '10' });
    if (run.key === null || run.over !== null) return;
    const [first, second] = r.is(0.5) ? this.coins : this.coins.toReversed();
    this.theyHold(run, first!, { dollars: 300, lasts: 10 * MINUTE });
    const isHeld = await this.meanwhileHeld(
      (on) => this.looksIn(on),
      async () => {
        this.theyHold(run, first!, { dollars: 0 });
        this.theyHold(run, second!, { dollars: r.one([-300, 300])!, lasts: 10 * MINUTE });
        this.nextLate = 'opening';
        await this.tick();
        this.nextLate = null;
      },
      { admits: 0.8, only: run },
    );
    if (isHeld && this.late.some(({ prepared }) => openingOf(prepared)?.run === run.asked.runId)) this.count('two orders at once');
    await this.quiet();
  }

  /** The order of a copy is on its way for longer than a trade of theirs may be copied. */
  private async comesTooLate() {
    const { r } = this;
    const run = await this.startWhole({ ...ROOMY, source: 'trader', stopPercent: '10' });
    if (run.key === null || run.over !== null) return;
    const lasts = r.whole(10, 90) * SECOND;
    this.nextLate = 'opening';
    this.theyHold(run, r.one(this.coins)!, { dollars: r.one([-300, 300])!, lasts });
    await this.tick(2);
    this.nextLate = null;
    const late = this.late.find(({ prepared }) => openingOf(prepared)?.run === run.asked.runId)?.prepared;
    if (!late) return;
    this.count('a copy comes too late');
    await this.pass(lasts + r.whole(0, 5) * SECOND);
    await this.arrive(late);
    await this.quiet();
  }

  /** While a copy trades on an account nobody else does, and nobody moves its money. Once it is over and holds nothing, all of it is theirs again. */
  private async handsOffACopy() {
    const { r } = this;
    const run = await this.holder('trader');
    if (!run) return;
    const { place } = (await this.judge.stored()).find((one) => one.run_id === run.asked.runId)!;
    const order = () => ({ ...this.w.byHand(r.one(['buy', 'sell'] as const)!, '0.001'), clientOrderKey: `test:order:${r.id()}` });
    const alone = { kind: 'update_leverage' as const, symbol: 'BTC-PERP', leverageBps: 100_000, marginMode: 'isolated' as const };
    const tries = [
      () => this.movesByHand(place),
      () => this.byTheirHand('an order', alone, place),
      () => this.byTheirHand('an order', order(), place),
    ];
    for (let times = r.whole(2, 4); times > 0; times -= 1) await r.one(tries)!();
    if (r.is(0.4)) {
      this.nextLate = 'opening';
      await this.hears(run, r.one(['long', 'short'] as const)!);
      await this.tick(2);
      this.nextLate = null;
    }
    await this.stop(run, r.one(['close', 'keep'] as const)!);
    await r.one(tries)!();
    await this.quiet(true);
    if ((await this.holds(run)) || (await this.judge.copyOn(place)) !== null) return;
    if (await this.movesByHand(place)) this.count('theirs again');
    else this.must(this.isShaky, `nothing of ${short(run.asked.runId)} is left, and its person can't use the account`);
  }

  /** Their last copy is over and left something open. Until that is gone nobody follows the same trader anew, or both would hold the same. */
  private async followsAgainWhileItHolds() {
    const { r } = this;
    const run = await this.holder('trader');
    if (!run?.follows) return;
    const { runId, followId } = run.asked;
    if (r.is(0.4)) {
      await this.takesPermissionAway((await this.judge.stored()).find((one) => one.run_id === runId)!.place);
      await this.stop(run, 'close');
    } else await this.stop(run, 'keep');
    await this.tick(r.whole(0, 2));
    const same = { ...ROOMY, source: 'trader' as const, sameAs: followId };
    if (await this.holds(run)) this.count('follows again: it still holds');
    await this.startWhole(same);
    await this.judge.stands();
    const { caller } = this;
    for (let tries = 0; tries < 4 && (await this.holds(run)); tries += 1) {
      const answer = await this.asks(`close ${short(runId)} themselves`, () => caller.bringBack({ runId, closes: true }));
      if (!('no' in answer) && answer.is.sign) await this.sendsHome({ runId, sign: answer.is.sign });
      await this.pass(20 * SECOND);
      await this.tick();
    }
    if ((await this.holds(run)) || this.isFrozen || this.hasDied || (await this.judge.isStillThere(run.follows.shown.trader))) return;
    const last = await this.startWhole(same);
    const stands = (await this.judge.stored()).some((one) => one.run_id === last.asked.runId);
    this.must(this.isShaky || stands, `${short(runId)} holds nothing any more, and nobody can follow its trader`);
    if (stands) this.count('follows again: it held something');
  }

  /** Everything answers and the traders do nothing new: then a copy holds their part, or less of it with a reason that its person can read. */
  private async holdTheirPart() {
    if (this.hasDied || this.isFrozen || !this.runs.some(({ follows, over }) => follows && over === null)) return;
    const { trouble, isUp } = this;
    [this.trouble, this.isUp] = [0, true];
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
      const says = mine?.asked.followId ? this.judge.newestOf(mine.asked.followId) : undefined;
      if (one.state !== 'running' || one.permission?.isOver || !says) continue;
      this.count('held to their part');
      this.must(says.over === null, `${short(one.runId)} still runs, and the trader is over`);
      const open = await this.judge.open(one.account);
      const noted = JSON.stringify((await this.callerOn(this.w.first).result({ runId: one.runId })).copied ?? null);
      for (const coin of this.coins) {
        const held = open.find(({ symbol }) => symbol === `${coin}-PERP`);
        const has = held ? (held.side === 'long' ? held.size : sub(ZERO, held.size)) : ZERO;
        const want = says.wants.find(({ symbol }) => symbol === coin);
        const should = want?.size ?? ZERO;
        if (has === should) continue;
        const words = `${short(one.runId)} holds ${formatAmount(has)} ${coin}, their part is ${formatAmount(should)}`;
        this.must(has === ZERO || isNegative(has) === isNegative(should), `${words}: the other way round`);
        this.must(noted.includes(`"${want?.id}"`), `${words}, and nobody says why`);
        // Too little to take off for the exchange is all that may stay above their part.
        const above = sub(sizeOf(has), sizeOf(should));
        if (compare(above, ZERO) > 0)
          this.must(compare(mul(above, a(String(this.marks.get(coin)!))), a('10')) < 0, `${words}: more than they have`);
      }
    }
    [this.trouble, this.isUp] = [trouble, isUp];
  }

  /** Whatever one process does, it can take long with it. */
  private async heldUp() {
    const { r } = this;
    const run = r.one(this.runs) ?? (await this.startWhole());
    const held = r.one([
      (on: Process) => this.looksIn(on),
      (on: Process) => this.looksIn(on),
      () => this.goOn(run, false),
      () => this.renews(run),
      () => this.stop(run, 'close'),
      () => this.stopAll('close'),
      () => this.back(run),
      () => this.limits(run),
    ])!;
    await this.meanwhileHeld(held, async () => {
      for (let times = r.whole(1, 3); times > 0; times -= 1) await this.does();
    });
  }

  /** Nothing is in anybody's way for a few looks: whatever had to happen has happened by then. */
  private async quiet(isLong = false) {
    if (this.hasDied || this.isFrozen) return;
    this.say(isLong ? 'some quiet minutes' : 'a quiet moment');
    this.count('quiet');
    const { trouble, isUp } = this;
    [this.trouble, this.isUp] = [0, true];
    const since = this.w.now().getTime();
    for (const ms of isLong ? [3 * MINUTE, 3 * MINUTE, 3 * MINUTE, 61 * SECOND] : [2 * SECOND, 61 * SECOND, 61 * SECOND]) {
      await this.pass(ms);
      await this.tick();
    }
    // One look answers one word, and closing takes a second one.
    for (let words = await this.judge.waiting(); words > 0; words -= 1) {
      await this.pass(4 * SECOND);
      await this.tick(2);
    }
    // What an order cost is seen by the look after it, and only that one can end an idea for it.
    for (let more = 0; more < 3 && (await this.judge.hasJustSent()); more += 1) {
      await this.pass(4 * SECOND);
      await this.tick();
    }
    await this.judge.settled(since, { isLong });
    [this.trouble, this.isUp] = [trouble, isUp];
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
      this.on = this.process({ death: this.death });
    }
    const together = this.isBusy ? r.whole(2, 3) : 1;
    if (this.isBusy) this.say('   (at the same moment)');
    const scene = !this.isBusy && r.is(0.3) ? this.nextScene() : null;
    if (scene) {
      // Mostly without a fault, or it wouldn't come to what it is about.
      this.trouble = r.one([0, 0, 0, this.trouble])!;
      this.isUp ||= r.is(0.8);
      await scene().catch((error: unknown) => this.broke(error));
    } else await Promise.all(Array.from({ length: together }, () => this.does().catch((error: unknown) => this.broke(error))));
    // The traders and the markets don't wait for what this person does.
    for (const run of this.runs)
      if (run.follows && run.key !== null && run.over === null && r.is(0.3)) this.theyTrade(run, run.follows.trader);
    if (this.traders.size > 0 && r.is(0.2)) await this.priceOf(r.one(this.coins)!, (r.next() - 0.5) * r.one([0.01, 0.04, 0.12])!);
    if (r.is(0.7)) await this.pass(r.whole(0, 4) * SECOND);
    if (r.is(0.7)) await this.tick().catch((error: unknown) => this.broke(error));
    if (dies || r.is(0.05)) {
      this.say('a new process');
      this.on = this.process();
      this.death = null;
      this.hasDied = false;
    }
    this.isUp = true;
    this.isBusy = false;
    this.isAway = false;
    this.isPriceLost = null;
    this.isLabDown = false;
    if (r.is(0.15)) await this.quiet();
    await this.judged();
  }
  private broke(error: unknown) {
    const words = error instanceof Error ? error.message : String(error);
    if (!this.hasDied && !words.includes('TEST')) throw error;
    this.say(`   ${words}`);
  }

  // The judge

  private async judged() {
    await this.handsOff();
    const places = await this.judge.places();
    await this.judge.stands();
    await this.moneyIsWhole(places);
    const { runs } = await this.callerOn(this.w.first).list({});
    for (const one of runs) this.seen(one);
    for (const place of places)
      await this.saysWhatStands(
        place,
        runs.filter((one) => one.account === place),
      );
    if (this.r.is(0.15)) await this.openPages([this.r.one(this.runs)]);
    if (this.r.is(0.3)) await this.namesWhatIsLeft();
    expect(this.judge.wrong).toEqual([]);
  }

  /** They open the page of some of them: what it began with, what it traded and what it made. */
  private async openPages(which: readonly (MyRun | undefined)[]) {
    const { caller } = this;
    for (const mine of which) {
      if (!mine?.began) continue;
      const { runId } = mine.asked;
      const answer = await this.asks(`open the page of ${short(runId)}`, () => caller.result({ runId }));
      if ('no' in answer || this.isBusy) continue;
      const place = (await this.judge.stored()).find((one) => one.run_id === runId)!.place;
      const next = this.runs.filter(({ asked, began }) => asked.runId !== runId && began && began.at > mine.began!.at);
      const stored = await this.judge.stored();
      const after = next
        .filter(({ asked }) => stored.some((one) => one.run_id === asked.runId && one.place === place))
        .toSorted((x, y) => x.began!.at - y.began!.at)[0];
      const { money, net, unexplained } = answer.is;
      const made = sub(after?.began?.made ?? (await this.judge.made(place)), mine.began.made);
      this.must(near(a(net), made), `${short(runId)} made ${formatAmount(made)}, and its page says ${net}`);
      this.must(near(a(unexplained ?? '0'), ZERO), `the trades of ${short(runId)} leave ${unexplained} of its result without a word`);
      if (mine.stood !== null && !this.byHand.has(place))
        this.must(near(a(money), mine.stood), `${short(runId)} began with ${formatAmount(mine.stood)}, and its page says ${money}`);
      if (after) this.judge.staysSo(runId, 'what its page says', `${money} and ${net}`);
    }
  }
  /** Everybody looks at everything twice, each time in another order, and all of it adds up to what the exchange says. */
  private async addsUp() {
    const caller = this.callerOn(this.w.first);
    for (const _time of [1, 2]) {
      const order = this.runs.map((run) => ({ run, at: this.r.next() })).toSorted((x, y) => x.at - y.at);
      const said = new Map<string, { run: string; made: Amount }[]>();
      for (const { run } of order) {
        if (this.r.is(0.5)) await this.openPages([run]);
        const one = await caller.get({ runId: run.asked.runId }).catch(() => null);
        if (!one) continue;
        said.set(one.account, [...(said.get(one.account) ?? []), { run: one.runId, made: a(one.madeInAll ?? '0') }]);
        await this.openPages([run]);
      }
      for (const [place, all] of said) await this.judge.parts(place, all);
    }
  }

  /**
   * What somebody signed for a start that ended before it traded: on its way, or there since. They are told of all of it, by what the exchange lists and
   * not by what our service has written down.
   */
  private async namesWhatIsLeft() {
    if (this.isBusy) return;
    const { runs } = await this.callerOn(this.w.first).now({});
    const stored = await this.judge.stored();
    const isOver = (one: (typeof stored)[number]) => ['ended', 'abandoned'].includes(one.state) && one.started_at === null;
    const signedFor = (id: string, kind: string) =>
      [...this.signed.values()].filter((one) => one.intent.kind === kind && keyOf(one).startsWith('algo:') && keyOf(one).includes(id));
    const brought = new Set<string>();
    for (const one of stored.filter(isOver)) {
      const told = runs.find(({ runId }) => runId === one.run_id);
      const comes = this.late.some(
        ({ prepared }) => this.mayArrive(prepared) && keyOf(prepared).startsWith('algo:') && keyOf(prepared).includes(one.run_id),
      );
      if (comes) this.count('still arrives after it was taken back');
      if (comes) this.must(told?.isOnItsWay === true, `something for ${short(one.run_id)} still arrives, and nobody says so`);
      // A later run has the account for itself, and what lies there is that one's.
      if (stored.some((other) => other.place === one.place && !isOver(other) && other.created_at > one.created_at)) continue;
      const agents = (await this.exchange.agents({ ...this.w.main, subAccount: one.place })).value;
      const isListed = agents.some(({ address }) => address.toLowerCase() === one.agent_address);
      if (isListed) this.count('a permission stands after it was taken back');
      this.must(
        told?.left?.permission === null || (told?.left?.permission ?? false) === isListed,
        `the permission of ${short(one.run_id)} is ${isListed ? 'there' : 'gone'}, and said is ${told?.left?.permission}`,
      );
      for (const { nonce } of signedFor(one.run_id, 'sub_account_transfer'))
        if ((await this.exchange.transfer(this.w.main, nonce)).value !== null) brought.add(one.place);
    }
    for (const place of brought) {
      const equity = await this.judge.equity(place);
      // The exchange didn't answer, and that is what they are told.
      if (runs.some(({ runId, left }) => left?.money === null && stored.some((one) => one.run_id === runId && one.place === place)))
        continue;
      const told = runs.filter(
        ({ runId, left }) => a(left?.money ?? '0') !== ZERO && stored.some((one) => one.run_id === runId && one.place === place),
      );
      if (compare(equity, ZERO) > 0) this.count('money lies there after it was taken back');
      const said = told.map(({ left }) => left?.money).join();
      this.must(
        said === (compare(equity, ZERO) > 0 ? formatAmount(equity) : ''),
        `${place.slice(0, 6)} holds ${formatAmount(equity)}, and said is ${said}`,
      );
    }
  }

  /** Every dollar is somewhere, and each move that somebody signed was made at most once, and no other. */
  private async moneyIsWhole(places: readonly string[]) {
    const { main } = this.w;
    const sums = new Map<string, Amount>();
    let all = ZERO;
    for (const prepared of this.signed.values()) {
      const { intent, nonce } = prepared;
      if (intent.kind !== 'sub_account_transfer' || (await this.exchange.transfer(main, nonce)).value === null) continue;
      const place = intent.subAccount.toLowerCase();
      const into = intent.direction === 'into_sub_account' ? intent.amount : sub(ZERO, intent.amount);
      sums.set(place, add(sums.get(place) ?? ZERO, into));
      all = add(all, into);
    }
    for (const place of places) {
      const moved = await this.judge.moved(place);
      this.must(
        moved === (sums.get(place) ?? ZERO),
        `${place.slice(0, 6)} was given ${formatAmount(moved)}, signed was ${formatAmount(sums.get(place) ?? ZERO)}`,
      );
    }
    this.must(add(await this.judge.moved(null), all) === ZERO, 'money left the main account that did not arrive');
  }

  private async saysWhatStands(place: string, said: readonly RunSeen[]) {
    const { positions, stops, equity } = await this.w.look(place);
    const holders = await this.judge.holders(place);
    this.must(holders.length <= 1, `${holders.map(short).join(' and ')} have the same account`);
    const agents = (await this.w.venue.agents({ ...this.w.main, subAccount: place })).value;
    this.must(agents.length <= 1, `${place.slice(0, 6)} has ${agents.length} permissions at the exchange`);
    const all = await this.judge.open(place);
    for (const id of this.jumped)
      if (id.startsWith(`${place} `) && !all.some(({ symbol }) => id === `${place} ${symbol}`)) this.jumped.delete(id);
    if (said.some(({ source }) => source === 'trader')) {
      // A copy adds to what it holds, and each part has its own stop. Together they close all of it.
      const orders = (await this.w.venue.openOrders({ ...this.w.main, subAccount: place })).value;
      for (const { symbol, side, size } of all) {
        if (this.jumped.has(`${place} ${symbol}`) || this.traded.has(`${place} ${symbol}`)) continue;
        const closing = orders.filter((one) => one.symbol === symbol && one.trigger && one.side === (side === 'long' ? 'sell' : 'buy'));
        const closed = closing.reduce((sum, one) => add(sum, one.remaining), ZERO);
        this.must(
          compare(closed, size) >= 0,
          `${side} ${formatAmount(size)} ${symbol} on ${place.slice(0, 6)} has stops for ${formatAmount(closed)}`,
        );
      }
    } else
      for (const one of this.jumped.has(`${place} BTC-PERP`) ? [] : positions)
        this.must(
          stops.some((stop) => stop.side !== (one.side === 'long' ? 'buy' : 'sell') && stop.size === one.size),
          `${one.side} ${one.size} on ${place.slice(0, 6)} has no whole stop`,
        );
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
        const [total, today] = [sub(await this.judge.made(place), mine.began.made), await this.judge.todayOf(one.runId, place)];
        this.must(near(a(one.made.total), total), `${short(one.runId)} made ${formatAmount(total)}, and says ${one.made.total}`);
        if (!this.hasOldDay(one) && this.judge.knowsDay)
          this.must(near(a(one.made.today), today), `${short(one.runId)} made ${formatAmount(today)} today, and says ${one.made.today}`);
      }
      const after = said.flatMap(({ runId }) =>
        this.runs.filter(({ asked, began }) => asked.runId === runId && began && began.at > mine.began!.at),
      );
      const next = after.toSorted((x, y) => x.began!.at - y.began!.at)[0];
      const inAll = sub(next?.began?.made ?? (await this.judge.made(place)), mine.began.made);
      this.must(near(a(one.madeInAll ?? '0'), inAll), `${short(one.runId)} made ${formatAmount(inAll)} in all, and says ${one.madeInAll}`);
    }
  }
  private hasOldDay({ made }: RunSeen): boolean {
    return made !== null && made !== undefined && Date.parse(made.asOf) < dayOf(this.w.now().getTime());
  }

  // The whole of it

  async go() {
    // Some stories go without a fault, or an ordinary one would be seen too rarely.
    const trouble = this.r.one([0, 0.1, 0.3, 0.5])!;
    this.say(`from ${this.w.now().toISOString()}, ${trouble * 100}% of what is sent goes wrong`);
    for (let step = 0; step < STEPS; step += 1) {
      this.trouble = trouble;
      await this.step();
    }
    await this.ends();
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
    this.on = this.process();
    this.death = null;
    while (this.late.length > 0) {
      if (r.is(0.5)) await this.arrive();
      else this.say(`never arrives: ${keyOf(this.late.pop()!.prepared)}`);
    }
    await this.judged();
    if (r.is(0.5)) await this.goesOn();
    await this.judged();
    await this.holdTheirPart();
    await this.judged();
    let isDone = false;
    for (let look = 0; look < 12 && !isDone; look += 1) {
      const { is } = (await this.asks('stop everything, close', () => this.caller.stopEverything({ positions: 'close' }))) as { is: Now };
      // What only its person can close is closed below, by their own hand. Until then nobody may say "off".
      const isTheirs = is.runs.some((one) => one.needsThem);
      this.must(!(isTheirs && is.isOff), 'it is said to be off, and something is left for its person to close');
      // What was signed for a start that is over can still arrive until its signature runs out, and it is named for as long.
      const arrives = is.runs.filter((one) => one.left?.arrives);
      const isNothingElse = is.runs.every((one) => !one.trades || arrives.includes(one));
      isDone = (is.isOff || ((isTheirs || arrives.length > 0) && isNothingElse)) && is.runs.every((one) => !one.isClosing);
      await this.tick(2);
      await this.pass(look < 6 ? 15 * SECOND : 10 * MINUTE);
      await this.judged();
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
        const isFree = tries > 0 && (await this.judge.isFree(run.asked.runId));
        const isShut = () => this.must(!isFree, `nothing is on its way, and the money of ${short(run.asked.runId)} can't come home`);
        if ('no' in answer) {
          isShut();
          await this.pass(tries === 0 ? 2 * MINUTE : DAY);
          await this.tick(2);
        } else {
          if (!(await this.sendsHome({ runId: run.asked.runId, sign: answer.is.sign! }))) isShut();
          // A process that ended while it sent this keeps its place for a minute.
          if (this.log.at(-1)?.includes(NOT_YET)) await this.pass(2 * MINUTE);
        }
      }
    }
    await this.pass(2 * MINUTE);
    await this.tick(2);
    const said = async () => this.callerOn(this.w.first).now({});
    for (let days = 0; days < 3 && (await said()).runs.some((one) => one.left?.arrives); days += 1) await this.pass(DAY);
    this.must((await said()).isOff, 'everything is closed and came home, and it is not said to be off');
    for (const one of (await this.callerOn(this.w.first).list({})).runs) {
      this.count(`over: ${one.ended?.why}`);
      for (const { outcome } of one.signals) {
        this.must(outcome !== null, `${short(one.runId)} is over and does not say what became of a signal`);
        this.count(`signal: ${outcome?.replace(/[0-9.]+/g, '#').slice(0, 80)}`);
      }
    }
    for (const place of await this.judge.places()) {
      if (this.runs.length === 0) break;
      const { positions, equity } = await this.w.look(place);
      this.must(positions.length === 0, `something is still open on ${place.slice(0, 6)}`);
      const isTheirs = (await this.callerOn(this.w.first).list({})).runs.some((one) => one.account === place);
      if (isTheirs) this.must(compare(equity, DUST) < 0, `${formatAmount(equity)} is still on ${place.slice(0, 6)}`);
    }
    await this.addsUp();
    await this.judged();
  }
}

/** What a start sends. For a trader that is only whom, and the yes to their terms. */
const inputOf = ({ asked: { followId, sameAs: _sameAs, source, ...asked }, yes }: MyRun): Input =>
  source === 'trader'
    ? { runId: asked.runId, owner: asked.owner, name: asked.name, source, followId: followId!, yes }
    : { ...asked, source };
const near = (one: Amount, other: Amount): boolean => compare(sub(one, other), a('0.01')) <= 0 && compare(sub(other, one), a('0.01')) <= 0;
const isMoveOf = ({ intent }: PreparedVenueAction, account: string): boolean =>
  intent.kind === 'sub_account_transfer' && intent.subAccount.toLowerCase() === account.toLowerCase();

let db: TestDatabase;
beforeAll(async () => {
  db = await createTradeDatabase();
}, 120_000);
afterAll(async () => db?.drop(), 30_000);

/** A story takes seconds. One that isn't over after this long waits for something that never comes, and that is a fault like any other. */
const ENDS_WITHIN_MS = 5 * MINUTE;
async function endsInTime(story: Story, work: Promise<void>): Promise<void> {
  let isOver = false;
  const over = work.finally(() => (isOver = true));
  over.catch(() => undefined);
  const why = () => `it never ended. The last thing it told: ${story.log.at(-1)?.trim()}`;
  await vi.waitFor(() => expect(isOver, why()).toBe(true), { timeout: ENDS_WITHIN_MS, interval: 20 });
  await over;
}

/** One story, and with its fault everything that led to it. */
async function tell(seed: number): Promise<ReadonlyMap<string, number>> {
  const story = new Story(db.sql, numbers(seed), seed, aloneIn(seed), besideIn(seed));
  try {
    await endsInTime(story, story.go());
    if (process.env.TELL_ALL) appendFileSync(process.env.TELL_ALL, `seed ${seed}\n${story.log.join('\n')}\n\n`);
    return story.did;
  } catch (error) {
    const why =
      story.judge.wrong.length > 0 ? story.judge.wrong.join('\n') : error instanceof Error ? (error.stack ?? error.message) : String(error);
    throw new Error(`seed ${seed}: ${why}\n\n${story.log.join('\n')}\n\n${await story.stored()}`, { cause: error });
  } finally {
    story.close();
  }
}

it(
  `${RUNS} random stories of ideas that trade by themselves, from seed ${SEEDS[0]}`,
  async () => {
    const did = new Map<string, number>();
    const failed: string[] = [];
    const [from, most] = [Date.now(), Number(process.env.MOST_MS ?? Infinity)];
    let told = 0;
    // Stories in which nothing trades and no money moves prove nothing. A few stories can by chance hold too little of one thing: then more are told.
    const tooRare = () =>
      ['running', 'opened', 'copied', 'sub_account_transfer', 'said off'].filter(
        (what) => (did.get(what) ?? 0) <= Math.min(told, RUNS) / 5,
      );
    const more = () => told < RUNS || (told >= 20 && tooRare().length > 0);
    for (const seed of SEEDS) {
      if (!more() || Date.now() - from >= most) break;
      told += 1;
      try {
        for (const [what, times] of await tell(seed)) did.set(what, (did.get(what) ?? 0) + times);
      } catch (error) {
        if (!process.env.GO_ON || failed.length > 20) throw error;
        failed.push(error instanceof Error ? error.message : String(error));
      }
    }
    if (process.env.RUNS_LOG)
      appendFileSync(
        process.env.RUNS_LOG,
        `${JSON.stringify({ stories: told, seed: SEEDS[0], failed: failed.length, did: Object.fromEntries(did) })}\n${failed.join('\n\n')}`,
      );
    expect(failed).toEqual([]);
    if (told >= 20) expect(tooRare(), JSON.stringify(Object.fromEntries(did))).toEqual([]);
  },
  Math.min(RUNS, 100_000) * 60_000,
);
