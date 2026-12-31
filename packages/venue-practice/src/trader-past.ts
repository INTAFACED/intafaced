import type http from 'node:http';
import {
  AddressReader,
  AddressReaderError,
  type RealCoins,
  type RealFill,
  type RealFunding,
  type RealMarginMove,
  type RealMoney,
} from '@intafaced/address-reader';
import { div, formatAmount, mul, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { MarketReaderError, type MarketReader } from '@intafaced/market-reader';
import { marketFeeRate, type AsOf, type VenueBook } from '@intafaced/venue-contracts';
import { ASSET } from './engine.js';
import { tierAt } from './fees.js';
import { BPS_PER_X, practiceMarket, type ListedCoin } from './market.js';
import { isFromHere } from './past-door.js';
import type { KeptReading, ReadingFile } from './reading-file.js';

/**
 * What svc-follow needs of a trader's past: their public trades, what holding cost them, what they were worth, and past prices. It stands here
 * because this process holds the one line to the real exchange, and what is asked goes out in its own small share of each minute
 * (`follow` in packages/market-reader/src/info.ts).
 *
 * It reads, and answers on this machine only. Whose past somebody wants to see is their private matter: no error and no log line here holds an
 * address, and nothing of a reading that arrived is kept.
 */
export interface TraderPastOptions {
  readonly addresses: Pick<
    AddressReader,
    | 'account'
    | 'fills'
    | 'fillsByTime'
    | 'funding'
    | 'moves'
    | 'marginMoves'
    | 'record'
    | 'states'
    | 'role'
    | 'others'
    | 'othersWithMoney'
    | 'money'
    | 'spot'
    | 'coins'
  > | null;
  readonly prices: Pick<MarketReader, 'pastCandles' | 'pastFunding'>;
  readonly listed: () => readonly ListedCoin[];
  readonly book: (coin: string) => Promise<AsOf<VenueBook>>;
  readonly dexs: readonly string[];
  /** Where the answers of a reading that isn't over stay, so that a new version of this program goes on with it. */
  readonly kept?: Pick<ReadingFile, 'begin'> | null;
  /** Tests wait shorter. */
  readonly staysMs?: number;
}

export const TRADER_PAST = '/trader-past/';
const DAY_MS = 86_400_000;
const LONGEST_MS = 200 * DAY_MS;
const BODY_MOST = 4_096;
/** A new version of svc-follow is there again within a minute. */
const STAYS_MS = 120_000;
const COINS_MOST = 100;
/** The exchange keeps the newest 10,000 trades of an account and tells 2,000 at once. */
const PAGES = 5;
/** The exchange's record may have its last point before the beginning two weeks earlier. */
const BEFORE_MS = 21 * DAY_MS;
/** Whoever is known for a shorter time gets no answer (`LEAST_MS` in packages/follow-sum/src/answer.ts). */
const LEAST_KNOWN_MS = 14 * DAY_MS;

type Body = Readonly<Record<string, unknown>>;
type Opts = { readonly signal: AbortSignal } & Partial<Pick<KeptReading, 'once'>>;
class Asked extends Error {}

const text = (body: Body, name: string): string => {
  const value = body[name];
  if (typeof value !== 'string' || value.length > 100) throw new Asked(`${name} is missing`);
  return value;
};
const time = (body: Body, name: string): number => {
  const value = body[name];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Asked(`${name} is not a time`);
  return value;
};
const span = (body: Body): { startMs: number; endMs: number } => {
  const [startMs, endMs] = [time(body, 'startMs'), time(body, 'endMs')];
  if (endMs <= startMs || endMs - startMs > LONGEST_MS) throw new Asked('that is no time this can read');
  return { startMs, endMs };
};

/**
 * Every trade since `fromMs`, as far as the exchange still tells of them, and from when on none is missing. The newest come first, in one answer.
 * Whoever trades more than that is read from the older end up to there, and their time is made shorter when it would take too many answers.
 */
async function tradesOf(
  reads: NonNullable<TraderPastOptions['addresses']>,
  address: string,
  { startMs, endMs, opts }: { readonly startMs: number; readonly endMs: number; readonly opts: Opts },
): Promise<{ readonly knownFromMs: number | null; readonly fills: readonly RealFill[] }> {
  const newest = await reads.fills(address, 'follow', opts);
  const known = newest.fromMs;
  if (known === null || known <= startMs) return { knownFromMs: known, fills: newest.lines };
  const reach = Math.max(startMs, known - Math.floor(((endMs - known) * (PAGES - 1) * 3) / 4));
  // Even with all of those pages it would be too short a time, and for a machine they take minutes in which others wait.
  if (reach > startMs && endMs - reach < LEAST_KNOWN_MS) return { knownFromMs: known, fills: newest.lines };
  const older: RealFill[] = [];
  let from = reach;
  let isWhole = false;
  for (let page = 0; page < PAGES && !isWhole; page += 1) {
    const got = await reads.fillsByTime(address, { fromMs: from, untilMs: known - 1 }, { turn: 'follow', ...opts });
    const until = got.truncated ? (got.wholeBeforeMs ?? from) : null;
    older.push(...(until === null ? got.lines : got.lines.filter(({ atMs }) => atMs < until)));
    isWhole = until === null;
    // A single moment with more trades than one answer holds: nothing here gets past it.
    if (until !== null && until <= from) break;
    from = until ?? from;
  }
  if (!isWhole) return { knownFromMs: known, fills: newest.lines };
  // Nothing says whether the exchange has dropped what lies before the oldest trade it still tells of, so the known time begins there.
  const before = await reads.fillsByTime(
    address,
    { fromMs: Math.max(0, reach - 30 * DAY_MS), untilMs: reach - 1 },
    { turn: 'follow', ...opts },
  );
  return {
    knownFromMs: before.lines.length > 0 ? reach : (older[0]?.atMs ?? known),
    fills: [...older, ...newest.lines],
  };
}

/** So many of their other accounts are looked at, those with the most money first, and so many are offered. */
const [ELSEWHERE_LOOKED, ELSEWHERE_MOST] = [5, 3];
/**
 * Which other accounts of the same person traded in this time, where the one that was asked for didn't. The exchange tells everybody which accounts
 * belong together, and its own list of traders counts them as one, so an address from there can be one from which nobody trades.
 */
async function elsewhereOf(
  reads: NonNullable<TraderPastOptions['addresses']>,
  address: string,
  { startMs, opts }: { readonly startMs: number; readonly opts: Opts },
): Promise<readonly { readonly address: string; readonly lastTradeAtMs: number }[]> {
  const others = (await reads.othersWithMoney(address, 'follow', opts)).slice(0, ELSEWHERE_LOOKED);
  const told = await Promise.all(others.map((one) => reads.fills(one, 'follow', opts)));
  return others
    .flatMap((one, n) => {
      const lastTradeAtMs = told[n]?.lines.at(-1)?.atMs;
      return lastTradeAtMs !== undefined && lastTradeAtMs >= startMs ? [{ address: one, lastTradeAtMs }] : [];
    })
    .slice(0, ELSEWHERE_MOST);
}

const madeOf = (fills: readonly RealFill[]) =>
  fills
    .filter(({ size }) => size !== ZERO)
    .map(({ id, side, coin, price, size, before, fee, feeCoin, atMs }) => ({
      id: `${id}:${side}`,
      coin,
      side,
      price: formatAmount(price),
      size: formatAmount(size),
      before: formatAmount(before),
      fee: feeCoin === ASSET ? formatAmount(fee) : null,
      atMs,
    }));

const paid = (rows: readonly RealFunding[]) =>
  rows.map(({ coin, size, amount, atMs, samples }) => ({
    coin,
    size: formatAmount(size),
    amount: formatAmount(amount),
    atMs,
    hours: samples ?? 1,
  }));

/** What holding cost them between two moments. Null: more than this reader asks for, and a sum with a hole is wrong. */
async function funding({ addresses }: TraderPastOptions, body: Body, signal: AbortSignal): Promise<unknown> {
  if (addresses === null) throw new AddressReaderError('closed', 'no public account is read here');
  const address = AddressReader.address(text(body, 'address'));
  if (address === null) throw new Asked('that is no address');
  const { startMs, endMs } = span(body);
  const rows = await addresses.funding(address, { fromMs: startMs, untilMs: endMs, signal }, 'follow');
  return rows && paid(rows);
}

const DOLLAR = 0;
const dollarsOf = (coins: readonly { readonly token: number | null; readonly total: Amount }[]): string =>
  formatAmount(coins.reduce((all, { token, total }) => (token === DOLLAR ? all + total : all), ZERO));
/** With loans against coins nothing public says how much stood behind anything. */
const keptAs = (money: RealMoney): 'apart' | 'together' | null =>
  money === 'by list' ? 'apart' : money === 'together' ? 'together' : null;

/** What came to their money or left it: to what stands behind their futures alone, and to all their dollars. Null: nobody knows how much. */
function partMoves(moves: readonly RealMarginMove[], fills: readonly RealFill[], pairs: RealCoins['pairs'] | null) {
  const futures = ({ perpDelta, dexDeltas }: RealMarginMove): Amount | null =>
    perpDelta === null || dexDeltas === undefined ? perpDelta : Object.values(dexDeltas).reduce((all, one) => all + one, ZERO);
  // Whoever buys a coin has fewer dollars, whoever sells it has more, and a futures trade moves none.
  const traded = fills.flatMap(({ coin, side, price, size, fee, feeCoin, atMs }) => {
    if (isFuture(coin)) return [];
    const pair = pairs?.get(coin);
    const paid = pair?.paidIn === DOLLAR ? mul(size, price) : ZERO;
    const cost = feeCoin === ASSET ? fee : ZERO;
    return [{ atMs, futures: ZERO, dollars: pair === undefined ? null : (side === 'buy' ? -paid : paid) - cost }];
  });
  const told = (amount: Amount | null) => (amount === null ? null : formatAmount(amount));
  return [...moves.map((move) => ({ atMs: move.atMs, futures: futures(move), dollars: move.unifiedDelta })), ...traded]
    .sort((a, b) => a.atMs - b.atMs)
    .map(({ atMs, futures, dollars }) => ({ atMs, futures: told(futures), dollars: told(dollars) }));
}

async function account({ addresses, dexs }: TraderPastOptions, body: Body, opts: Opts): Promise<unknown> {
  if (addresses === null) throw new AddressReaderError('closed', 'no public account is read here');
  const address = AddressReader.address(text(body, 'address'));
  if (address === null) throw new Asked('that is no address');
  const { startMs, endMs } = span(body);
  // Hourly payments of months take minutes. Whoever wants the trades first asks for those by themselves, in `funding`.
  const isLater = body.funding === 'later';
  // What they hold is read before their trades, so whoever compares the two misses none that was made in between.
  const lists = await addresses.states(address, ['', ...dexs], { turn: 'follow', ...opts });
  const openAtMs = Math.min(...lists.map(({ atMs }) => atMs ?? Number.NaN));
  if (!Number.isFinite(openAtMs)) throw new AddressReaderError('unreadable', 'nothing says when that was');
  const movesFromMs = Math.max(0, startMs - BEFORE_MS);
  const [{ knownFromMs, fills }, record, moves, role, others, partly, money, coins] = await Promise.all([
    tradesOf(addresses, address, { startMs, endMs, opts }),
    addresses.record(address, 'follow', opts),
    addresses.moves(address, movesFromMs, { turn: 'follow', ...opts }),
    addresses.role(address, 'follow', opts),
    addresses.others(address, 'follow', opts),
    addresses.marginMoves(address, movesFromMs, { turn: 'follow', ...opts }),
    addresses.money(address, 'follow', opts),
    addresses.spot(address, 'follow', opts),
  ]);
  const isQuiet = role.is === 'account' && others.length > 0 && !fills.some(({ atMs }) => atMs >= startMs && atMs < endMs);
  const elsewhere = isQuiet ? await elsewhereOf(addresses, address, { startMs, opts }) : [];
  const pairs = fills.every(({ coin }) => isFuture(coin)) ? null : (await addresses.coins()).pairs;
  const open = lists.flatMap(({ positions }) => positions.map(({ coin, size }) => ({ coin, size: formatAmount(size) })));
  const funding =
    isLater || (fills.length === 0 && open.length === 0)
      ? []
      : await addresses.funding(address, { fromMs: Math.floor(startMs / DAY_MS) * DAY_MS, untilMs: endMs, ...opts }, 'follow');
  return {
    knownFromMs,
    // Whose key it is stays here, and so do the addresses of the other accounts of whoever trades from this one.
    role: role.is,
    others: others.length,
    elsewhere,
    // Those after the end are told as well: only with them does it show whether the last one is there.
    fills: madeOf(fills),
    open,
    openAtMs,
    funding: funding && paid(funding),
    worth: record.points.map(({ atMs, worth, made }) => ({ atMs, worth: formatAmount(worth), made: formatAmount(made) })),
    // Beside a line of an unknown kind the others still say when money came. What it hides shows in the worth.
    moves: [...(moves.older ?? []), ...moves.lines].map(({ atMs, worth }) => ({ atMs, worth: formatAmount(worth) })),
    purse: {
      kept: keptAs(money),
      dollars: dollarsOf(coins),
      // A move before the first one that is read would look like money from nowhere.
      futures: record.futures.flatMap(({ atMs, worth, made }) =>
        worth === undefined || atMs < movesFromMs ? [] : [{ atMs, worth: formatAmount(worth), made: formatAmount(made) }],
      ),
      moves:
        partly &&
        partMoves(
          partly,
          fills.filter(({ atMs }) => atMs >= movesFromMs),
          pairs,
        ),
    },
  };
}

/** What they hold this moment, over the open line: it takes nothing from what the exchange answers in a minute. */
async function standing({ addresses }: TraderPastOptions, body: Body, signal: AbortSignal): Promise<unknown> {
  if (addresses === null) throw new AddressReaderError('closed', 'no public account is read here');
  const address = AddressReader.address(text(body, 'address'));
  if (address === null) throw new Asked('that is no address');
  const { atMs, money, lists, coins } = await addresses.account(address, { signal });
  return {
    atMs,
    kept: keptAs(money),
    dollars: dollarsOf(coins),
    futures: formatAmount(lists.reduce((all, { worth }) => all + worth, ZERO)),
    open: lists.flatMap(({ positions }) =>
      positions
        .filter(({ size }) => size !== ZERO)
        // Both are below zero for a short.
        .map(({ coin, size, value }) => ({ coin, size: formatAmount(size), price: formatAmount(div(value, size, 'half-up')) })),
    ),
  };
}

/** Their trades since a moment, and what came to their money or left it. Null: more than one answer tells, and one with a hole would be wrong. */
async function trades({ addresses }: TraderPastOptions, body: Body, signal: AbortSignal): Promise<unknown> {
  if (addresses === null) throw new AddressReaderError('closed', 'no public account is read here');
  const address = AddressReader.address(text(body, 'address'));
  if (address === null) throw new Asked('that is no address');
  const [fromMs, movesFromMs] = [time(body, 'fromMs'), time(body, 'movesFromMs')];
  const [{ lines, truncated }, moves] = await Promise.all([
    addresses.fillsByTime(address, { fromMs }, { turn: 'person', signal }),
    addresses.marginMoves(address, movesFromMs, { turn: 'person', signal }),
  ]);
  return { fills: truncated ? null : madeOf(lines), moves: moves && partMoves(moves, [], null) };
}

/** Half of what lies between the best buyer and the best seller, in basis points of the price in the middle. */
function gapOf({ bids, asks }: VenueBook): Amount | null {
  const [bid, ask] = [bids[0]?.price, asks[0]?.price];
  return bid && ask && ask > bid ? ((ask - bid) * 10_000n * SCALE) / (ask + bid) : null;
}

/** A coin and one side of a prediction have other names. */
const isFuture = (coin: string): boolean => coin.includes(':') || !/[@/#+]/.test(coin);
/** Whether the exchange had this market among those that can be followed here. */
const isOurs = (coin: string, dexs: readonly string[]): boolean =>
  coin.includes(':') ? dexs.includes(coin.slice(0, coin.indexOf(':'))) : isFuture(coin);

async function markets({ listed, book, dexs }: TraderPastOptions, body: Body): Promise<unknown> {
  const { coins } = body;
  if (!Array.isArray(coins) || coins.length > COINS_MOST) throw new Asked('coins is not a list of markets');
  const wanted = new Set(coins.map(String));
  const all = listed();
  // Before the list is there, every market would look as if it were gone.
  if (all.length === 0) throw new MarketReaderError('down', 'the list of markets is not there yet');
  const here = new Set(all.map(({ coin }) => coin));
  const gone = [...wanted].filter((coin) => !here.has(coin) && isOurs(coin, dexs));
  const found = await Promise.all(
    all
      .filter(({ coin }) => wanted.has(coin))
      .map(async (one) => {
        const { coin, dex, onlyIsolated, szDecimals, feeTerms, tiers } = practiceMarket(one);
        // What somebody pays who has traded nothing yet.
        const fee = marketFeeRate({ known: true, value: tierAt(ZERO).taker }, feeTerms);
        const gap = await book(coin).then(
          ({ value }) => gapOf(value),
          () => null,
        );
        return {
          coin,
          lotDecimals: szDecimals,
          exchangeFeeBps: fee.known ? formatAmount(fee.value) : null,
          gapBps: gap === null ? null : formatAmount(gap),
          gone: false,
          // Other market lists have money of their own, and on some markets of the exchange's own list each position has.
          margin: onlyIsolated || dex !== null ? 'own' : 'shared',
          steps: tiers.map(({ fromNotional, maxLeverageBps, maintenanceRate, maintenanceDeduction }) => ({
            from: formatAmount(fromNotional),
            mostLeverage: formatAmount((BigInt(maxLeverageBps) * SCALE) / BigInt(BPS_PER_X)),
            keep: formatAmount(maintenanceRate),
            less: formatAmount(maintenanceDeduction),
          })),
        };
      }),
  );
  return [
    ...found,
    ...gone.map((coin) => ({ coin, lotDecimals: 0, exchangeFeeBps: null, gapBps: null, gone: true, margin: 'own', steps: [] })),
  ];
}

async function bars({ prices }: TraderPastOptions, body: Body, signal: AbortSignal): Promise<unknown> {
  const { startMs, endMs } = span(body);
  const [coin, interval] = [text(body, 'coin'), text(body, 'interval')];
  // What opens at the end is still open.
  const rows = await prices.pastCandles({ coin, interval, startMs, endMs: endMs - 1, signal, turn: 'follow' });
  return rows.map(({ openMs, open, high, low, close }) => [openMs, open, high, low, close]);
}

/** What a long paid to a short each hour, for everybody. One read: whoever wants more hours than it tells asks for a shorter time. */
async function rates({ prices }: TraderPastOptions, body: Body, signal: AbortSignal): Promise<unknown> {
  const coin = text(body, 'coin');
  const { rows, isFull } = await prices.pastFunding({ coin, ...span(body), signal });
  if (isFull) throw new Asked('that is longer than one read');
  return rows.map(({ timeMs, rate }) => ({ coin, atMs: timeMs, rate }));
}

/**
 * A trader's months take minutes. When whoever asked is gone before the answer, mostly because svc-follow started again with a new version, the
 * reading goes on for a while, and the same question finds it. Begun anew each time, it never ended on a day with a new version every few minutes.
 */
class Readings {
  private readonly all = new Map<
    string,
    { readonly answer: Promise<unknown>; readonly stop: AbortController; readonly kept: KeptReading | undefined; asking: number }
  >();

  constructor(
    private readonly staysMs: number,
    private readonly kept: TraderPastOptions['kept'],
  ) {}

  async ask(question: string, signal: AbortSignal, read: (opts: Opts) => Promise<unknown>): Promise<unknown> {
    const one = this.all.get(question) ?? this.begin(question, read);
    one.asking += 1;
    const left = () => {
      one.asking -= 1;
      const timer = setTimeout(() => {
        if (one.asking === 0) this.end(question, one);
      }, this.staysMs);
      timer.unref();
    };
    if (signal.aborted) left();
    else signal.addEventListener('abort', left, { once: true });
    const answer = await one.answer;
    // It arrives, so nobody needs it any more.
    if (!signal.aborted) {
      this.end(question, one);
      one.kept?.over();
    }
    return answer;
  }

  private begin(question: string, read: (opts: Opts) => Promise<unknown>) {
    const stop = new AbortController();
    const kept = this.kept?.begin(question);
    const one = { answer: read({ signal: stop.signal, ...(kept ? { once: kept.once } : {}) }), stop, kept, asking: 0 };
    this.all.set(question, one);
    one.answer.catch((error: unknown) => {
      this.end(question, one);
      // An answer nobody can read would be told again each time.
      if (error instanceof AddressReaderError && error.code === 'unreadable') kept?.over();
    });
    return one;
  }

  private end(question: string, one: { readonly stop: AbortController }): void {
    if (this.all.get(question) === one) this.all.delete(question);
    one.stop.abort();
  }
}

/** Answers what begins with `TRADER_PAST`. False: it is somebody else's. */
export function traderPast(options: TraderPastOptions): (req: http.IncomingMessage, res: http.ServerResponse) => boolean {
  const readings = new Readings(options.staysMs ?? STAYS_MS, options.kept);
  const does: Readonly<Record<string, (body: Body, signal: AbortSignal) => Promise<unknown>>> = {
    account: (body, signal) =>
      readings.ask(JSON.stringify([body.address, body.startMs, body.endMs, body.funding]), signal, (opts) => account(options, body, opts)),
    standing: (body, signal) => standing(options, body, signal),
    trades: (body, signal) => trades(options, body, signal),
    funding: (body, signal) => funding(options, body, signal),
    rates: (body, signal) => rates(options, body, signal),
    markets: (body) => markets(options, body),
    bars: (body, signal) => bars(options, body, signal),
  };
  return (req, res) => {
    if (!req.url?.startsWith(TRADER_PAST)) return false;
    const left = new AbortController();
    res.once('close', () => left.abort());
    const say = (status: number, answer: unknown) => {
      if (!res.headersSent && !res.destroyed) res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
    };
    if (!isFromHere(req)) {
      say(403, { error: 'only for this machine' });
      return true;
    }
    const name = req.url.slice(TRADER_PAST.length);
    const act = req.method === 'POST' && Object.hasOwn(does, name) ? does[name] : undefined;
    void (async () => {
      if (!act) return say(404, { error: 'not_found' });
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > BODY_MOST) return say(413, { error: 'refused' });
        chunks.push(chunk);
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Asked('that is no question');
      say(200, await act({ ...body }, left.signal));
    })().catch((error: unknown) => {
      if (error instanceof Asked || error instanceof SyntaxError) return say(400, { error: 'refused' });
      if (error instanceof AddressReaderError || error instanceof MarketReaderError)
        return say(error.code === 'refused' ? 400 : 503, { error: error.code });
      return say(500, { error: 'failed' });
    });
    return true;
  };
}
