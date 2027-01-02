import { logLine } from '@intafaced/feature-kit';
import type { Principal } from '@intafaced/auth';
import {
  add,
  compare,
  div,
  formatAmount,
  isNegative,
  max,
  min,
  mul,
  parseAmount,
  sub,
  ZERO,
  type Amount,
} from '@intafaced/ledger-client/money';
import {
  AgentCapError,
  RUN_ENTRY_BPS,
  VenueRefusalError,
  type PlaceUserOrderIntent,
  type PlaceUserOrdersIntent,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueMarket,
  VENUE_ORDER_FINAL,
  venueClientOrderId,
  type UserVenuePosition,
  type VenueBook,
  type VenueSignature,
} from '@intafaced/venue-contracts';
import { strategySwitch as switchOf } from '../../venue/by-itself.js';
import { stopWorstPrice } from '../../venue/close-slippage.js';
import { DayCounter, DayStartUnread, DayUnreadError, startOfUtcDay } from '../../venue/daily-loss.js';
import { inForce } from '../../venue/daily-loss-limit.js';
import type { DailyLossLimitStore, DailyLossRecord } from '../../venue/daily-loss-limit-store.js';
import { UserVenueDoorError, type UserVenueDoor } from '../../venue/user-venue-door.js';
import { inExitLane, inOrderLane } from '../../venue/venue-lane.js';
import { wholeList } from '../../venue/whole-list.js';
import { venueBoundPrice } from '../../venue/venue-price.js';
import type { AskLab } from './lab-wants.js';
import { copyMoney, freeIn, takesOf } from './copy-money.js';
import { ends } from './run-ends.js';
import { leverageOf, setAsideFor, standsAlone } from './stands-alone.js';
import {
  dollars,
  largestThat,
  lossAtStop,
  openingRefusal,
  roomLeft,
  type Exposure,
  type LimitRefusal,
  type Reserved,
} from './run-limits.js';
import {
  signalOrderKey,
  type IdeaTerms,
  type Look,
  type NewOrder,
  type OrdersSeen,
  type PersonKey,
  type RunKey,
  type RunSignal,
  type SignalOrder,
  type SameRun,
  type SignalStore,
  type SignalTerms,
  type TraderTerms,
} from './signal-store.js';
import { TraderCopy, type CopyHands } from './trader-copy.js';
import type { TellEnded } from './trader-ended.js';
import type { AskTrader } from './trader-wants.js';
import { holdsPermission, PERMISSION_RENEWED } from './run-permission.js';
import type { LiveRunEndReason, LiveRunRecord, LiveRunStore } from './store.js';
import { UNREAD_WORDS } from './trader-runs.js';
import {
  accountNow,
  accountStands,
  isExplained,
  madeSinceOpened,
  sinceOpened,
  movedAgainst,
  openPosition,
  Unreadable,
  wholeDay,
  withDay,
  type AccountNow,
  type AccountStands,
  type OpenPosition,
} from './whole-day.js';

/** So far from the middle an opening may fill. A trade that costs more than this to get into isn't the one that was tested. */
const ENTRY_BPS = RUN_ENTRY_BPS;
/** An entry is only good right after its candle. An exit is good at any time. */
const ENTRY_LASTS_MS = 60_000;
/** An order that isn't signed after this long belongs to a process that is gone. The door frees its market after 15 seconds. */
const UNSENT_MS = 20_000;
/** Nobody ran it for this long, so it doesn't pick up where it was: what it holds is closed. */
const AWAY_MS = 24 * 60 * 60 * 1000;
/** Each look asks the exchange once for every copy that was ended and still holds something. */
const GIVES_BACK_MS = 60_000;
/** A strategy that says nothing for three candles, and for this long at least, no longer watches its position. */
const [SILENT_CANDLES, SILENT_MS] = [3, 15 * 60_000];
/** Its strategy could not be asked for so long: that is no silence of its own. A single look that fails is too short to count. */
const UNSEEN_MS = 60_000;
/** A price older than this decides nothing: the exchange stopped telling it. */
const PRICE_LASTS_MS = 15_000;
/** A price from later than now by more than this: the exchange's clock and ours are apart, so nobody knows how old it is. */
const PRICE_AHEAD_MS = 3_000;
/** Between two tries to close something that the exchange refuses. */
const [FIRST_PAUSE_MS, LONGEST_PAUSE_MS] = [1_000, 60_000];
/** How often the whole of a person is looked at while no order asks for it, and once half of their own limit is lost. */
const [PERSON_EVERY_MS, PERSON_NEAR_MS] = [30_000, 3_000];
/** Between two questions about the same candle. */
const ASK_AGAIN_MS = 3_000;
/** The lab knows this many candles back, and what was held before those changes nothing any more. */
const CANDLES_KNOWN = 5_000;
const READS = 3;
/** How long a daily limit may have nothing to look at while something is open. */
const BLIND_MS = 5 * 60_000;
/** The exchange can forget an order, never one of the last hour. */
const TOLD_MS = 60 * 60_000;
/** How far its clock may be from ours where trades are asked for by their time. */
const CLOCKS_APART_MS = 60_000;
const HUNDRED = parseAmount('100');
const TWO = parseAmount('2');

/** What a run may use of the service: the person it acts for, and the key of its own account. */
export interface RunHands {
  readonly principal: Principal;
  /** False: whoever watches over it holds it back. It closes, and opens nothing. */
  readonly mayOpen: boolean;
  readonly sign: (prepared: PreparedVenueAction) => Promise<VenueSignature>;
}

export interface SignalRunsDeps {
  readonly door: UserVenueDoor;
  readonly runs: LiveRunStore;
  readonly store: SignalStore;
  readonly personLimits: Pick<DailyLossLimitStore, 'get' | 'noteReached'>;
  readonly asset: string;
  readonly worstPriceBps: Amount | null;
  readonly closeSlippageBps: number | null;
  /** The largest order any strategy may send here, whatever its person allows. Null: the owner published none, and nothing starts. */
  readonly largestOrder: Amount | null;
  /** Asks what a tested strategy wants after a closed candle. Null or left out: there is no lab, and such a run opens nothing. */
  readonly asks?: AskLab | null;
  /** Asks svc-follow what the follower of a trader should hold. Null or left out: nobody can be followed here. */
  readonly asksTrader?: AskTrader | null;
  /** Says to svc-follow that a copy is over for good, so that others can be given its place. Null or left out: nobody can be followed here. */
  readonly tellsEnded?: TellEnded | null;
  readonly now: () => Date;
  readonly days?: DayCounter;
  /** False: `TRADE_STRATEGY_RUNS` is off. None starts and none opens anything; what runs is still watched, closed, and its money comes home. */
  readonly isOn: boolean;
}

/** A position of a run. `stop`: the order at the exchange that closes all of it, and about what that costs from here. Null: nothing protects it. */
export interface Held {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly stop: { readonly at: Amount; readonly loss: Amount } | null;
}

/** Something to open, whoever wants it. `dollars`: just so much. `size`: that many, or less where a limit leaves less room. */
/** Below zero: a short. Nothing there: zero. */
const sizeHeld = (one: UserVenuePosition | undefined): Amount => (!one ? ZERO : one.side === 'long' ? one.size : sub(ZERO, one.size));
interface Wish {
  readonly actionKey: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly of: { readonly dollars: Amount } | { readonly size: Amount };
  readonly stopPercent: Amount;
  /** How much the run may hold in this market, against the smaller of the money that was named and what its account is worth. Null: as much as it may hold in all. */
  readonly inMarket: { readonly part: Amount; readonly of: Amount } | null;
  /** What an idea said, so that the price it was judged by is noted with it. Null: it comes from no signal. */
  readonly signal: { readonly terms: IdeaTerms; readonly signal: RunSignal } | null;
  /** Why it is too late for it by now. Null: it isn't. */
  readonly late: () => string | null;
  /** From then on the exchange itself refuses it. */
  readonly until: Date;
  /** What the run held in this market when this was decided, below zero for a short. Anything else by now means that another process was there first. */
  readonly from: Amount;
}
type Opened =
  | { readonly is: 'opened'; readonly cut: string | null }
  /** `reached`: the limit that is used up by it: one such order alone would have fitted. */
  | { readonly is: 'not'; readonly why: string; readonly reached: LiveRunEndReason | null }
  | { readonly is: 'unsure' };
type Sent =
  | { readonly is: 'accepted'; /** The exchange didn't take everything that was sent together with it. */ readonly isPart: boolean }
  | { readonly is: 'unknown' }
  | { readonly is: 'refused'; readonly why: string };

const hasNoDay = ({ source }: Pick<SignalTerms, 'source'>): boolean => source === 'trader';
const LIMIT_REACHED: Partial<Record<LimitRefusal['limit'], LiveRunEndReason>> = { daily_loss: 'daily_loss', total_loss: 'total_loss' };
export const ENDED_BECAUSE: Record<LiveRunEndReason, string> = {
  user_stop: 'You stopped it.',
  liquidated: 'You closed it.',
  attempts_exhausted: 'It stopped after too many restarts.',
  account_frozen: 'You froze your account.',
  // Also said when one more trade would fit into the limit, but not into what is left of it.
  daily_loss: 'Its daily loss limit was reached, or its next trade could have exceeded it.',
  total_loss: 'Its total loss limit was reached, or its next trade could have exceeded it.',
  person_daily_loss: 'You reached your daily loss limit, so all automated trading stopped.',
  unprotected: 'Its position had no stop loss, so it was closed.',
  strategy_failed: 'It stopped responding.',
  day_unread: 'Today’s result couldn’t be read for several minutes, so the daily loss limit couldn’t be checked.',
  end_time: 'It reached the end time you set.',
  service_away: 'It couldn’t run for a day, or its account no longer exists.',
  trader_over: 'This trader can no longer be copied.',
  trader_unread: UNREAD_WORDS,
};

