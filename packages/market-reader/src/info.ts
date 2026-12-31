import { messageOf, type Json } from '@intafaced/venue-hyperliquid/public-wire';
import { askInfo, intervalMsOf, type InfoAnswer, type InfoRequest, type ReaderFetch } from './door.js';
import { MinuteBudget, type Spent } from './pace.js';
import { isUnseen, MarketReaderError, type ReadTurn } from './types.js';

/**
 * External: one address may spend a weight of 1,200 a minute on reads. What money and the list of markets need always fits; a
 * person's chart comes next, then the past of a copied account, then replay lookups on a small budget of their own, and what nobody waits for
 * uses only what they leave. Whoever comes in the next minute finds room for their first page and a whole account.
 */
const MOST_WEIGHT: Readonly<Record<ReadTurn, number>> = {
  first: 1_000,
  person: 950,
  past: 600,
  owed: 1_000,
  replay: 880,
  follow: 880,
  lines: 560,
  ahead: 560,
  later: 400,
};
/**
 * Replay lookups have a strict ceiling of their own so ten people looking up large accounts never slow live prices, charts, or orders. One search of a
 * busy account asks 300 to 720 (weighed for twelve accounts, 26 Dec 2026): with less it stood still for up to a minute in the middle.
 */
const REPLAY_WEIGHT = 720;
/**
 * Months of a trader's past take 500 to 2,000. Whoever asks for them is told that it takes some minutes, and has the answer at once the next time.
 * What is looked up ahead (`ahead`) stops at 560, so that all of this share is always left above it. On 30 Dec 2026 it went before them as if somebody
 * waited for it: 2,600 after every start, and for four to five minutes nobody's months moved.
 */
const FOLLOW_WEIGHT = 300;
/**
 * While something of `ahead` stands in the line. It fills what others leave below its own ceiling, so what goes to these months comes out of its part and
 * all turns together go no higher. With the small share a trader in 65 markets took twenty minutes, while as much again went to what nobody had asked for
 * (seen on the beta, 31 Dec 2026).
 */
const FOLLOW_BEFORE_AHEAD_WEIGHT = 540;
/** While nobody has opened a chart or an account for two minutes. All turns together still stop at `MOST_WEIGHT.follow` for them. */
const FOLLOW_ALONE_WEIGHT = 600;
/**
 * What a full hour's funding may ask in a minute: six markets. On 26 Dec 2026 it went before everything with 180 of them, and no chart came
 * for four minutes. It may use the room above the charts, so a busy minute never stops it, and what it asks doesn't count among what makes
 * charts go out one by one.
 */
const OWED_WEIGHT = 126;
/**
 * After a start each of 346 markets lacks the minutes in between, and a scan can't check a market until they are read, at 21 each. Behind what nobody
 * waits for that took hours (seen on the beta, 31 Dec 2026: half of the lines were older than 142 minutes). With this share it takes about 25 minutes.
 * It comes out of what `ahead` would fill, below the same ceiling, so all turns together go no higher and a chart finds as much room as before.
 */
const LINES_WEIGHT = 360;
/** While people open charts or copy an account, what nobody waits for leaves them this much more. */
const LATER_BESIDE_PEOPLE = 200;
const PEOPLE_LEFT_MS = 120_000;
/**
 * Somebody who pastes an account waits for the account and then for its ten minutes, and the two ask 600 to 1,000 together. So what nobody waits for
 * goes on only in a minute that is almost empty, until this long after the last of them.
 */
const LATER_BESIDE_ACCOUNT = 120;
const ACCOUNT_LEFT_MS = 60_000;
/**
 * Above this weight of what somebody waits for (or TOTAL_PACE_WEIGHT across all turns), charts go out one by one so late arrivals still get the next
 * one. What nobody waits for doesn't count here: after every start it took two thirds of this, and three or four of the first ten charts didn't come.
 */
const AT_ONCE_WEIGHT = 600;
const TOTAL_PACE_WEIGHT = 800;
/**
 * The book in wide steps weighs next to nothing and somebody looks at it, so it doesn't stand in line behind charts or a full hour's funding rates.
 * This much of it goes out at once each minute, in room of its own above what money may fill; what is over waits with the charts.
 */
