import type { BesideAsked, FollowBeside } from '@intafaced/follow-contract';
import { beside, DAY_MS, HOUR_MS, priceAt, ready, run, type Done, type Order, type Ready, type Why } from '@intafaced/follow-sum';
import { formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { sumTerms } from './answer.js';
import type { Followed } from './follows.js';
import type { AccountReading, BarReading, MarketReading, Source } from './source.js';
import { keptBars, type Store } from './store.js';
import { barsFor, canFollowIn, coinsOf, PAID_WITHIN_MS, piecesOf, ratesFor, tapeOf, type BarName } from './tape.js';

/** The page itself looks at no more than this, and the exchange tells no older prices in short bars. */
const LONGEST_MS = 90 * DAY_MS;
/** One that could not be read is tried again after this, and not each time somebody looks. */
const AGAIN_MS = 60_000;
/** Readings that are kept. Each is some hundred kilobytes, and only its person's page asks for it. */
const KEPT = 50;
const BOOKS_AT_ONCE = 10;

interface Page {
  readonly fromMs: number;
  readonly untilMs: number;
  readonly atMs: number;
  /** Null: `words` says why nobody can say. */
  readonly ready: Ready | null;
  readonly words: string | null;
}
type Named = FollowBeside['reasons'][number]['why'];
const WORDS: Readonly<Record<Named, string>> = {
  price: 'Your orders got other prices than the page reckons with.',
  fees: 'Your orders paid other fees than the page reckons with.',
  funding: 'Holding cost you something else than the page reckons with.',
  size: 'Your copy had a little more or less money at that moment, so its part came out different.',
  unsent: 'Your copy sent nothing: a limit of yours stood in the way, or it was too late.',
  stop: 'A stop closed your position before they closed theirs.',
  limit: 'A limit of yours ended the copy.',
  you: 'You closed it yourself.',
  ended: 'Only one of the two had ended by then.',
  forced: 'The exchange closed your position by force before they closed theirs.',
  before_you: 'They held it before you came.',
  too_small: 'Your part of it was less than the smallest order.',
  limited: 'Your own limits made it smaller.',
  money_unknown: 'Nobody could say what part of their money it was.',
  too_late: 'Your copy heard of it too late.',
  closed_here: 'Your copy held less of it than the trader, or nothing any more, and nothing was bought back.',
  missed: 'Nobody could see what they did for a moment, so your copy let go of it.',
  no_market: 'It can’t be traded here.',
};
const isNamed = (why: Why): why is Named => Object.hasOwn(WORDS, why);

/**
 * What the page would have said about the days somebody has followed a trader, beside what their copy did. The trader's trades and the prices of those
 * days are read once an hour and only while its person looks, with the same sum as every answer of the page.
 */
export class Besides {
  private readonly pages = new Map<string, Page>();
  private readonly reading = new Map<string, Promise<void>>();
  private readonly failedAt = new Map<string, number>();
  private readonly stopped = new AbortController();

  constructor(
    private readonly options: {
      readonly store: Pick<Store, 'bars' | 'keepBars'>;
      readonly source: Source;
      readonly appFeeBps: Amount;
      readonly warn: (what: string) => void;
      readonly clock?: () => number;
    },
  ) {}

  async stop(): Promise<void> {
    this.stopped.abort();
    await Promise.allSettled(this.reading.values());
  }

  async of(follow: Followed, copy: BesideAsked): Promise<FollowBeside> {
    const now = (this.options.clock ?? Date.now)();
    const fromMs = Math.floor(follow.sinceMs / HOUR_MS) * HOUR_MS;
    const untilMs = Math.floor((now - PAID_WITHIN_MS) / HOUR_MS) * HOUR_MS;
    const answer = (state: FollowBeside['state'], words: string | null): FollowBeside => ({
      state,
      words,
      from: new Date(follow.sinceMs).toISOString(),
      until: null,
      money: copy.money,
      page: null,
      copy: null,
      reasons: [],
    });
    if (untilMs <= follow.sinceMs) return answer('cannot', 'There is something to compare after the first full hour.');
    if (untilMs - fromMs > LONGEST_MS)
      return answer('cannot', 'After ninety days the exchange no longer tells enough to work it out again.');
    if (this.pages.get(follow.id)?.untilMs !== untilMs) this.read(follow, { fromMs, untilMs, now });
    // The last one stays until the next is there.
    const page = this.pages.get(follow.id);
    if (!page) {
      const failed = !this.reading.has(follow.id);
      return answer('reading', failed ? 'Their trades of these days could not be read just now. It is tried again in a minute.' : null);
    }
    return page.ready ? this.told(follow, copy, { ...page, ready: page.ready }) : answer('cannot', page.words);
  }

  private read(
    follow: Followed,
    { fromMs, untilMs, now }: { readonly fromMs: number; readonly untilMs: number; readonly now: number },
  ): void {
    const { id } = follow;
    if (this.reading.has(id) || now - (this.failedAt.get(id) ?? Number.NEGATIVE_INFINITY) < AGAIN_MS) return;
    const work = this.page(follow, { fromMs, untilMs })
      .then((read) => {
        this.failedAt.delete(id);
        this.pages.delete(id);
        this.pages.set(id, { fromMs, untilMs, atMs: now, ...read });
        for (const [old] of this.pages) if (this.pages.size > KEPT) this.pages.delete(old);
      })
      .catch((error: unknown) => {
        this.failedAt.set(id, now);
        if (!this.stopped.signal.aborted)
          this.options.warn(`what a copy should have made could not be worked out: ${error instanceof Error ? error.name : 'unknown'}`);
      })
      .finally(() => this.reading.delete(id));
    this.reading.set(id, work);
  }

  private async page(
    { address, sinceMs, terms }: Followed,
    { fromMs, untilMs }: Pick<Page, 'fromMs' | 'untilMs'>,
  ): Promise<Pick<Page, 'ready' | 'words'>> {
    const { source, store, appFeeBps } = this.options;
    const { signal } = this.stopped;
    const told = await source.account({ address, startMs: fromMs, endMs: untilMs }, signal);
    const cannot = (words: string) => ({ ready: null, words });
    if (told.knownFromMs !== null && told.knownFromMs > fromMs)
      return cannot('They trade so often that the exchange no longer tells of all their trades since then.');
    // What they did in the first hour before the follower came was there already, as the copy sees it.
    const fills = told.fills.map((fill) => (fill.atMs >= fromMs && fill.atMs <= sinceMs ? { ...fill, atMs: fromMs - 1 } : fill));
    const funding: NonNullable<AccountReading['funding']> = [];
    for (const piece of piecesOf(told, { fromMs, untilMs })) {
      const got = await source.funding({ address, ...piece }, signal);
      if (got === null) return cannot('What holding cost them can’t be read for these days.');
      funding.push(...got);
    }
    const reading = { ...told, fills, funding };
    const sum = { ...sumTerms(terms, { untilMs, appFeeBps }), fromMs };
    const coins = coinsOf(reading, { ...sum, atStart: 'join' });
    const markets: MarketReading[] = [];
    for (let at = 0; at < coins.length; at += BOOKS_AT_ONCE)
      markets.push(...(await source.markets(coins.slice(at, at + BOOKS_AT_ONCE), signal)));
    const followed = coins.filter((coin) => markets.some((one) => one.coin === coin && canFollowIn(one, sum.stop)));
    const bars = new Map<string, Map<BarName, readonly BarReading[]>>();
    for (const one of barsFor(reading, followed, { fromMs, untilMs })) {
      const lengths = bars.get(one.coin) ?? new Map<BarName, readonly BarReading[]>();
      bars.set(one.coin, lengths.set(one.bar, await keptBars(store, one, (span) => source.bars(span, signal))));
    }
    const first = ready(tapeOf(reading, { markets, bars, stop: sum.stop }).tape);
    const rates: AccountReading['rates'] = [];
    for (const ask of ratesFor(run(first, sum).untold, { untilMs })) rates.push(...(await source.rates(ask, signal)));
    return {
      ready: rates.length === 0 ? first : ready(tapeOf({ ...reading, rates }, { markets, bars, stop: sum.stop }).tape),
      words: null,
    };
  }

  private told(follow: Followed, copy: BesideAsked, { fromMs, untilMs, ready: tape }: Page & { readonly ready: Ready }): FollowBeside {
    const money = parseAmount(copy.money);
    const sum = { ...sumTerms(follow.terms, { untilMs, appFeeBps: this.options.appFeeBps }), fromMs, money };
    const orders: Order[] = [];
    const got = run(tape, sum, { tell: (order) => void orders.push(order) });
    // The sum sells everything at the end of its time. The copy goes on, so what is open is worth its price on both sides.
    const page = orders
      .filter(({ atMs, fillId }) => fillId !== null || atMs < untilMs)
      .map(({ fillId, ...order }): Done => ({ ...order, fill: fillId }));
    const whys = new Map([...follow.fills.values()].map(({ fill, why }) => [fill, why]));
    const unsent = new Set(copy.unsent.flatMap((id) => follow.fills.get(id)?.fill ?? []));
    const why = new Map<Done, Named>();
    const did = copy.orders
      .filter(({ at }) => Date.parse(at) <= untilMs)
      .map((one): Done => {
        const known = one.id === null ? null : (follow.fills.get(one.id)?.fill ?? null);
        const { market: coin, side } = one;
        const order = {
          coin,
          side,
          size: parseAmount(one.size),
          price: parseAmount(one.price),
          fee: parseAmount(one.fee),
          settled: one.settled === undefined ? ZERO : parseAmount(one.settled),
          atMs: Date.parse(one.at),
          fill: known,
        };
        why.set(order, one.why ?? 'ended');
        return order;
      });
    const prices = new Map<string, Amount>();
    for (const { coin, price } of [...did, ...page]) prices.set(coin, priceAt(tape, coin, untilMs) ?? price);
    const funding = copy.funding.reduce(
      (all, { at, amount }) => (Date.parse(at) <= untilMs + PAID_WITHIN_MS ? all + parseAmount(amount) : all),
      ZERO,
    );
    const both = beside(
      { page: { orders: page, funding: got.lines.funding }, copy: { orders: did, funding } },
      { prices, whyNot: (fill) => (unsent.has(fill) ? 'unsent' : (whys.get(fill) ?? 'size')), own: (order) => why.get(order) ?? 'ended' },
    );
    return {
      state: 'ready',
      words: null,
      from: new Date(follow.sinceMs).toISOString(),
      until: new Date(untilMs).toISOString(),
      money: copy.money,
      page: formatAmount(money + both.page),
      copy: formatAmount(money + both.copy),
      reasons: both.reasons.flatMap(({ why: name, amount, orders: many }) =>
        isNamed(name) ? [{ why: name, amount: formatAmount(amount), orders: many, words: WORDS[name] }] : [],
      ),
    };
  }
}