/** Only words that are meant for a person reach them. Anything else is for whoever runs the service. */
const messageOf = (error: unknown): string => {
  if (error instanceof VenueRefusalError) return error.refusal.detail;
  const isForThem = [Unreadable, UserVenueDoorError, AgentCapError, DayUnreadError].some((kind) => error instanceof kind);
  if (isForThem && error instanceof Error) return error.message;
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(logLine({ level: 'warn', msg: 'trade.signal_run.failed', message }));
  return 'something could not be read just now';
};
const isGone = (error: unknown): boolean => error instanceof VenueRefusalError && error.refusal.code === 'unknown_sub_account';
const accountOf = (r: LiveRunRecord): UserVenueAccount & { readonly subAccount: string } => ({
  venueId: r.venueId,
  owner: r.owner,
  subAccount: r.subAccount,
});
const personOf = (r: LiveRunRecord): PersonKey => ({ userId: r.userId, venueId: r.venueId, owner: r.owner });
const lost = (made: Amount): Amount => (isNegative(made) ? sub(ZERO, made) : ZERO);

const endKey = (runId: string): string => `algo:liquidate:${runId}:close`;

/**
 * Runs that trade on signals: one wanted position for each closed candle. Everything they know stands in the database and at the exchange, so a
 * process can end anywhere and another one goes on. An opening leaves only through `SignalStore.admitOpening`, together with its stop.
 */
export class SignalRuns {
  private readonly days: DayCounter;
  /** The markets in which a run was seen without a whole stop on the last look. One look can fall between a stop and its trade. */
  private readonly bare = new Map<string, ReadonlySet<string>>();
  /** Since when a daily limit of a run has had nothing to look at, in a row. */
  private readonly blindSince = new Map<string, number>();
  private readonly personSeen = new Map<string, { readonly limit: Amount; readonly next: number }>();
  private readonly trouble = new Map<string, string>();
  /** When each run asked last, and whether its answer is still on its way. */
  private readonly asked = new Map<string, { readonly at: number; isOpen: boolean }>();
  private readonly unanswered = new Set<string>();
  private readonly copies: TraderCopy;
  private gaveBack = Number.NEGATIVE_INFINITY;
  /** The last look at each run in which its strategy could be asked. */
  private readonly couldAsk = new Map<string, number>();
  /**
   * Until when nobody had asked a run's strategy for longer than a moment. The first look here counts as one: how long nobody had asked before that,
   * only whoever looked then knew.
   */
  private readonly notAsked = new Map<string, number>();

  constructor(private readonly deps: SignalRunsDeps) {
    this.days = deps.days ?? new DayCounter();
    this.copies = new TraderCopy({ asks: deps.asksTrader ?? null, store: deps.store, now: deps.now });
  }

  get store(): SignalStore {
    return this.deps.store;
  }

  /** Up to when the trader of a copy is known here, and whether it would open something by that now. Null: nobody has answered this process yet. */
  sees(r: Pick<LiveRunRecord, 'runId'>): { readonly upTo: string; readonly opens: boolean } | null {
    return this.copies.sees(r);
  }

  get isOn(): boolean {
    return this.deps.isOn;
  }

  get largestOrder(): Amount | null {
    return this.deps.largestOrder;
  }

  /**
   * A stop is not a receipt for the closing order. Read the practice account again, including orders even if there is no position. `closing`: a position
   * stands there and is being closed. `unknown`: nobody can say, or nothing closes it by itself.
   */
  async exposureAtStop(userId: string, runId: string): Promise<'closed' | 'closing' | 'unknown'> {
    const run = await this.deps.runs.find(userId, runId);
    if (!run || run.state !== 'stopped' || !run.stoppedAt || !(await this.store.stillOwnsAccount(run))) return 'unknown';
    if ((await this.store.unsettled(run)).some((order) => !order.reduceOnly)) return 'unknown';
    const account = accountOf(run),
      venue = await this.deps.door.venue();
    const [orders, positions] = await Promise.all([wholeList(venue, account), venue.positions(account)]);
    const now = this.deps.now().getTime();
    for (const observation of [orders, positions]) {
      const at = (observation.reportedAt ?? observation.asOf).getTime();
      if (!Number.isFinite(at) || at < run.stoppedAt.getTime() || at > now || now - at > 5000) return 'unknown';
    }
    if (!(await this.store.stillOwnsAccount(run))) return 'unknown';
    const pending = await this.store.unsettled(run);
    if (pending.some((order) => !order.reduceOnly)) return 'unknown';
    if (positions.value.some((p) => compare(p.size, ZERO) !== 0)) {
      const [terms, latest] = await Promise.all([this.store.terms(run), this.deps.runs.find(userId, runId)]);
      return terms?.wantsFlat && latest && holdsPermission(latest, this.deps.now()) ? 'closing' : 'unknown';
    }
    // An order without an answer may still open something, and nobody knows yet whether it did.
    return orders.value.length || pending.length ? 'unknown' : 'closed';
  }

  /** One look at a run, and what follows from it. */
  async step(r: LiveRunRecord, hands: RunHands): Promise<void> {
    const terms = await this.store.terms(r);
    if (!terms) return;
    // Where the exchange has little room left, what closes has some that nothing else can use, and what opens goes before whatever only looks.
    if (r.state === 'stopped') return terms.wantsFlat ? inExitLane(() => this.finish(r, terms, hands)) : this.finish(r, terms, hands);
    const now = this.deps.now();
    if (terms.source !== 'trader' && terms.endsAt && now >= terms.endsAt) return void (await this.stop(r, 'end_time', true));
    if (now.getTime() - (r.heartbeatAt ?? r.startedAt ?? r.createdAt).getTime() > AWAY_MS)
      return void (await this.stop(r, 'service_away', true));
    let mayAsk = false;
    if (now.getTime() - (this.couldAsk.get(r.runId) ?? 0) > UNSEEN_MS) this.notAsked.set(r.runId, now.getTime());
    try {
      const venue = await this.deps.door.venue();
      const settled = await this.settledEarlier(r, hands);
      const { isSettled } = settled;
      const look = await this.lookAt(venue, r);
      const { open } = look;
      await this.deps.runs.beat(r.userId, r.runId, now, { ticks: r.strategyState.ticks + 1 });
      // It can neither open nor close. What is open keeps its stop, and whatever its limits say is done as soon as it has a permission again.
      if (!holdsPermission(r, now)) return void (await this.waitsForPermission(r, terms, { venue, look, hands }));
      // What closes goes on also while the figures of the day can't be read. What opens reads them itself, or doesn't open.
      const watched = await this.watch(r, terms, { venue, isSettled, began: now });
      mayAsk = isSettled;
      if (watched.ends) return void (await this.stop(r, watched.ends, true));
      if (isSettled && terms.source === 'trader') await this.copies.step(r, terms, this.copyHands(r, terms, { venue, hands }));
      else if (isSettled && terms.source !== 'trader') {
        // Before anything of this look trades, so that the answer is about what was held when the candle closed.
        await this.ask(r, terms, open);
        await this.follow(r, terms, { venue, look, hands });
      }
      const error = settled.error ?? watched.error;
      if (error !== null) throw error;
      this.trouble.delete(r.runId);
    } catch (error) {
      if (isGone(error)) return this.accountIsGone(r);
      await this.told(r, error);
    } finally {
      if (mayAsk) this.couldAsk.set(r.runId, now.getTime());
    }
  }

  /** An opening is answered. A way out isn't lost: it is done with the next permission, or by the stop at the exchange before that. */
  private async waitsForPermission(
    r: LiveRunRecord,
    terms: SignalTerms,
    at: { venue: UserVenue; look: Look; hands: RunHands },
  ): Promise<void> {
    // Of a trader nothing is asked meanwhile. What they opened is too old once it goes on, and what they closed is closed then.
    if (terms.source !== 'trader') {
      await this.store.turnAway(r, { at: this.deps.now(), outcome: 'not opened: its permission to trade has run out' });
      await this.follow(r, terms, at);
    } else await this.copies.rests(r);
    await this.toldOnce(
      r,
      'Its trading permission expired. It can’t open or close anything until you renew it. An open position keeps its stop loss.',
    );
  }

  /** It trades no more from this moment on. `closes`: what is open is closed as well, however long that takes. `words`: why, where somebody else knew. */
  async stop(
    r: LiveRunRecord,
    end: LiveRunEndReason | { readonly why: LiveRunEndReason; readonly words: string },
    closes: boolean,
  ): Promise<boolean> {
    const { why: reason, words } = typeof end === 'string' ? { why: end, words: ENDED_BECAUSE[end] } : end;
    const stopped = await ends(this.deps.door.byItself, r, () => this.store.stop(r, { reason, at: this.deps.now(), wantsFlat: closes }));
    if (stopped && words !== ENDED_BECAUSE[reason]) await this.store.noteEnd(r, words);
    if (stopped)
      await this.log(
        r,
        'stopped',
        `${words} ${closes ? 'Open positions are being closed.' : 'Open positions stay open, with their stop loss at the exchange.'}`,
      );
    return stopped;
  }