const BOOK_WEIGHT = 100;
const HOLD_MS = 10_000;
const HOLD_MAX_MS = 60_000;
/** What the reader of public accounts may ask of it in a minute: two or three of them, and a third stays with the charts. */
const BESIDE_WEIGHT = 560;
/**
 * Nobody waits for the older past of an account, so it goes slowly: whatever is still read of others, all that the first screen of the next one needs
 * fits at once. A very large account asks 440 for it, an ordinary one half of that.
 */
const BESIDE_PAST_WEIGHT = 120;
/** A chart that nobody asked for again in this time has been passed by: it is not read any more. */
const WANTED_MS = 15_000;
/** Give other scheduled reads a chance after a full minute in the background queue. */
const BACKGROUND_WAIT_MS = 60_000;
const TURNS: readonly ReadTurn[] = ['first', 'person', 'past', 'owed', 'replay', 'follow', 'lines', 'ahead', 'later'];

/** External: the exchange answers at most this many rows to one read. */
export const CANDLES_PER_READ = 5_000;
export const FUNDINGS_PER_READ = 500;
const HOUR_MS = 3_600_000;

/** External: a book weighs 2, most reads 20; candles add 1 for each 60 rows and funding rates, one an hour, 1 for each 20. */
function weightOf(request: InfoRequest): number {
  const rows = (most: number, everyMs: number, { startMs, endMs }: { startMs: number; endMs: number }) =>
    Math.min(most, Math.ceil((endMs - startMs + 1) / everyMs));
  if (request.type === 'candleSnapshot') return 20 + Math.ceil(rows(CANDLES_PER_READ, intervalMsOf(request.interval), request) / 60);
  if (request.type === 'l2Book') return 2;
  return request.type === 'fundingHistory' ? 20 + Math.ceil((rows(FUNDINGS_PER_READ - 1, HOUR_MS, request) + 1) / 20) : 20;
}

interface Waiting {
  /** Null: the reader beside this one asks, and only its weight is known here. */
  readonly request: InfoRequest | null;
  readonly weight: number;
  /** Since when somebody waits for it. */
  readonly askedMs: number;
  turn: ReadTurn;
  wantedMs: number;
  sentMs: number | null;
  /** Where it was counted, once it is out. */
  counted: readonly (readonly [MinuteBudget, Spent])[];
  readonly signal?: AbortSignal | undefined;
  detach?: (() => void) | undefined;
  readonly take: (answer: Json) => void;
  readonly refuse: (error: MarketReaderError) => void;
}

export interface Asked {
  readonly answer: Promise<Json>;
  /** So much of its weight wasn't needed. */
  giveBack(unused: number): void;
  /** When it went out, the last time if it had to go twice. Null: it still waits. */
  sentMs(): number | null;
  /** How long it still stands in the line at least; 0 once it is out. */
  goesInMs(): number;
  /** Somebody asks for the same thing again: it moves to the front of their turn. With `later` it keeps its place. */
  want(turn: ReadTurn): void;
}

/** What went out in each turn since the last report, and how long the one that waited longest did: it says where a slow minute came from. */
export type LineReport = Readonly<Record<ReadTurn, { readonly asked: number; readonly weight: number; readonly waitedMs: number }>> & {
  readonly waiting: number;
};
type Went = { asked: number; weight: number; waitedMs: number };
const nothing = (): Went => ({ asked: 0, weight: 0, waitedMs: 0 });
const nothingYet = (): Record<ReadTurn, Went> => ({
  first: nothing(),
  person: nothing(),
  past: nothing(),
  owed: nothing(),
  replay: nothing(),
  follow: nothing(),
  lines: nothing(),
  ahead: nothing(),
  later: nothing(),
});

/** The one line to the exchange. The chart asked for last is read first: it is the one somebody looks at. */
export class InfoLine {
  private readonly budget: MinuteBudget;
  private readonly liveBudget: MinuteBudget;
  private readonly withoutAhead: MinuteBudget;
  private readonly beside: MinuteBudget;
  private readonly owedBudget: MinuteBudget;
  private readonly replayBudget: MinuteBudget;
  private readonly followBudget: MinuteBudget;
  private readonly linesBudget: MinuteBudget;
  private readonly bookBudget: MinuteBudget;
  private readonly waiting = new Set<Waiting>();
  private heldUntilMs = 0;
  private nextPacedMs = 0;
  private personMs = Number.NEGATIVE_INFINITY;
  /** When somebody's account, or the search in one, last asked for something. */
  private accountMs = Number.NEGATIVE_INFINITY;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private went = nothingYet();

