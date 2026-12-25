import { messageOf, type Json } from '@intafaced/venue-hyperliquid/public-wire';
import { askInfo, intervalMsOf, type InfoAnswer, type InfoRequest, type ReaderFetch } from './door.js';
import { MinuteBudget } from './pace.js';
import { MarketReaderError, type ReadTurn } from './types.js';

/**
 * External: one address may spend a weight of 1,200 a minute on reads. What money and the list of markets need always fits; a
 * person's chart comes next, then the past of a copied account, and what nobody waits for uses only what they leave. Whoever comes in the next
 * minute finds room for their first page and a whole account.
 */
const MOST_WEIGHT: Readonly<Record<ReadTurn, number>> = { first: 1_000, person: 900, past: 600, later: 400 };
/** While people open charts or copy an account, what nobody waits for leaves them this much more. */
const LATER_BESIDE_PEOPLE = 300;
const PEOPLE_LEFT_MS = 120_000;
/** Above this, charts go out one by one, so that whoever comes late in a busy minute still gets the next one. */
const AT_ONCE_WEIGHT = 600;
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
const TURNS: readonly ReadTurn[] = ['first', 'person', 'past', 'later'];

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
  readonly take: (answer: Json) => void;
  readonly refuse: (error: MarketReaderError) => void;
}

export interface Asked {
  readonly answer: Promise<Json>;
  /** Somebody asks for the same thing again: it moves to the front of their turn. With `later` it keeps its place. */
  want(turn: ReadTurn): void;
}

/** What went out in each turn since the last report, and how long the one that waited longest did: it says where a slow minute came from. */
export type LineReport = Readonly<Record<ReadTurn, { readonly asked: number; readonly weight: number; readonly waitedMs: number }>> & {
  readonly waiting: number;
};
type Went = { asked: number; weight: number; waitedMs: number };
const nothing = (): Went => ({ asked: 0, weight: 0, waitedMs: 0 });
const nothingYet = (): Record<ReadTurn, Went> => ({ first: nothing(), person: nothing(), past: nothing(), later: nothing() });

/** The one line to the exchange. The chart asked for last is read first: it is the one somebody looks at. */
export class InfoLine {
  private readonly budget: MinuteBudget;
  private readonly beside: MinuteBudget;
  private readonly waiting = new Set<Waiting>();
  private heldUntilMs = 0;
  private nextPacedMs = 0;
  private personMs = Number.NEGATIVE_INFINITY;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private went = nothingYet();

  constructor(
    private readonly fetchImpl: ReaderFetch,
    private readonly clock: () => number,
  ) {
    this.budget = new MinuteBudget(clock);
    this.beside = new MinuteBudget(clock);
  }

  /**
   * The other reader at this internet address asks something of this weight: first its own share has to have room, then the line. Whoever waits for
   * an account waits for all of it, so it goes before the charts. Its share is what leaves them theirs. What every account needs is asked once for
   * all of them (`first`): it counts, and never waits for the past of somebody else's.
   */
  async room(weight: number, turn: ReadTurn): Promise<void> {
    const most = turn === 'past' ? BESIDE_PAST_WEIGHT : BESIDE_WEIGHT;
    const askedMs = this.clock();
    const full = () => (turn === 'first' ? 0 : this.beside.waitMs(weight, most));
    for (let waitMs = full(); waitMs > 0; waitMs = full()) {
      await new Promise((ready) => setTimeout(ready, waitMs).unref?.());
      if (this.closed) break;
    }
    this.beside.spend(weight);
    if (turn === 'person') this.personMs = this.clock();
    await this.queue({ request: null, weight, askedMs }, turn === 'person' ? 'first' : turn).answer;
  }

  /** The exchange turned it away for asking too often. That holds for everybody here. */
  held(ms: number): void {
    this.heldUntilMs = Math.max(this.heldUntilMs, this.clock() + Math.min(ms, HOLD_MAX_MS));
  }

  ask(request: InfoRequest, turn: ReadTurn): Asked {
    return this.queue({ request, weight: weightOf(request), askedMs: this.clock() }, turn);
  }

  report(): LineReport {
    const went = this.went;
    this.went = nothingYet();
    return { ...went, waiting: this.waiting.size };
  }