  /**
   * The run of the same test or trader that stands already (`SignalStore.ofSame`). A copy that is over keeps its trader until its account was seen empty,
   * and that is looked at here, when somebody wants to follow them again before `givePlacesBack` came round.
   */
  async sameAs(wish: Parameters<SignalStore['ofSame']>[0]): Promise<SameRun | null> {
    const same = await this.store.ofSame(wish);
    if (!same?.isOver || wish.source !== 'trader') return same;
    return (await this.letsGo({ userId: wish.userId, runId: same.runId })) ? this.store.ofSame(wish) : same;
  }
  /** Whether a copy that is over has nothing left that its trader could matter for. Then it keeps them no longer. */
  private async letsGo(key: RunKey): Promise<boolean> {
    const r = await this.deps.runs.find(key.userId, key.runId);
    if (!r || !(await this.store.isAtRest(r))) return false;
    // One that never began had nothing to open, and its account can have gone to somebody else's start.
    if (r.startedAt !== null && !(await this.isEmpty(r))) return false;
    return this.store.letTraderGo(r);
  }
  /**
   * Only so many traders can be followed at once, and a copy keeps its trader's place as long as it could go on. So it is said when one is over and its
   * account was seen empty, again and again until it was heard.
   */
  async givePlacesBack(): Promise<void> {
    const { tellsEnded } = this.deps;
    const now = this.deps.now().getTime();
    if (!tellsEnded || now - this.gaveBack < GIVES_BACK_MS) return;
    this.gaveBack = now;
    for (const { followId, keeps, ...key } of await this.store.endedCopies()) {
      try {
        if (keeps && !(await this.letsGo(key))) continue;
        if (await tellsEnded(followId)) await this.store.noteFollowTold(key, this.deps.now());
      } catch (error) {
        if (!(error instanceof VenueRefusalError) && !(error instanceof Unreadable)) throw error;
      }
    }
  }
  /** Nothing is open there, and no order stands that could still open something. */
  private async isEmpty(r: LiveRunRecord): Promise<boolean> {
    if ((await this.holds(r)).length > 0) return false;
    try {
      const { value } = await wholeList(await this.deps.door.venue(), accountOf(r));
      return value.every(({ reduceOnly }) => reduceOnly);
    } catch (error) {
      if (isGone(error)) return true;
      throw error;
    }
  }

  /** What it holds now, and what stands at the exchange for it. */
  async holds(r: LiveRunRecord): Promise<readonly Held[]> {
    const venue = await this.deps.door.venue();
    try {
      const positions = await this.openOf(venue, r);
      if (positions.length === 0) return [];
      const orders = (await venue.openOrders(accountOf(r))).value;
      return await Promise.all(
        positions.map(async (position) => {
          const { covered, lossAtStop: loss, stop } = await openPosition(position, orders, this.feeBps(venue, accountOf(r)));
          const { symbol, side, size } = position;
          // It was opened in parts with a stop for each. What it can lose counts down to the farthest one, so that one is told.
          return { symbol, side, size, stop: covered && stop ? { at: stop.at, loss } : null };
        }),
      );
    } catch (error) {
      if (isGone(error)) return [];
      throw error;
    }
  }

  /** What it made today and since it began, and what its account is worth. */
  async figures(
    r: LiveRunRecord,
  ): Promise<{ readonly today: Amount; readonly total: Amount; readonly worth: Amount; readonly asOf: Date }> {
    const venue = await this.deps.door.venue();
    const isNew = this.beganToday(r);
    const account = accountOf(r);
    const own: AccountStands & { readonly day?: Amount } = isNew
      ? await accountStands(venue, account, this.feeBps(venue, account))
      : await this.look(venue, account);
    const [{ made, worth }, terms] = [await sinceOpened(venue, account), await this.store.terms(r)];
    const total = sub(made, terms?.baseline ?? made);
    return { today: own.day ?? total, total, worth, asOf: own.asOf };
  }

  /**
   * What it made in all, also once its account went to a later run: whatever was made there until the first of those that traded is its own.
   * Null: it never began, also where it was stopped right before that.
   */
  async madeInAll(r: LiveRunRecord, later: readonly LiveRunRecord[]): Promise<Amount | null> {
    const began = r.startedAt === null ? null : ((await this.store.terms(r))?.baseline ?? null);
    if (began === null) return null;
    // One that was stopped right before it began has noted what stood there, and never traded.
    for (const one of later.filter(({ startedAt }) => startedAt !== null).toSorted((x, y) => +x.createdAt - +y.createdAt)) {
      const next = (await this.store.terms(one))?.baseline ?? null;
      if (next !== null) return sub(next, began);
    }
    return sub(await madeSinceOpened(await this.deps.door.venue(), accountOf(r)), began);
  }

  /** Notes what its account has made until now, right before it may trade. */
  async beginsWith(r: LiveRunRecord): Promise<void> {
    await this.store.noteBegin(r, await madeSinceOpened(await this.deps.door.venue(), accountOf(r)));
  }

  /**
   * What its account had made before it began. Where that wasn't noted it traded nothing, and left the account as the next one found it. What the account
   * has made by now is its own figure only while it has the account: anybody can trade there afterwards, so then it is told and never noted.
   */
  async baselineOf(r: LiveRunRecord, later: readonly LiveRunRecord[]): Promise<Amount> {
    const venue = await this.deps.door.venue();
    const terms = await this.store.terms(r);
    if (terms && terms.baseline !== null) return terms.baseline;
    for (const one of later.toSorted((x, y) => +x.createdAt - +y.createdAt)) {
      const next = (await this.store.terms(one))?.baseline ?? null;
      if (next !== null) return next;
    }
    const made = await madeSinceOpened(venue, accountOf(r));
    return later.length === 0 && (r.state === 'running' || r.state === 'unknown') ? this.noted(r, made) : made;
  }

  /** Its account can have had another run before it on the same day. What that one made or lost is nothing of its own, so its day is all it made. */
  private beganToday(r: LiveRunRecord, now = this.deps.now()): boolean {
    return (r.startedAt ?? r.createdAt) >= startOfUtcDay(now);
  }

  /** What its account is worth: that is known also while its day can't be counted. */
  async worth(r: LiveRunRecord): Promise<Amount | null> {
    const venue = await this.deps.door.venue();
    return venue.accountSummary ? (await venue.accountSummary(accountOf(r))).value.equity : null;
  }

  // What must end it

  /**
   * Every reason to end it, each looked at by itself: one that can't be read hides none of the others. `error`: the first thing that couldn't be
   * read, for whoever has to be told.
   */
  private async watch(
    r: LiveRunRecord,
    terms: SignalTerms,
    { venue, isSettled, began }: { venue: UserVenue; isSettled: boolean; began: Date },
  ): Promise<{ readonly ends: LiveRunEndReason | null; readonly error: unknown }> {
    const errors: unknown[] = [];
    /** The daily limits that had nothing to look at. */
    const blind: unknown[] = [];
    const read = async <T>(does: () => Promise<T>, isOfTheDay = false): Promise<T | null> => {
      try {
        return await does();
      } catch (error) {
        errors.push(error);
        if (isOfTheDay) blind.push(error);
        return null;
      }
    };
    const account = accountOf(r);
    const now = this.deps.now();
    const isNew = this.beganToday(r, now);
    /** Why nobody can say what was made today. It counts against a copy only where its person has a limit for the day. */
    let noDay: unknown = null;
    const [limits, stands, day] = await Promise.all([
      this.store.limits(r, now),
      read(() => accountStands(venue, account, this.feeBps(venue, account))),
      read(
        () =>
          this.days.count(venue, account, { asset: this.deps.asset, since: startOfUtcDay(now) }).catch((error: unknown) => {
            noDay = error;
            throw error;
          }),
        !isNew && !hasNoDay(terms),
      ),
    ]);
    if (!limits) throw new Error(`run ${r.runId} has no limits`);
    const gone = errors.find(isGone);
    if (gone) throw gone;
    const { totalLoss, dailyLoss } = limits.limits;
    const own = stands && day && withDay(stands, day);
    const reasons: readonly (readonly [LiveRunEndReason, () => Promise<boolean>])[] = [
      ['total_loss', async () => compare(lost(await this.totalOf(venue, r, terms)), totalLoss) >= 0],
      [
        'daily_loss',
        async () => {
          if (hasNoDay(terms)) return false;
          const made = isNew ? await this.totalOf(venue, r, terms) : (day?.result ?? null);
          return made !== null && compare(lost(made), dailyLoss) >= 0;
        },
      ],
      ['unprotected', async () => stands !== null && isSettled && this.isUnprotected(r, stands)],
      ['strategy_failed', async () => this.isSilent(r, terms, began)],
      ['person_daily_loss', async () => this.isPersonsDayOver(venue, r, { own, noDay })],
    ];
    const ofTheDay: ReadonlySet<LiveRunEndReason> = new Set(['daily_loss', 'person_daily_loss']);
    for (const [reason, holds] of reasons) if (await read(holds, ofTheDay.has(reason))) return { ends: reason, error: null };
    if (this.isBlind(r, stands, blind)) return { ends: 'day_unread', error: null };
    return { ends: null, error: errors[0] ?? null };
  }

  /**
   * Something is open, and for minutes nobody can say what was made today: no daily limit can hold it any more. The price from when the day began is
   * missing since then, however late somebody looks. It takes two looks in a row, so that one lost answer ends nothing.
   */
  private isBlind(r: LiveRunRecord, stands: AccountStands | null, blind: readonly unknown[]): boolean {
    // What can't be read at all can't be closed either: the exchange doesn't answer, and what it said before stays.
    if (stands === null) return false;
    if (blind.length === 0 || stands.open.length === 0) {
      this.blindSince.delete(r.runId);
      return false;
    }
    const now = this.deps.now().getTime();
    const before = this.blindSince.get(r.runId);
    const since = blind.some((error) => error instanceof DayStartUnread) ? startOfUtcDay(this.deps.now()).getTime() : now;
    this.blindSince.set(r.runId, Math.min(before ?? since, since));
    return before !== undefined && now - Math.min(before, since) >= BLIND_MS;
  }