  constructor(
    private readonly fetchImpl: ReaderFetch,
    private readonly clock: () => number,
    private readonly unpaced = false,
  ) {
    this.budget = new MinuteBudget(clock);
    this.liveBudget = new MinuteBudget(clock);
    this.withoutAhead = new MinuteBudget(clock);
    this.beside = new MinuteBudget(clock);
    this.owedBudget = new MinuteBudget(clock);
    this.replayBudget = new MinuteBudget(clock);
    this.followBudget = new MinuteBudget(clock);
    this.linesBudget = new MinuteBudget(clock);
    this.bookBudget = new MinuteBudget(clock);
  }

  /**
   * The other reader at this internet address asks something of this weight: first its own share has to have room, then the line. Whoever waits for
   * an account waits for all of it, so it goes before the charts. Its share is what leaves them theirs. What every account needs is asked once for
   * all of them (`first`): it counts, and never waits for the past of somebody else's. Replay lookups (`replay`) stay strictly behind live traffic
   * on their own small budget and never jump ahead or borrow from `beside`.
   *
   * A lookup nobody asked for yet (`ahead`) comes after both, and doesn't count as somebody's account.
   *
   * What an answer costs is known only once it is there. A trader's months (`follow`) take the most it can be, and give back what it wasn't.
   */
  async room(weight: number, turn: ReadTurn, signal?: AbortSignal): Promise<((unused: number) => void) | undefined> {
    if (signal?.aborted) throw new MarketReaderError('aborted', 'the read was cancelled');
    const askedMs = this.clock();
    if (turn === 'replay' || turn === 'person') this.accountMs = askedMs;
    if (turn === 'replay' || turn === 'follow' || turn === 'ahead') {
      const asked = this.queue({ request: null, weight, askedMs, signal }, turn);
      await asked.answer;
      return (unused) => asked.giveBack(unused);
    }
    const most = turn === 'past' ? BESIDE_PAST_WEIGHT : BESIDE_WEIGHT;
    const full = () => (this.unpaced || turn === 'first' ? 0 : this.beside.waitMs(weight, most));
    for (let waitMs = full(); waitMs > 0; waitMs = full()) {
      await waitWithSignal(waitMs, signal);
      if (this.closed) break;
    }
    if (signal?.aborted) throw new MarketReaderError('aborted', 'the read was cancelled');
    this.beside.spend(weight);
    if (turn === 'person') this.accountMs = this.personMs = this.clock();
    await this.queue({ request: null, weight, askedMs, signal }, turn === 'person' ? 'first' : turn).answer;
    return undefined;
  }

  /** Whoever was here before a restart opens the same charts again in the next moment: what nobody waits for leaves them room as if they were here. */
  expectPeople(): void {
    this.personMs = this.clock();
  }

  /** The exchange turned it away for asking too often. That holds for everybody here. */
  held(ms: number): void {
    this.heldUntilMs = Math.max(this.heldUntilMs, this.clock() + Math.min(ms, HOLD_MAX_MS));
  }

  ask(request: InfoRequest, turn: ReadTurn, signal?: AbortSignal): Asked {
    return this.queue({ request, weight: weightOf(request), askedMs: this.clock(), signal }, turn);
  }

  report(): LineReport {
    const went = this.went;
    this.went = nothingYet();
    return { ...went, waiting: this.waiting.size };
  }