  private queue({ request, weight, askedMs }: Pick<Waiting, 'request' | 'weight' | 'askedMs'>, turn: ReadTurn): Asked {
    let one: Waiting;
    const answer = new Promise<Json>((take, refuse) => {
      one = { request, weight, askedMs, turn, wantedMs: this.clock(), take, refuse };
      if (this.closed) refuse(new MarketReaderError('closed', 'the reader is closed'));
      else this.waiting.add(one);
    });
    const want = (again: ReadTurn) => {
      // what nobody waits for keeps its place in the line, however often our own services come back for it
      if (again !== 'later') one.wantedMs = this.clock();
      if (TURNS.indexOf(again) < TURNS.indexOf(one.turn)) one.turn = again;
      this.send();
    };
    want(turn);
    return { answer, want };
  }

  /** How long until a chart would be read. */
  waitMs(): number {
    return Math.max(this.waitFor('person', 21), 1_000);
  }

  close(): void {
    this.closed = true;
    if (this.timer !== null) clearTimeout(this.timer);
    for (const one of this.waiting) one.refuse(new MarketReaderError('closed', 'the reader is closed'));
    this.waiting.clear();
  }

  private waitFor(turn: ReadTurn, weight: number): number {
    const now = this.clock();
    const held = this.heldUntilMs - now;
    const besidePeople = turn === 'later' && now - this.personMs < PEOPLE_LEFT_MS;
    const wait = Math.max(held, this.budget.waitMs(weight, besidePeople ? LATER_BESIDE_PEOPLE : MOST_WEIGHT[turn]));
    return turn === 'person' && this.budget.waitMs(weight, AT_ONCE_WEIGHT) > 0 ? Math.max(wait, this.nextPacedMs - now) : wait;
  }

  private next(): Waiting | undefined {
    const before = (a: Waiting, b: Waiting): boolean => {
      const turns = TURNS.indexOf(a.turn) - TURNS.indexOf(b.turn);
      if (turns !== 0) return turns < 0;
      return a.turn === 'later' || a.turn === 'past' ? a.wantedMs < b.wantedMs : a.wantedMs > b.wantedMs;
    };
    let best: Waiting | undefined;
    for (const one of this.waiting) if (!best || before(one, best)) best = one;
    return best;
  }

  private send(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const now = this.clock();
    for (const one of this.waiting) {
      if (one.request === null || one.turn !== 'person' || now - one.wantedMs < WANTED_MS) continue;
      this.waiting.delete(one);
      one.refuse(new MarketReaderError('busy', `nobody asked for ${one.request.type} again`));
    }
    for (let one = this.next(); one; one = this.next()) {
      const waitMs = this.waitFor(one.turn, one.weight);
      if (waitMs > 0) {
        this.timer = setTimeout(() => this.send(), Math.min(waitMs, WANTED_MS));
        this.timer.unref?.();
        return;
      }
      this.waiting.delete(one);
      if (one.turn === 'person') {
        this.personMs = now;
        if (this.budget.waitMs(one.weight, AT_ONCE_WEIGHT) > 0)
          this.nextPacedMs = now + Math.ceil((one.weight / (MOST_WEIGHT.person - AT_ONCE_WEIGHT)) * 60_000);
      }
      this.budget.spend(one.weight);
      const went = this.went[one.turn];
      went.asked += 1;
      went.weight += one.weight;
      went.waitedMs = Math.max(went.waitedMs, now - one.askedMs);
      if (one.request === null) one.take(null);
      else void this.read(one, one.request);
    }
  }

  private async read(one: Waiting, request: InfoRequest): Promise<void> {
    let got: InfoAnswer;
    try {
      got = await askInfo(this.fetchImpl, request);
    } catch (error) {
      one.refuse(
        error instanceof MarketReaderError ? error : new MarketReaderError('down', `${request.type} got no answer: ${messageOf(error)}`),
      );
      return;
    }
    if (got.status === 429 && !this.closed) {
      this.heldUntilMs = this.clock() + Math.min(Math.max(got.retryAfterMs ?? HOLD_MS, HOLD_MS), HOLD_MAX_MS);
      this.waiting.add(one);
      this.send();
    } else if (got.answer === undefined) one.refuse(new MarketReaderError('down', `${request.type} answered HTTP ${got.status}`));
    else one.take(got.answer);
  }
}