  /** One look can fall between a stop and its trade, so it takes two in a row at the same position. Two of them, each at another one, are no such thing. */
  private isUnprotected(r: LiveRunRecord, { open }: AccountStands): boolean {
    const now = new Set(open.filter((one) => !one.covered).map((one) => one.symbol));
    const before = this.bare.get(r.runId);
    this.bare.set(r.runId, now);
    return before !== undefined && [...now].some((symbol) => before.has(symbol));
  }

  /** `at`: when this look began. However long our own process stood still since then, nobody asked it in that time either. */
  private async isSilent(r: LiveRunRecord, terms: SignalTerms, at: Date): Promise<boolean> {
    if (terms.source !== 'strategy') return false;
    const heard = (await this.store.latestSignal(r))?.candle ?? r.startedAt ?? r.createdAt;
    const isLong = (since: number) => at.getTime() - since > Math.max(SILENT_CANDLES * terms.intervalMs, SILENT_MS);
    // While its permission was gone, or the exchange or this service was away, nobody asked it, so that time is no silence of its own.
    if (!isLong(Math.max(heard.getTime(), this.notAsked.get(r.runId) ?? 0))) return false;
    if (r.permissionNo === 0) return true;
    const renewed = (await this.deps.runs.events(r.userId, r.runId)).findLast(({ kind }) => kind === PERMISSION_RENEWED);
    return !renewed || isLong(renewed.at.getTime());
  }

  /** What it made since it began. What its account made before that isn't its own. */
  private async totalOf(venue: UserVenue, r: LiveRunRecord, terms: SignalTerms): Promise<Amount> {
    const made = await madeSinceOpened(venue, accountOf(r));
    if (terms.baseline !== null) return sub(made, terms.baseline);
    return sub(made, await this.noted(r, made));
  }

  /** Whoever reads it first notes it, and that one counts. */
  private async noted(r: LiveRunRecord, made: Amount): Promise<Amount> {
    await this.store.noteBaseline(r, made);
    return (await this.store.terms(r))?.baseline ?? made;
  }

  /**
   * Whether the person's own limit was reached while this run traded. It holds for the day, also when a price comes back. The whole of them is
   * counted now and then, more often once half of the limit is lost, and at once after they changed it. One that was reached before this run began
   * doesn't end it: it holds nothing, and opens nothing before the day turns.
   */
  private async isPersonsDayOver(
    venue: UserVenue,
    r: LiveRunRecord,
    { own, noDay }: { readonly own: AccountNow | null; readonly noDay: unknown },
  ): Promise<boolean> {
    const person = personOf(r);
    const id = `${person.userId}:${person.owner}`;
    const now = this.deps.now().getTime();
    const record = await this.deps.personLimits.get(person);
    const rule = record && inForce(record, this.deps.now());
    if (!rule?.active) return false;
    const { limit } = rule.active;
    let reachedAt = await this.reachedToday(person, rule);
    const seen = this.personSeen.get(id);
    if (reachedAt === null && (seen === undefined || seen.limit !== limit || now >= seen.next)) {
      if (!own)
        throw noDay ?? new Unreadable('what this account made today can’t be read, so nobody knows whether you reached your own limit');
      const whole = await this.personNow(venue, r, own);
      reachedAt = whole.reachedAt;
      const isNear = compare(mul(lost(whole.day), TWO), limit) >= 0;
      this.personSeen.set(id, { limit, next: now + (isNear ? PERSON_NEAR_MS : PERSON_EVERY_MS) });
    }
    return reachedAt !== null && reachedAt > (r.startedAt ?? r.createdAt);
  }

  /** When their limit was first seen reached today, whether the desk saw it or a run. */
  private async reachedToday(person: PersonKey, rule: DailyLossRecord): Promise<Date | null> {
    return this.reachedIn(rule, (await this.store.person(person)).reachedAt);
  }

  /** The day is over for runs also where the limit in force by now only warns: here that one is a hard one too. */
  private reachedIn({ reachedAt }: DailyLossRecord, byRuns: Date | null): Date | null {
    const since = startOfUtcDay(this.deps.now());
    const all = [reachedAt ?? null, byRuns].filter((at) => at !== null).filter((at) => at >= since);
    return all.toSorted((x, y) => +x - +y)[0] ?? null;
  }

  /** Their own limit can be changed or reached between the look and the order. Then it is all read again. */
  private isStill(
    figures: { readonly limit: Amount | null; readonly reached: boolean },
    kept: DailyLossRecord | null,
    byRuns: Date | null,
  ) {
    const rule = kept && inForce(kept, this.deps.now());
    if (!rule?.active) return figures.limit === null;
    return rule.active.limit === figures.limit && (this.reachedIn(rule, byRuns) !== null) === figures.reached;
  }

  private async personNow(venue: UserVenue, r: LiveRunRecord, own: AccountNow) {
    const person = personOf(r);
    const now = this.deps.now();
    const record = await this.deps.personLimits.get(person);
    const rule = record && inForce(record, now);
    if (!rule?.active) return { limit: null, reached: false, reachedAt: null, day: own.day, lossAtStops: ZERO, asOf: own.asOf };
    if (rule.asset !== this.deps.asset)
      throw new Unreadable(`your daily limit is in ${rule.asset}, and this one trades in ${this.deps.asset}`);
    // It counts as a hard one here, also when it only warns on the desk: nobody is there to read a warning.
    const { limit } = rule.active;
    const since = startOfUtcDay(now);
    const whole = await wholeDay(
      venue,
      { of: accountOf(r), now: own },
      {
        asset: this.deps.asset,
        now,
        days: this.days,
        feeBps: (account) => this.feeBps(venue, account),
        runs: await this.accountsOfRuns(person),
      },
    );
    const reachedAt = (await this.reachedToday(person, rule)) ?? (compare(lost(whole.day), limit) >= 0 ? now : null);
    if (reachedAt !== null) {
      // The desk reads the first note, and with it nothing of theirs opens until the day turns. A limit that only warns there stops the runs alone.
      if (rule.active.mode === 'blocking') await this.deps.personLimits.noteReached(person, reachedAt, since);
      await this.store.noteReached(person, reachedAt, since);
    }
    return { limit, reached: reachedAt !== null, reachedAt, ...whole };
  }

  private async accountsOfRuns({ userId, venueId, owner }: PersonKey): Promise<ReadonlySet<string>> {
    const all = await this.deps.runs.listForUser(userId);
    return new Set(all.filter((one) => one.venueId === venueId && one.owner === owner).map((one) => one.subAccount));
  }

  // What the strategy wants

  /**
   * Asks the lab once about the candle that closed last. The answer isn't waited for: a slow one would hold up the limits of every other run.
   * While an earlier word isn't carried out yet nothing new is asked, or an exit could be forgotten over the next candle.
   */
  private async ask(r: LiveRunRecord, terms: IdeaTerms, open: readonly UserVenuePosition[]): Promise<void> {
    const { asks } = this.deps;
    if (!asks || terms.source !== 'strategy' || r.startedAt === null) return;
    const now = this.deps.now().getTime();
    const last = this.asked.get(r.runId);
    if (last && (last.isOpen || now - last.at < ASK_AGAIN_MS)) return;
    const closeOf = (ms: number) => new Date(Math.floor(ms / terms.intervalMs) * terms.intervalMs);
    const [until, since] = [closeOf(now), closeOf(r.startedAt.getTime())];
    if (until <= since) return;
    const heard = await this.store.latestSignal(r);
    if (heard && (heard.candle >= until || heard.actedAt === null)) return;
    const strategy = await this.store.strategy(r);
    if (strategy === null) return;
    const from = new Date(Math.max(since.getTime(), until.getTime() - CANDLES_KNOWN * terms.intervalMs));
    const before = await this.store.heldBefore(r, { until, from });
    const position = open.find((one) => one.symbol === terms.symbol);
    const held = position ? { side: position.side, price: position.entryPrice } : null;
    const question = { at: now, isOpen: true };
    this.asked.set(r.runId, question);
    void asks({ strategy, until, since, held, before })
      .then(async (target) => {
        await this.store.putSignal(r, { candle: until, target, held: held?.side ?? 'flat' }, this.deps.now());
        this.unanswered.delete(r.runId);
      })
      .catch((error: unknown) => this.noAnswer(r, error))
      .finally(() => {
        question.isOpen = false;
      });
  }

  /** Told once, until it answers again. */
  private async noAnswer(r: LiveRunRecord, error: unknown): Promise<void> {
    const why = messageOf(error);
    if (this.unanswered.has(r.runId)) return;
    this.unanswered.add(r.runId);
    await this.log(r, 'waits', `No new trades right now: ${why}. An open position keeps its stop loss at the exchange.`).catch(messageOf);
  }

  // What a signal asks for

  private async follow(r: LiveRunRecord, terms: IdeaTerms, at: { venue: UserVenue; look: Look; hands: RunHands }): Promise<void> {
    await this.store.answerSignals(r, { at: this.deps.now(), isOver: false });
    const signal = await this.store.nextSignal(r);
    if (!signal) return;
    const outcome = await this.act(r, { terms, signal }, at);
    if (outcome === null) return;
    await this.store.acted(r, signal.candle, { at: this.deps.now(), outcome });
    if (outcome !== 'held' && outcome !== 'flat')
      await this.log(r, 'signal', `Candle of ${signal.candle.toISOString()}, wanted ${signal.target}: ${outcome}.`);
  }