  private queue({ request, weight, askedMs, signal }: Pick<Waiting, 'request' | 'weight' | 'askedMs' | 'signal'>, turn: ReadTurn): Asked {
    let one: Waiting;
    const answer = new Promise<Json>((take, refuse) => {
      one = { request, weight, askedMs, turn, wantedMs: this.clock(), sentMs: null, counted: [], signal, take, refuse };
      if (this.closed) {
        refuse(new MarketReaderError('closed', 'the reader is closed'));
        return;
      }
      if (signal?.aborted) {
        refuse(new MarketReaderError('aborted', 'the read was cancelled'));
        return;
      }
      if (signal) {
        const onAbort = () => {
          if (!this.waiting.delete(one)) return;
          one.detach = undefined;
          refuse(new MarketReaderError('aborted', 'the read was cancelled'));
          this.send();
        };
        signal.addEventListener('abort', onAbort, { once: true });
        one.detach = () => signal.removeEventListener('abort', onAbort);
      }
      this.waiting.add(one);
    });
    const want = (again: ReadTurn) => {
      if (!this.waiting.has(one)) return;
      // what nobody waits for keeps its place in the line, however often our own services come back for it
      if (!isUnseen(again)) one.wantedMs = this.clock();
      if (TURNS.indexOf(again) < TURNS.indexOf(one.turn)) one.turn = again;
      this.send();
    };
    want(turn);
    const giveBack = (unused: number) => {
      for (const [budget, spent] of one.counted) budget.giveBack(spent, unused);
      this.send();
    };
    return { answer, want, giveBack, sentMs: () => one.sentMs, goesInMs: () => this.goesInMs(one) };
  }

  /** Whoever stands first in its turn goes first, however little the ones behind would take. */
  private goesInMs(one: Waiting): number {
    if (!this.waiting.has(one)) return 0;
    const first = this.next().find(({ turn }) => turn === one.turn) ?? one;
    return Math.max(this.waitFor(one.turn, one.weight), this.waitFor(first.turn, first.weight));
  }

  /** How long until a chart would be read. */
  waitMs(): number {
    return Math.max(this.waitFor('person', 21), 1_000);
  }

  close(): void {
    this.closed = true;
    if (this.timer !== null) clearTimeout(this.timer);
    for (const one of this.waiting) {
      one.detach?.();
      one.refuse(new MarketReaderError('closed', 'the reader is closed'));
    }
    this.waiting.clear();
  }

  private shouldPacePerson(weight: number): boolean {
    return this.liveBudget.waitMs(weight, AT_ONCE_WEIGHT) > 0 || this.budget.waitMs(weight, TOTAL_PACE_WEIGHT) > 0;
  }

  private waitFor(turn: ReadTurn, weight: number): number {
    const now = this.clock();
    const held = Math.max(0, this.heldUntilMs - now);
    if (this.unpaced) return held;
    const lineWait = Math.max(held, this.budget.waitMs(weight, this.mostNow(turn, now)));
    if (turn === 'owed') return Math.max(lineWait, this.owedBudget.waitMs(weight, OWED_WEIGHT));
    if (turn === 'replay') return Math.max(lineWait, this.replayBudget.waitMs(weight, REPLAY_WEIGHT));
    if (turn === 'follow') return Math.max(lineWait, this.followBudget.waitMs(weight, this.shareOfFollow(now)));
    if (turn === 'lines') return Math.max(lineWait, this.linesBudget.waitMs(weight, LINES_WEIGHT));
    return turn === 'person' && this.shouldPacePerson(weight) ? Math.max(lineWait, this.nextPacedMs - now) : lineWait;
  }

  private mostNow(turn: ReadTurn, now: number): number {
    if (turn === 'later') return this.mostLater(now);
    if (turn === 'lines') return this.mostLines(now);
    if (turn === 'follow') return this.mostFollow(now);
    return turn === 'ahead' && now - this.accountMs < ACCOUNT_LEFT_MS ? LATER_BESIDE_ACCOUNT : MOST_WEIGHT[turn];
  }

  private mostLater(now: number): number {
    if (now - this.accountMs < ACCOUNT_LEFT_MS) return LATER_BESIDE_ACCOUNT;
    return now - this.personMs < PEOPLE_LEFT_MS ? LATER_BESIDE_PEOPLE : MOST_WEIGHT.later;
  }

  /** The first charts after a start find the room they always had, and an account all it needs. */
  private mostLines(now: number): number {
    return this.linesAreDue(now) ? MOST_WEIGHT.lines : this.mostLater(now);
  }