  /** Null: not done yet, and the next look goes on with it. */
  private async act(
    r: LiveRunRecord,
    { terms, signal }: { terms: IdeaTerms; signal: RunSignal & { readonly isOvertaken: boolean } },
    { venue, look, hands }: { venue: UserVenue; look: Look; hands: RunHands },
  ): Promise<string | null> {
    const earlier = await this.store.order(r, signalOrderKey(r.runId, signal.candle, 'open'));
    if (earlier)
      return earlier.settledAt === null
        ? null
        : earlier.state === 'accepted'
          ? 'opened'
          : 'not opened: its order was taken back or refused';
    if (signal.isOvertaken) return 'not opened: a way out came in after it';
    const held = look.open.find((one) => one.symbol === terms.symbol);
    if ((held?.side ?? 'flat') === signal.target) return held ? 'held' : 'flat';
    if (!holdsPermission(r, this.deps.now())) return null;
    if (held) {
      const key = signalOrderKey(r.runId, signal.candle, 'close');
      // An alert can be held back on its way. One that is too old to open says nothing about now, unless it only wants out or already began.
      if (terms.source === 'alert' && signal.target !== 'flat' && this.isLate(terms, signal) && !(await this.store.order(r, key)))
        return 'not opened: too long after the alert, so what is open stays open';
      await this.close(r, held, { venue, hands, key, kind: 'strategy', seen: look.seen });
      if ((await this.openOf(venue, r)).some((one) => one.symbol === terms.symbol)) return null;
      if (signal.target === 'flat') return 'closed';
    }
    return this.open(r, { terms, signal }, { venue, hands });
  }

  /** Until when a signal may still open something: soon after its candle, and never after the end that its person chose. */
  private opensUntil(terms: IdeaTerms, signal: RunSignal): Date {
    const until = signal.candle.getTime() + Math.min(ENTRY_LASTS_MS, terms.intervalMs / 4);
    return new Date(Math.min(until, terms.endsAt?.getTime() ?? Number.POSITIVE_INFINITY));
  }

  private isLate(terms: IdeaTerms, signal: RunSignal): boolean {
    return this.deps.now() > this.opensUntil(terms, signal);
  }

  private async open(
    r: LiveRunRecord,
    { terms, signal }: { terms: IdeaTerms; signal: RunSignal },
    { venue, hands }: { venue: UserVenue; hands: RunHands },
  ): Promise<string | null> {
    if (signal.target === 'flat') return 'flat';
    if (!hands.mayOpen || !this.deps.isOn) return 'not opened: it is held back right now';
    const wish: Wish = {
      actionKey: signalOrderKey(r.runId, signal.candle, 'open'),
      symbol: terms.symbol,
      side: signal.target === 'long' ? 'buy' : 'sell',
      of: { dollars: terms.orderValue },
      stopPercent: terms.stopPercent,
      inMarket: null,
      signal: { terms, signal },
      late: () => (this.isLate(terms, signal) ? 'too long after the signal' : null),
      until: this.opensUntil(terms, signal),
      from: ZERO,
    };
    const became = await this.opens(r, { terms, wish }, { venue, hands });
    if (became.is === 'unsure') return null;
    if (became.is === 'opened') return 'opened';
    const outcome = `not opened: ${became.why}`;
    if (became.reached) {
      // Said before a stop, which answers everything that is still open.
      await this.store.acted(r, signal.candle, { at: this.deps.now(), outcome });
      await this.stop(r, became.reached, true);
    }
    return outcome;
  }

  /** What a followed trader's run may do, all of it the way of every other run. */
  private copyHands(r: LiveRunRecord, terms: TraderTerms, { venue, hands }: { venue: UserVenue; hands: RunHands }): CopyHands {
    const limits = async () => {
      const held = await this.store.limits(r, this.deps.now());
      if (!held) throw new Error(`run ${r.runId} has no limits`);
      return held.limits;
    };
    return {
      look: () => this.lookAt(venue, r),
      markets: async () => (await venue.markets(accountOf(r))).value,
      priceOf: (symbol) => this.midOf(venue, symbol),
      limits,
      room: async () => {
        const { equity: worth, open } = await accountStands(venue, accountOf(r), this.feeBps(venue, accountOf(r)));
        const { own, stays } = copyMoney(
          worth,
          open.map(({ position }) => position),
        );
        return { worth, own, stays, left: await this.roomOf(venue, r, terms).catch(() => null) };
      },
      closes: (position, part, key) => this.close(r, position, { venue, hands, key, kind: 'strategy', ...part }),
      opens:
        hands.mayOpen && this.deps.isOn
          ? ({ symbol, side, size, untilMs }, actionKey, from) => {
              const late = () => (this.deps.now().getTime() >= untilMs ? 'too long after their trade' : null);
              const { stopPercent, perMarket, money } = terms;
              return this.opens(
                r,
                {
                  terms,
                  wish: {
                    actionKey,
                    symbol,
                    side,
                    of: { size },
                    stopPercent,
                    inMarket: { part: perMarket, of: money },
                    signal: null,
                    late,
                    until: new Date(untilMs),
                    from,
                  },
                },
                { venue, hands },
              );
            }
          : null,
      ends: (step) => this.stop(r, step, true),
      log: (kind, words) => this.log(r, kind, words),
      noAnswer: (error) => this.noAnswer(r, error),
      answers: () => void this.unanswered.delete(r.runId),
    };
  }

  /** What new stops of this run may still lose before the narrowest limit, once all that stand or are on their way were met. */
  private async roomOf(venue: UserVenue, r: LiveRunRecord, terms: SignalTerms): Promise<Amount> {
    const now = this.deps.now();
    const own = await this.look(venue, accountOf(r));
    const [held, person, total, reserved] = await Promise.all([
      this.store.limits(r, now),
      this.personNow(venue, r, own),
      this.totalOf(venue, r, terms),
      this.store.reserved(personOf(r)),
    ]);
    if (!held) throw new Error(`run ${r.runId} has no limits`);
    const onTheirWay = reserved.reduce((sum, one) => add(sum, one.lossAtStop ?? ZERO), ZERO);
    return roomLeft(held.limits, {
      run: { day: this.beganToday(r, now) ? total : own.day, total, open: own.open, hasNoDay: hasNoDay(terms) },
      person: { ...person, lossAtStops: add(person.lossAtStops, onTheirWay) },
    });
  }

  /** The one way in which any run opens anything: judged on fresh figures, reserved in the same step, and sent together with its stop. */
  private opens(...wanted: Parameters<SignalRuns['opensNow']>): Promise<Opened> {
    return inOrderLane(() => this.opensNow(...wanted));
  }

  private async opensNow(
    r: LiveRunRecord,
    { terms, wish }: { terms: SignalTerms; wish: Wish },
    { venue, hands }: { venue: UserVenue; hands: RunHands },
  ): Promise<Opened> {
    const person = personOf(r);
    const not = (why: string, reached: LiveRunEndReason | null = null): Opened => ({ is: 'not', why, reached });
    let { of } = wish;
    let cut: LimitRefusal | null = null;
    for (let read = 1; read <= READS; read += 1) {
      const late = wish.late();
      if (late !== null) return not(late);
      // The order of these matters: whatever is let through or ends after the first of them makes the rest old.
      const { revision } = await this.store.person(person);
      // What was held when this look began can be old: another process may have opened for an earlier signal since.
      const there = (await this.openOf(venue, r)).find((one) => one.symbol === wish.symbol);
      if (sizeHeld(there) !== wish.from) return { is: 'unsure' };
      const last = await this.lastTrade(venue, r, wish.symbol);
      const at = this.deps.now();
      const isNew = this.beganToday(r, at);
      const own = await this.look(venue, accountOf(r), last !== null);
      if (last !== null && own.stoodAt < last) throw new Unreadable('the exchange still shows your account from before its last trade');
      const [held, personFigures, made, plan] = await Promise.all([
        this.store.limits(r, at),
        this.personNow(venue, r, own),
        this.totalOf(venue, r, terms),
        this.plan(venue, { ...wish, of }, { account: accountOf(r), open: own.open }),
      ]);
      if (!held) throw new Error(`run ${r.runId} has no limits`);
      if (isNew && !hasNoDay(terms) && own.open.length === 0) {
        if (!(await isExplained(venue, accountOf(r), { day: own.day, since: startOfUtcDay(at) })))
          throw new Unreadable('the exchange does not list yet what came to your account or left it');
      }
      const age = this.deps.now().getTime() - Math.min(own.asOf.getTime(), personFigures.asOf.getTime());
      if (age > PRICE_LASTS_MS)
        throw new Unreadable(`what your accounts made today is only known as it was ${Math.round(age / 1000)} seconds ago`);
      /** Of what it may lose so little is left that not even the smallest order fits, with nothing open that could still give room back. */
      const notEven = ({ limit, message }: LimitRefusal) => {
        const day = isNew ? made : own.day;
        // Where a day may lose as much as all of it, it's the whole that is used up, unless some of it was made before today.
        const isWhole = limit === 'total_loss' || (compare(held.limits.totalLoss, held.limits.dailyLoss) <= 0 && compare(made, day) <= 0);
        const [reason, result] = isWhole ? [LIMIT_REACHED.total_loss, made] : [LIMIT_REACHED[limit], day];
        const isUsedUp = LIMIT_REACHED[limit] !== undefined && own.open.length === 0 && isNegative(result);
        return not(message, isUsedUp ? (reason ?? null) : null);
      };
      if (plan.why !== undefined) return cut ? notEven(cut) : not(plan.why);
      const onTheirWay = (await this.store.reserved(person)).filter(({ runId }) => runId === r.runId);
      const behind = await this.behindEach(venue, accountOf(r), { open: own.open, onTheirWay });
      const order: NewOrder = {
        userId: r.userId,
        runId: r.runId,
        kind: 'strategy',
        symbol: wish.symbol,
        side: wish.side,
        reduceOnly: false,
        createdAt: at,
        actionKey: wish.actionKey,
        size: plan.size,
        price: plan.price,
        stopPrice: plan.stop,
        lossAtStop: plan.lossAtStop,
      };
      const positions = own.open.map(({ position }) => position);
      const money = terms.source === 'trader' ? copyMoney(own.equity, positions) : null;
      // A copy counts what is open by the dollars it was opened for: a price that moves takes none of its own money and gives it none.
      const counted = (one: OpenPosition): Exposure => {
        const each = behind(one);
        return money ? { ...each, notional: money.opened.get(one.symbol) ?? each.notional } : each;
      };
      const run = {
        equity: money?.own ?? own.equity,
        day: isNew ? made : own.day,
        total: made,
        open: own.open.map(counted),
        hasNoDay: hasNoDay(terms),
      };
      const mostInMarket = wish.inMarket ? mul(wish.inMarket.part, min(wish.inMarket.of, run.equity), 'floor') : undefined;
      const judge = (
        { ofRun, ...reserved }: Reserved,
        {
          notional,
          lossAtStop: loss,
          stopAt,
          setAside,
          alone,
        }: Pick<typeof plan, 'notional' | 'lossAtStop' | 'stopAt' | 'setAside' | 'alone'>,
      ) => {
        const onTheWay = ofRun.map(behind);
        return openingRefusal(
          held.limits,
          { run, person: personFigures, reserved: { ...reserved, ofRun: onTheWay } },
          {
            symbol: wish.symbol,
            notional,
            lossAtStop: loss,
            stop: stopAt,
            setAside,
            marketLeverage: plan.marketLeverage,
            mostInMarket,
            alone,
            ...(money && {
              ownMoney: {
                takes: takesOf(notional, plan.entryFeeBps),
                free: freeIn(plan.market, { money, onTheirWay: onTheWay, isAlone: alone !== null }),
              },
            }),
          },
        );
      };
      const seen: { reserved: Reserved | null } = { reserved: null };
      const admitted = await this.store.admitOpening(order, person, {
        revision,
        limitsVersion: held.version,
        at,
        now: this.deps.now,
        isStill: ({ rule, reachedAt }) => this.isStill(personFigures, rule, reachedAt),
        late: wish.late,
        judge: (reserved) => judge((seen.reserved = reserved), plan),
      });
      if (admitted.is === 'late') return not(admitted.why);
      if (admitted.is === 'stale') continue;
      if (admitted.is === 'overtaken') return not('something newer came in after it');
      if (admitted.is === 'existing' || admitted.is === 'waits' || admitted.is === 'not_running') return { is: 'unsure' };
      if (admitted.is === 'refused') {
        const { limit, message } = admitted.refusal;
        const { reserved } = seen;
        if ('size' in of && reserved !== null) {
          const lots = largestThat(plan.size / plan.lotSize, (count) => judge(reserved, plan.sized(count * plan.lotSize)) === null);
          // What keeps it from being one lot more can be another limit than the one that all of it met first.
          const holds = judge(reserved, plan.sized((lots + 1n) * plan.lotSize));
          cut = holds && holds.limit !== limit ? holds : (cut ?? admitted.refusal);
          if (lots === 0n) return notEven(cut);
          of = { size: lots * plan.lotSize };
          continue;
        }
        const reason = LIMIT_REACHED[limit];
        // One trade would fit into the limit, and after what it lost none does any more: the limit is reached.
        const isReached = reason && compare(plan.lossAtStop, reason === 'daily_loss' ? held.limits.dailyLoss : held.limits.totalLoss) <= 0;
        return not(message, isReached ? reason : null);
      }
      const sent = await this.send(r, admitted.order, {
        hands,
        intent: entryWithStop(admitted.order, plan),
        late: wish.late,
        until: wish.until,
        // It was judged by these limits. Getting it signed can take a while, and its person can have changed one since.
        isStill: async () =>
          (await this.store.limits(r, this.deps.now()))?.version === held.version &&
          this.isStill(personFigures, await this.deps.personLimits.get(person), (await this.store.person(person)).reachedAt),
      });
      if (sent.is === 'accepted' && sent.isPart && (await this.closesBare(r, terms, { venue, hands, symbol: wish.symbol })))
        return { is: 'unsure' };
      return sent.is === 'accepted'
        ? { is: 'opened', cut: cut?.message ?? null }
        : sent.is === 'refused'
          ? not(wish.late() ?? sent.why)
          : { is: 'unsure' };
    }
    return { is: 'unsure' };
  }

  /**
   * When the last trade was that this run made in a market, by the exchange's own clock. Null: it made none. Everything that its last entry, the stop
   * of that one and the closes since then have filled must be in the list of trades first: one that is missing hides what was lost with it.
   */
  private async lastTrade(venue: UserVenue, r: LiveRunRecord, symbol: string): Promise<Date | null> {
    const orders = (await this.store.ordersOf(r)).filter((one) => one.symbol === symbol && one.state === 'accepted');
    const first = orders.findLastIndex((one) => !one.reduceOnly);
    const entry = orders[first];
    if (!entry) return null;
    const keys = orders
      .slice(first)
      .flatMap(({ actionKey, reduceOnly }) => (reduceOnly ? [actionKey] : [entryKeyOf(actionKey), stopKeyOf(actionKey)]));
    const account = accountOf(r);
    const [told, trades] = await Promise.all([
      Promise.all(keys.map(async (key) => (await venue.orderByClientId(account, venueClientOrderId(r.venueId, key))).value)),
      venue.fills(account, new Date(entry.createdAt.getTime() - CLOCKS_APART_MS), false, { fresh: true }),
    ]);
    const isOld = this.deps.now().getTime() - entry.createdAt.getTime() > TOLD_MS;
    let last: Date | null = null;
    for (const [i, order] of told.entries()) {
      const isStop = keys[i] === stopKeyOf(entry.actionKey);
      if (!order && (isOld || (isStop && told[0]?.filled === ZERO))) continue;
      const isOver = order && (isStop || VENUE_ORDER_FINAL[order.status]);
      const id = venueClientOrderId(r.venueId, keys[i] ?? '').toLowerCase();
      const of = trades.value.filter(
        (one) =>
          one.venueClientOrderId?.toLowerCase() === id || (one.venueOrderId !== undefined && one.venueOrderId === order?.venueOrderId),
      );
      const listed = of.reduce((sum, { amount }) => add(sum, amount), ZERO);
      if (!isOver || compare(listed, order.filled) < 0) throw new Unreadable('the exchange does not list its last trade yet');
      for (const { filledAt } of of) if (last === null || filledAt > last) last = filledAt;
    }
    return last;
  }

  /** The entry filled and its stop was refused. Nothing waits for the next look then: the run is over and closes what it holds in this one. */
  private async closesBare(
    r: LiveRunRecord,
    terms: SignalTerms,
    { venue, hands, symbol }: { venue: UserVenue; hands: RunHands; symbol: string },
  ): Promise<boolean> {
    const { open } = await accountStands(venue, accountOf(r), this.feeBps(venue, accountOf(r)));
    if (!open.some((one) => one.symbol === symbol && !one.covered)) return false;
    await this.stop(r, 'unprotected', true);
    await inExitLane(() => this.finish(r, { ...terms, wantsFlat: true }, hands));
    return true;
  }

  private async plan(
    venue: UserVenue,
    { symbol, side, of, stopPercent, inMarket, signal }: Wish,
    { account, open }: { readonly account: UserVenueAccount; readonly open: readonly OpenPosition[] },
  ) {
    const there = open.find((one) => one.symbol === symbol);
    const market = await this.marketOf(venue, symbol, account);
    const mid = await this.midOf(venue, symbol, signal);
    if (mid === null) return { why: 'there is no fresh price right now' };
    if (market.maxLeverageBps === null) return { why: 'the exchange does not say how much leverage this market takes' };
    const bound = this.deps.worstPriceBps;
    if (bound === null) return { why: 'no worst price is set for orders of a strategy' };
    const at = (away: Amount, of: 'buy' | 'sell') =>
      venueBoundPrice(of, { moved: movedAgainst(of, mid, away), reference: mid, tick: market.tickSize });
    const price = at(compare(ENTRY_BPS, bound) < 0 ? ENTRY_BPS : bound, side);
    // The worst price of a sale is the lowest one, and it may well fill higher.
    const most = max(price, mid);
    const lots = ('size' in of ? of.size : div(of.dollars, most, 'floor')) / market.lotSize;
    const size = lots * market.lotSize;
    if (size <= ZERO || (market.minOrderNotional !== null && compare(mul(size, price, 'floor'), market.minOrderNotional) < 0))
      return { why: `${'size' in of ? 'your part of it' : dollars(of.dollars, 'down')} is less than the smallest order of this market` };
    const exitSide = side === 'buy' ? ('sell' as const) : ('buy' as const);
    const stop = at(mul(stopPercent, HUNDRED), exitSide);
    const exitPrice = stopWorstPrice(exitSide, { from: stop, tick: market.tickSize, closeSlippageBps: this.deps.closeSlippageBps });
    // The exchange judges the size of a stop once it goes off, and takes less than its smallest order only for all of a position. Whoever opens
    // in parts gets a stop for each.
    if (inMarket !== null && market.minOrderNotional !== null && compare(mul(size, exitPrice, 'floor'), market.minOrderNotional) < 0)
      return { why: 'your part of it would be less than the smallest order of this market once its stop is met' };
    const [entry, exit, setting] = await Promise.all([
      this.feeBps(venue, account)(symbol, side),
      this.feeBps(venue, account)(symbol, exitSide),
      venue.leverage(account, symbol, { fresh: true }).then(({ value }) => value),
    ]);
    if (!setting) throw new Unreadable(`the exchange does not say what stands behind a trade in ${symbol} right now`);
    const { leverageBps, marginMode } = setting;
    const sized = (count: Amount) => ({
      size: count,
      notional: mul(count, most, 'ceil'),
      lossAtStop: lossAtStop({ size: count, from: price, stop, feeBps: { entry, exit } }),
      stopAt: { isLong: side === 'buy', size: count, at: stop },
      setAside: marginMode === 'cross' ? undefined : setAsideFor(mul(count, most, 'ceil'), leverageBps, entry),
      alone: marginMode === 'cross' ? null : standsAlone(market, { side, size: count, price, reference: mid, stop, leverageBps }, there),
    });
    return {
      ...sized(size),
      sized,
      lotSize: market.lotSize,
      price,
      stop,
      exitSide,
      exitPrice,
      market,
      entryFeeBps: entry,
      marketLeverage: leverageOf(market.maxLeverageBps),
    };
  }