  private linesAreDue(now: number): boolean {
    if (now - this.accountMs < ACCOUNT_LEFT_MS) return false;
    for (const one of this.waiting) if (one.turn === 'lines' && now - one.askedMs >= BACKGROUND_WAIT_MS) return true;
    return false;
  }

  /** Somebody who pastes an account needs most of a minute at once, so a trader's months wait until they have it. */
  private mostFollow(now: number): number {
    return now - this.accountMs < ACCOUNT_LEFT_MS ? FOLLOW_WEIGHT : MOST_WEIGHT.follow;
  }

  private shareOfFollow(now: number): number {
    // The extra share can otherwise refill the entire minute before any scan fits.
    if (this.linesAreDue(now)) return FOLLOW_WEIGHT;
    if (now - Math.max(this.personMs, this.accountMs) >= PEOPLE_LEFT_MS) return FOLLOW_ALONE_WEIGHT;
    return [...this.waiting].some((one) => one.turn === 'ahead') ? FOLLOW_BEFORE_AHEAD_WEIGHT : FOLLOW_WEIGHT;
  }

  private bookGoes({ request, weight }: Waiting): boolean {
    if (request?.type !== 'l2Book' || this.clock() < this.heldUntilMs) return false;
    return this.bookBudget.waitMs(weight, BOOK_WEIGHT) === 0 && this.budget.waitMs(weight, MOST_WEIGHT.first + BOOK_WEIGHT) === 0;
  }

  /** The best of each turn, the first turn first. */
  private next(): Waiting[] {
    const benchmark = (one: Waiting) => one.request?.type === 'candleSnapshot' && one.request.coin === 'BTC';
    const before = (a: Waiting, b: Waiting): boolean => {
      if (a.turn === 'lines' && benchmark(a) !== benchmark(b)) return benchmark(a);
      return a.turn === 'first' || a.turn === 'person' ? a.wantedMs > b.wantedMs : a.wantedMs < b.wantedMs;
    };
    const best = new Map<ReadTurn, Waiting>();
    for (const one of this.waiting) {
      const other = best.get(one.turn);
      if (!other || before(one, other)) best.set(one.turn, one);
    }
    return TURNS.flatMap((turn) => best.get(turn) ?? []);
  }

  /**
   * What goes out now, or how long until something does. Whoever has to wait for room or for the pace of the charts holds up only their own
   * turn: every later one has a lower ceiling, or like `owed` a small share of its own, so it takes nothing that the one before it waits for. A chart that waits a moment for its pace
   * used to hold up all of them, and on a busy beta a search somebody was looking at never began, with half of the minute unused.
   */
  private pick(): { readonly one: Waiting } | { readonly waitMs: number } | null {
    let least: number | null = null;
    const turns = this.next();
    const unseen = turns.filter((one) => isUnseen(one.turn));
    for (const one of turns) {
      // Repairs have the lower shared ceiling. Let them go first after a minute of waiting,
      // leaving the account reader its ordinary share above that ceiling.
      if (one.turn === 'follow' && this.linesAreDue(this.clock())) {
        const line = turns.find((other) => other.turn === 'lines');
        if (line && this.waitFor('lines', line.weight) <= 0) return { one: line };
      }
      // All background turns use the same minute. Continually refilling the speculative one can leave the
      // others shut for hours. Once a chart has waited a minute, let the speculative lookups drain
      // only if that would let it through. The chart still has to fit under its usual limit below.
      if (one.turn === 'ahead' && !this.unpaced && unseen.some((chart) => this.ownRoomIsOpen(chart))) continue;
      const waitMs = this.waitFor(one.turn, one.weight);
      if (waitMs <= 0) return { one };
      least = least === null ? waitMs : Math.min(least, waitMs);
    }
    return least === null ? null : { waitMs: least };
  }

  /** This chart has waited a minute, and only what is looked up ahead keeps it from going out. */
  private ownRoomIsOpen({ turn, askedMs, weight }: Waiting): boolean {
    const now = this.clock();
    if (now - askedMs < BACKGROUND_WAIT_MS || now - this.accountMs < ACCOUNT_LEFT_MS) return false;
    if (turn === 'lines' && this.linesBudget.waitMs(weight, LINES_WEIGHT) > 0) return false;
    return this.withoutAhead.waitMs(weight, this.mostNow(turn, now)) === 0;
  }