  /** What stands behind each position of an account and behind each order on its way there: which money, and how much of it has to stay. */
  private async behindEach(
    venue: UserVenue,
    account: UserVenueAccount,
    { open, onTheirWay }: { readonly open: readonly OpenPosition[]; readonly onTheirWay: readonly SignalOrder[] },
  ): Promise<(one: Exposure) => Exposure> {
    const each = async <T>(all: readonly { readonly symbol: string }[], read: (symbol: string) => Promise<T>) =>
      new Map(
        await Promise.all([...new Set(all.map(({ symbol }) => symbol))].map(async (symbol) => [symbol, await read(symbol)] as const)),
      );
    const most = await each([...open, ...onTheirWay], async (symbol) => (await this.marketOf(venue, symbol, account)).maxLeverageBps);
    const apart = await each(onTheirWay, async (symbol) => {
      const [{ value: setting }, fee] = await Promise.all([venue.leverage(account, symbol), this.feeBps(venue, account)(symbol)]);
      if (!setting) throw new Unreadable(`the exchange does not say what stands behind a trade in ${symbol} right now`);
      return setting.marginMode === 'cross' ? null : { ...setting, fee };
    });
    return (one) => {
      const [leverageBps, own] = [most.get(one.symbol), apart.get(one.symbol)];
      return {
        ...one,
        ...(leverageBps && { marketLeverage: leverageOf(leverageBps) }),
        ...(one.setAside === undefined && own && { setAside: setAsideFor(one.notional, own.leverageBps, own.fee) }),
      };
    };
  }

  // Sending and asking back

  private async send(
    r: LiveRunRecord,
    order: SignalOrder,
    {
      hands,
      intent,
      late = () => null,
      until,
      isStill = async () => true,
    }: {
      readonly hands: RunHands;
      readonly intent: PlaceUserOrderIntent | PlaceUserOrdersIntent;
      /** Asked once more right before it leaves. */
      readonly late?: Wish['late'];
      /** The exchange itself refuses it from then on, however long it was on its way. A close is never too late. */
      readonly until?: Date;
      /** Whether the limits it was judged by are still the ones in force. Asked right before it leaves. A close passes them all. */
      readonly isStill?: () => Promise<boolean>;
    },
  ): Promise<Sent> {
    const { door } = this.deps;
    const refused = async (why: string): Promise<Sent> =>
      (await this.takeBack(order, hands)) ? { is: 'refused', why } : { is: 'unknown' };
    let signature: VenueSignature;
    try {
      const { prepared } = await door.prepare(
        hands.principal,
        {
          owner: r.owner,
          subAccount: r.subAccount,
          signer: { role: 'agent', address: r.agentAddress },
          intent,
          ...(until && { requestDeadline: until.toISOString() }),
        },
        { liveRun: true },
      );
      const { account, signer } = prepared;
      if (account.owner.toLowerCase() !== r.owner || account.subAccount !== r.subAccount || signer.address.toLowerCase() !== r.agentAddress)
        throw new Error('it was made ready for another account');
      signature = await hands.sign(prepared);
    } catch (error) {
      return refused(messageOf(error));
    }
    let isOther = false;
    const leaves = async () => {
      isOther = !(await isStill());
      return !isOther && late() === null && (await this.store.mayLeave(order));
    };
    // A close is a way out: turning the run off doesn't hold it back.
    const decision = order.reduceOnly ? undefined : await door.byItself.decide(r.userId, switchOf(r), leaves);
    if (decision === null || (order.reduceOnly && !(await leaves())))
      return refused(late() ?? (isOther ? 'a limit was changed right before it was sent' : 'it was taken back before it was sent'));
    try {
      const { outcome } = await door.submit(hands.principal, order.actionKey, signature, {
        liveRun: true,
        ...(decision && { sentBy: decision }),
      });
      if (!outcome.definite) return { is: 'unknown' };
      await this.store.settle(order, outcome.accepted ? 'accepted' : 'refused', this.deps.now());
      if (!outcome.accepted) return { is: 'refused', why: outcome.refusal.detail };
      return { is: 'accepted', isPart: outcome.legs?.some((leg) => !leg.accepted) ?? false };
    } catch (error) {
      return refused(messageOf(error));
    }
  }

  /** False: it may have reached the exchange, or somebody is at it right now. Then only its answer settles it. */
  private async takeBack(order: SignalOrder, { principal }: RunHands): Promise<boolean> {
    await this.store.callOff(order);
    const back = await this.deps.door.withdrawUnsent(principal, order.actionKey);
    if (back === 'signed' || back === 'busy') return false;
    await this.store.settle(order, 'refused', this.deps.now());
    return true;
  }

  /** An order whose end can't be read holds back what opens. It holds back no limit, and nothing that closes. */
  private async settledEarlier(r: LiveRunRecord, hands: RunHands): Promise<{ readonly isSettled: boolean; readonly error: unknown }> {
    return this.settleEarlier(r, hands).then(
      (isSettled) => ({ isSettled, error: null }),
      (error: unknown) => ({ isSettled: false, error }),
    );
  }

  /**
   * What became of every order whose end isn't known. An entry is only ever asked about. A close is sent again too, as the same signed order,
   * which the exchange takes once. False: at least one is still open, so nothing new is sent.
   */
  private async settleEarlier(r: LiveRunRecord, hands: RunHands): Promise<boolean> {
    let isDone = true;
    for (const order of await this.store.unsettled(r)) isDone = (await this.settleOne(order, hands)) && isDone;
    return isDone;
  }

  private async settleOne(order: SignalOrder, hands: RunHands): Promise<boolean> {
    const { door } = this.deps;
    const signature = (await door.stored(hands.principal, order.actionKey))?.signature;
    if (!signature) {
      if (this.deps.now().getTime() - order.createdAt.getTime() < UNSENT_MS) return false;
      return this.takeBack(order, hands);
    }
    const { state } = await door.orderByKey(hands.principal, order.actionKey);
    if (state === 'accepted' || state === 'refused') {
      await this.store.settle(order, state, this.deps.now());
      return true;
    }
    if (!order.reduceOnly) return false;
    const { outcome } = await door.submit(hands.principal, order.actionKey, signature, { liveRun: true });
    if (!outcome.definite) return false;
    await this.store.settle(order, outcome.accepted ? 'accepted' : 'refused', this.deps.now());
    return true;
  }

  // Closing

  private close(...wanted: Parameters<SignalRuns['closeNow']>): Promise<boolean> {
    return inExitLane(() => this.closeNow(...wanted));
  }

  private async closeNow(
    r: LiveRunRecord,
    position: UserVenuePosition,
    {
      venue,
      hands,
      key,
      kind,
      size = position.size,
      seen,
    }: {
      venue: UserVenue;
      hands: RunHands;
      key: string;
      kind: 'strategy' | 'liquidate';
      /** Left out: all of it. */ size?: Amount;
      /** Of the look that saw this position. */ seen: OrdersSeen;
    },
  ): Promise<boolean> {
    const tries = await this.store.triesOf(r, key);
    const last = tries.at(-1);
    if (last && last.settledAt === null) return false;
    const now = this.deps.now();
    if (last && now.getTime() - last.createdAt.getTime() < Math.min(FIRST_PAUSE_MS * 2 ** (tries.length - 1), LONGEST_PAUSE_MS))
      return false;
    // How much of it goes was counted from the size it had then. A stop can have gone off since, and that is no order of this run.
    const isPart = size !== position.size;
    if (isPart) {
      const there = (await this.openOf(venue, r)).find((one) => one.symbol === position.symbol);
      if (there?.side !== position.side || there.size !== position.size) return false;
    }
    const { side, price } = await this.wayOut(venue, r, position);
    const actionKey = tries.length === 0 ? key : `${key}:${tries.length + 1}`;
    const admitted = await this.store.admitClosing(
      {
        userId: r.userId,
        runId: r.runId,
        actionKey,
        kind,
        symbol: position.symbol,
        side,
        size,
        price,
        reduceOnly: true,
        stopPrice: null,
        lossAtStop: null,
        createdAt: now,
      },
      personOf(r),
      { seen, isPart },
    );
    // Something else of this run went out there meanwhile. The next look sees what is open by then.
    if (admitted.is !== 'admitted') return false;
    const sent = await this.send(r, admitted.order, { hands, intent: closingOrder(admitted.order) });
    if (sent.is === 'refused' && this.trouble.get(r.runId) !== sent.why) {
      this.trouble.set(r.runId, sent.why);
      await this.log(r, 'close_refused', `The exchange refused to close ${position.symbol}: ${sent.why}. We try again.`);
    }
    return true;
  }