  private send(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const now = this.clock();
    for (const one of this.waiting) {
      if (one.request === null || one.turn !== 'person' || now - one.wantedMs < WANTED_MS) continue;
      this.waiting.delete(one);
      one.detach?.();
      one.refuse(new MarketReaderError('busy', `nobody asked for ${one.request.type} again`));
    }
    for (const one of this.waiting) {
      if (!this.bookGoes(one)) continue;
      this.bookBudget.spend(one.weight);
      if (one.turn === 'person') this.personMs = now;
      this.go(one, now);
    }
    for (let picked = this.pick(); picked; picked = this.pick()) {
      if ('waitMs' in picked) {
        this.timer = setTimeout(() => this.send(), Math.min(picked.waitMs, WANTED_MS));
        this.timer.unref?.();
        return;
      }
      const { one } = picked;
      if (one.turn === 'person' && !one.signal?.aborted) {
        this.personMs = now;
        if (this.shouldPacePerson(one.weight))
          this.nextPacedMs = now + Math.ceil((one.weight / (MOST_WEIGHT.person - AT_ONCE_WEIGHT)) * 60_000);
      }
      this.go(one, now);
    }
  }

  private go(one: Waiting, now: number): void {
    this.waiting.delete(one);
    one.detach?.();
    if (one.signal?.aborted) {
      one.refuse(new MarketReaderError('aborted', 'the read was cancelled'));
      return;
    }
    const own: Partial<Record<ReadTurn, MinuteBudget | null>> = {
      replay: this.replayBudget,
      follow: this.followBudget,
      lines: this.linesBudget,
      owed: this.owedBudget,
      ahead: null,
      later: null,
    };
    const beside = own[one.turn] === undefined ? this.liveBudget : own[one.turn];
    const budgets = [this.budget];
    if (beside) budgets.push(beside);
    if (one.turn !== 'ahead') budgets.push(this.withoutAhead);
    one.counted = budgets.map((budget) => [budget, budget.spend(one.weight)] as const);
    const went = this.went[one.turn];
    went.asked += 1;
    went.weight += one.weight;
    went.waitedMs = Math.max(went.waitedMs, now - one.askedMs);
    one.sentMs = now;
    const { request } = one;
    if (request === null) one.take(null);
    else
      void this.read(
        one,
        request.type === 'candleSnapshot' && request.toNow ? { ...request, endMs: Math.max(request.endMs, now) } : request,
      );
  }

  private async read(one: Waiting, request: InfoRequest): Promise<void> {
    let got: InfoAnswer;
    try {
      got = await askInfo(this.fetchImpl, request, one.signal);
    } catch (error) {
      one.refuse(
        error instanceof MarketReaderError ? error : new MarketReaderError('down', `${request.type} got no answer: ${messageOf(error)}`),
      );
      return;
    }
    if (got.status === 429 && !this.closed && !one.signal?.aborted) {
      this.heldUntilMs = this.clock() + Math.min(Math.max(got.retryAfterMs ?? HOLD_MS, HOLD_MS), HOLD_MAX_MS);
      if (one.signal) {
        const onAbort = () => {
          if (!this.waiting.delete(one)) return;
          one.detach = undefined;
          one.refuse(new MarketReaderError('aborted', 'the read was cancelled'));
          this.send();
        };
        one.signal.addEventListener('abort', onAbort, { once: true });
        one.detach = () => one.signal?.removeEventListener('abort', onAbort);
      }
      this.waiting.add(one);
      this.send();
    } else if (got.status === 429 && one.signal?.aborted) {
      one.refuse(new MarketReaderError('aborted', 'the read was cancelled'));
    } else if (got.answer === undefined) one.refuse(new MarketReaderError('down', `${request.type} answered HTTP ${got.status}`));
    else one.take(got.answer);
  }
}

function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new MarketReaderError('aborted', 'the read was cancelled'));
  return new Promise((ready, refuse) => {
    const onAbort = () => {
      clearTimeout(timer);
      refuse(new MarketReaderError('aborted', 'the read was cancelled'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      ready();
    }, ms);
    timer.unref?.();
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