  private async wayOut(venue: UserVenue, r: LiveRunRecord, { symbol, side: held }: UserVenuePosition) {
    const [market, mid] = [await this.marketOf(venue, symbol, accountOf(r)), await this.lastMid(venue, symbol)];
    const bound = this.deps.worstPriceBps;
    if (mid === null || bound === null) throw new Unreadable(`${symbol} has no price to close at right now`);
    const side = held === 'long' ? ('sell' as const) : ('buy' as const);
    // A little inside of the bound, which is checked against a price read a moment later.
    const away = div(mul(bound, parseAmount('9')), parseAmount('10'), 'floor');
    return { side, price: venueBoundPrice(side, { moved: movedAgainst(side, mid, away), reference: mid, tick: market.tickSize }) };
  }

  /** The order that closes a position of a run that is over, for its person to sign. It can only ever make that position smaller. */
  async closedByThem(r: LiveRunRecord, position: UserVenuePosition, actionKey: string): Promise<PlaceUserOrderIntent> {
    const way = await this.wayOut(await this.deps.door.venue(), r, position);
    return closingOrder({ ...way, actionKey, symbol: position.symbol, size: position.size });
  }

  /** Whether a closing order that was made ready earlier would still close just this at the price of now. */
  async stillCloses(position: UserVenuePosition, { intent }: PreparedVenueAction): Promise<boolean> {
    if (intent.kind !== 'place_order' || intent.symbol !== position.symbol || intent.price === null) return false;
    if (intent.side !== (position.side === 'long' ? 'sell' : 'buy') || compare(intent.amount, position.size) !== 0) return false;
    const mid = await this.lastMid(await this.deps.door.venue(), position.symbol);
    return mid !== null && (intent.side === 'sell' ? compare(intent.price, mid) <= 0 : compare(intent.price, mid) >= 0);
  }

  /** A stopped run goes on until nothing of it is open or unanswered. So an order that fills while it is being stopped is closed too. */
  private async finish(r: LiveRunRecord, terms: SignalTerms, hands: RunHands): Promise<void> {
    try {
      if (terms.wantsFlat && !holdsPermission(r, this.deps.now())) {
        await this.store.wantFlat(r, false);
        await this.log(r, 'needs_you', 'It can’t close its open position, because its permission is gone. Close it with your own wallet.');
        return;
      }
      const venue = await this.deps.door.venue();
      const { isSettled, error } = await this.settledEarlier(r, hands);
      await this.store.answerSignals(r, { at: this.deps.now(), isOver: true });
      if (!terms.wantsFlat) {
        if (error !== null) throw error;
        return;
      }
      const { open, seen } = await this.lookAt(venue, r);
      let first = error;
      for (const one of open) {
        // One that can't be closed right now holds up none of the others.
        try {
          await this.close(r, one, { venue, hands, key: `${endKey(r.runId)}:${one.symbol}`, kind: 'liquidate', seen });
        } catch (failed) {
          first ??= failed;
        }
      }
      if (first !== null) throw first;
      // Noted in the look that closed the last of it: until then its person could still be asked for a permission that closes nothing.
      const isDone = open.length === 0 || ((await this.openOf(venue, r)).length === 0 && (await this.store.unsettled(r)).length === 0);
      if (!isDone || !isSettled) return;
      // Somebody can have placed one by hand at the exchange. Until it is gone it can still open something, which is closed then.
      if ((await wholeList(venue, accountOf(r))).value.some(({ reduceOnly }) => !reduceOnly))
        return void (await this.toldOnce(
          r,
          'An order it didn’t place is still open on its account. If that order fills, the position is closed too. Cancel it to finish.',
        ));
      await this.store.wantFlat(r, false);
      await this.log(r, 'flat', 'Nothing of this run is open any more.');
      this.trouble.delete(r.runId);
    } catch (error) {
      if (isGone(error)) return this.accountIsGone(r);
      await this.told(r, error);
    }
  }

  /** The person began again, and the account went with the old start. That waits until nothing is open there, so nothing is left behind. */
  private async accountIsGone(r: LiveRunRecord): Promise<void> {
    await ends(this.deps.door.byItself, r, () => this.store.stop(r, { reason: 'service_away', at: this.deps.now(), wantsFlat: false }));
    await this.store.wantFlat(r, false);
    for (const order of await this.store.unsettled(r)) await this.store.settle(order, 'refused', this.deps.now());
    await this.store.answerSignals(r, { at: this.deps.now(), isOver: true });
    await this.log(r, 'account_gone', 'Its account belongs to an earlier run of yours. It ended, with no open positions.');
  }

  // Reading

  /** What is open, and which orders of this run that look already knows. Those are read first, so whatever goes out later isn't taken for seen. */
  private async lookAt(venue: UserVenue, r: LiveRunRecord): Promise<Look> {
    const seen = await this.store.ordersSeen(r);
    return { seen, open: await this.openOf(venue, r) };
  }

  private async openOf(venue: UserVenue, r: LiveRunRecord): Promise<readonly UserVenuePosition[]> {
    return (await venue.positions(accountOf(r))).value.filter((one) => compare(one.size, ZERO) > 0);
  }

  private look(venue: UserVenue, account: UserVenueAccount, fresh = false): Promise<AccountNow> {
    return accountNow(venue, account, {
      asset: this.deps.asset,
      now: this.deps.now(),
      days: this.days,
      feeBps: this.feeBps(venue, account),
      fresh,
    });
  }

  private async marketOf(venue: UserVenue, symbol: string, account: UserVenueAccount): Promise<UserVenueMarket> {
    const market = (await venue.markets(account)).value.find((one) => one.symbol === symbol);
    if (!market) throw new Unreadable(`${symbol} is not a market here`);
    return market;
  }

  /** The last price there is, however old: a way out never waits for a better one. Its order says itself what it takes at worst. */
  private async lastMid(venue: UserVenue, symbol: string): Promise<Amount | null> {
    return middleOf((await venue.book(symbol, 1)).value);
  }

  /** The price of now, for whoever opens something. Null: nobody knows it. */
  private async midOf(venue: UserVenue, symbol: string, at: Wish['signal'] = null): Promise<Amount | null> {
    const book = await venue.book(symbol, 1);
    const now = this.deps.now(),
      source = book.reportedAt ?? book.asOf;
    const age = now.getTime() - source.getTime();
    const stale = age > PRICE_LASTS_MS || age < -PRICE_AHEAD_MS;
    const { bids, asks } = book.value;
    if (at) {
      // A missing observation never decides the trade. No second price read can replace this one.
      const note = async () => {
        const level = (one: (typeof bids)[number] | undefined) =>
          one ? { price: formatAmount(one.price), size: formatAmount(one.amount) } : null;
        await this.store.observe(at.terms, at.signal.candle, {
          observedAt: now.toISOString(),
          sourceAt: source.toISOString(),
          receivedAt: at.signal.receivedAt.toISOString(),
          stale,
          bid: level(bids[0]),
          ask: level(asks[0]),
        });
      };
      void note().catch(() => undefined);
    }
    return stale ? null : middleOf(book.value);
  }

  /** The fee of the exchange for this account, and ours. A fee nobody knows is not counted as none. */
  private feeBps(venue: UserVenue, account: UserVenueAccount) {
    return async (symbol: string, side: 'buy' | 'sell' = 'sell'): Promise<Amount> => {
      const { takerFeeBps } = await this.marketOf(venue, symbol, account);
      const ours = await this.deps.door.builderFeeFor(symbol, side, 'perpetual');
      if (!takerFeeBps.known || ours === null) throw new Unreadable(`the fee of ${symbol} is not known right now`);
      return add(takerFeeBps.value, ours.carries ? ours.feeBps : ZERO);
    };
  }

  // Telling

  private async log(r: LiveRunRecord, kind: string, detail: string): Promise<void> {
    await this.deps.runs.log(r.userId, r.runId, this.deps.now(), kind, detail);
  }

  /** Something could not be read or done. It is said once, and tried again. */
  private async told(r: LiveRunRecord, error: unknown): Promise<void> {
    await this.toldOnce(r, `No new trades right now: ${messageOf(error)}. An open position keeps its stop loss at the exchange.`);
  }
  private async toldOnce(r: LiveRunRecord, words: string): Promise<void> {
    if (this.trouble.get(r.runId) === words) return;
    this.trouble.set(r.runId, words);
    await this.log(r, 'waits', words);
  }
}

const closingOrder = (order: Pick<SignalOrder, 'symbol' | 'side' | 'size' | 'price' | 'actionKey'>): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: order.symbol,
  side: order.side,
  type: 'market',
  amount: order.size,
  price: order.price,
  timeInForce: 'IOC',
  reduceOnly: true,
  clientOrderKey: order.actionKey,
  builderFee: null,
});

const middleOf = ({ bids, asks }: VenueBook): Amount | null =>
  bids[0] && asks[0] ? div(add(bids[0].price, asks[0].price), TWO, 'half-up') : null;

const entryKeyOf = (actionKey: string): string => `${actionKey}:entry`;
const stopKeyOf = (actionKey: string): string => `${actionKey}:stop_loss`;

/** The entry and its stop are one signed action. Whatever fills has its stop at the exchange from the first moment, also when this process ends. */
function entryWithStop(order: SignalOrder, stop: { stop: Amount; exitSide: 'buy' | 'sell'; exitPrice: Amount }): PlaceUserOrdersIntent {
  const entry: PlaceUserOrderIntent = { ...closingOrder(order), reduceOnly: false, clientOrderKey: entryKeyOf(order.actionKey) };
  return {
    kind: 'place_orders',
    actionKey: order.actionKey,
    orders: [
      entry,
      {
        ...entry,
        side: stop.exitSide,
        price: stop.exitPrice,
        reduceOnly: true,
        trigger: { price: stop.stop, source: 'mark', role: 'stop_loss' },
        parentClientOrderKey: entry.clientOrderKey,
        clientOrderKey: stopKeyOf(order.actionKey),
      },
    ],
  };
}
