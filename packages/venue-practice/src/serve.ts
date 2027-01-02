import http from 'node:http';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { AddressReader, type AddressReaderOptions } from '@intafaced/address-reader';
import { MarketReader, type MarketReaderOptions, type RealMarket } from '@intafaced/market-reader';
import { PRACTICE_VENUE_ID, type UserVenueDepositRoute } from '@intafaced/venue-contracts';
import { deployedMarketTerms, userVenueHandler } from '@intafaced/venue-hyperliquid';
import { startChainDeposits } from '@intafaced/venue-sim';
import { CandleFile } from './candle-file.js';
import { hyperliquidInfo } from './hyperliquid-face.js';
import { InterestFile } from './interest-file.js';
import { ReadingFile } from './reading-file.js';
import { symbolOf, type ListedCoin } from './market.js';
import { pastDoor } from './past-door.js';
import { ratesOfMany } from './rates.js';
import { PracticeStore } from './store.js';
import { tapeCandles } from './tape/candles.js';
import { TradeTape } from './tape/tape.js';
import { traderPast } from './trader-past.js';
import { PracticeVenue } from './venue.js';

/** Its own id: a person's account, orders and sessions on another exchange are never mixed with these. */
export { PRACTICE_VENUE_ID };
const TICK_MS = 1_000;
const LISTING_AGAIN_MS = 5_000;
const LISTING_EVERY_MS = 600_000;
const LOAN_RATE_EVERY_MS = 600_000;
const REPORT_EVERY_MS = 60_000;
const COPY_EVERY_MS = 3_600_000;
/** Longer than any order takes that waits for nothing more. */
const LAST_ANSWERS_MS = 2_000;

export interface PracticeServerOptions {
  readonly host: string;
  readonly port: number;
  readonly appEnv: string | null | undefined;
  readonly betaPosture?: string | null;
  readonly chainId: number;
  /** The TEST chain dollars come in from and go out to, and its node on this machine. Null: play money stays in the account. */
  readonly chain?: {
    readonly route: UserVenueDepositRoute;
    readonly rpcUrl: string;
    readonly isTestWallet: (address: string) => Promise<boolean>;
  } | null;
  /** The one file that holds every practice account. */
  readonly file: string;
  /** Where a whole copy of that file is kept, at most an hour old, for a backup to take. */
  readonly copy?: string | null;
  /** Where the real market's closed candles are kept, and what is there of a trader's past that is still being read, so that a restart reads none of it again. */
  readonly candles?: string | null;
  /** Where the open interest of every market is noted, eight days of it. Null: its change can't be told. */
  readonly interest?: string | null;
  /** The folder in which every public trade of the real market is written down. Null: none is, and there are no candles of a few seconds. */
  readonly tape?: string | null;
  readonly start: string;
  /** The real market's own names, or null for every market it lists. */
  readonly coins: readonly string[] | null;
  readonly dexs: readonly string[];
  readonly noStart?: readonly string[];
  /** Whether dollars are lent on coins here. Off until somebody says so: what was lent before still costs its interest and can be paid back. */
  readonly lends?: boolean;
  /** As the real exchange: a stop sent with an entry waits until that has filled whole. Only on a made-up market, never where a person trades. */
  readonly exitsWaitForWholeEntry?: boolean;
  readonly log?: (line: Record<string, unknown>) => void;
  readonly reader?: Omit<MarketReaderOptions, 'events' | 'dexs' | 'warn' | 'kept'>;
  /** How a public account of the real exchange is read. Null: none can be copied here. */
  readonly addresses?: Omit<AddressReaderOptions, 'allowance'> | null;
}

export function listedOf({ dex, deployerFeeScale, growthMode, ...m }: RealMarket): ListedCoin {
  if (dex === null) return { ...m, dex };
  const terms = deployedMarketTerms({ deployerFeeScale, growthMode });
  return { ...m, dex: dex.fullName, ...(terms.known ? { feeTerms: terms.value } : {}) };
}

const tapeLine = (tape: TradeTape | null) => {
  if (!tape) return null;
  const { days: _, ...rest } = tape.status();
  return rest;
};

/** It says how something changed and moves no money, so a file that can't be opened stops no trading: then nothing is told of it. */
function openInterestFile(path: string | null | undefined, warn: (message: string) => void): InterestFile | null {
  if (!path) return null;
  try {
    return new InterestFile(path);
  } catch (error) {
    warn(`the open interest is not noted: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** It keeps what is public and moves no money, so a folder that can't be opened stops no trading. */
function tradeTape(dir: string | null | undefined, warn: (message: string) => void): TradeTape | null {
  if (!dir) return null;
  try {
    return new TradeTape({ dir, warn });
  } catch (error) {
    warn(`no trade is written down: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

export async function startPracticeServer(
  options: PracticeServerOptions,
): Promise<{ readonly server: http.Server; readonly venue: PracticeVenue; readonly url: string; close(): Promise<void> }> {
  const { host } = options;
  if (host !== '127.0.0.1' && host !== '::1' && host !== 'localhost')
    throw new Error(`practice trading listens on loopback only, not ${host}`);
  if (options.exitsWaitForWholeEntry && options.reader?.fetch === undefined)
    throw new Error('only a test on a made-up market leaves the parts of an order to the trading service: here people trade');
  const log = options.log ?? ((line) => process.stdout.write(`${JSON.stringify(line)}\n`));
  const warn = (message: string) => log({ level: 'warn', msg: 'practice.warning', message });
  const store = new PracticeStore(options.file);
  const candles = options.candles ? new CandleFile(options.candles) : null;
  const readings = options.candles ? new ReadingFile(options.candles) : null;
  const interest = openInterestFile(options.interest, warn);
  const tape = tradeTape(options.tape, warn);
  const reader: MarketReader = new MarketReader({
    ...options.reader,
    dexs: options.dexs,
    warn,
    kept: candles,
    tape,
    events: {
      onBook: (book) => venue.onBook(book),
      onTrades: (coin, trades) => venue.onTrades(coin, trades),
      onPrices: (prices) => venue.onPrices(prices),
      onAway: (coins, why) => {
        venue.onAway(coins, why);
        log({ level: 'warn', msg: 'practice.prices_away', coins: coins.length > 8 ? coins.length : coins, why });
      },
    },
  });
  // It asks at the same internet address as the prices, so what it asks is counted with them and has a share of its own.
  const addresses = options.addresses === null ? null : new AddressReader({ ...options.addresses, allowance: reader });
  const venue = new PracticeVenue({
    id: PRACTICE_VENUE_ID,
    displayName: 'Practice',
    appEnv: options.appEnv,
    betaPosture: options.betaPosture ?? null,
    chainId: options.chainId,
    deposit: options.chain?.route ?? null,
    clock: () => new Date(),
    store,
    markets: store.listing(),
    history: {
      wideBook: (want) => reader.wideBook(want),
      candles: (want) => reader.candles(want),
      candlesSoFar: (want) => reader.candlesSoFar(want),
      fundingHistory: (want) => reader.fundingHistory(want),
      ...(addresses ? { ratesOfMany: (want) => ratesOfMany(addresses, want) } : {}),
    },
    start: parseAmount(options.start),
    noStart: options.noStart ?? [],
    lends: options.lends ?? false,
    exitsWaitForWholeEntry: options.exitsWaitForWholeEntry ?? false,
    addresses,
    interest,
    warn,
    followBooks: (coins) => reader.followBooks(coins),
    took: (what, line) => log({ msg: `practice.${what}`, ...line }),
  });

  let listed: readonly ListedCoin[] = store.listing();
  let again: NodeJS.Timeout | null = null;
  const wanted = options.coins === null ? null : new Set(options.coins);
  const listMarkets = async (): Promise<void> => {
    let next = LISTING_EVERY_MS;
    try {
      const markets = (await reader.markets()).filter((m) => wanted === null || wanted.has(m.coin)).map(listedOf);
      if (closed) return;
      store.keepListing(markets);
      listed = markets;
      venue.list(markets);
      reader.watch(venue.coins());
    } catch (error) {
      next = LISTING_AGAIN_MS;
      warn(`the real market's list was not read: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!closed) again = setTimeout(() => void listMarkets(), next);
  };

  let rateAgain: NodeJS.Timeout | null = null;
  /** Before each full hour ends its rate is known. Nobody asks while nothing is lent and nothing is owed. */
  const readLoanRate = async (): Promise<void> => {
    let next = LOAN_RATE_EVERY_MS;
    try {
      if (options.lends || store.anyOwed()) {
        const yearly = await reader.loanRate();
        if (!closed) venue.onLoanRate(yearly);
      }
    } catch (error) {
      next = LISTING_AGAIN_MS;
      warn(`what a loan costs was not read: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!closed) rateAgain = setTimeout(() => void readLoanRate(), next);
  };

  const answer = userVenueHandler(venue, {
    chainId: options.chainId,
    deposit: options.chain ? { ...options.chain.route, namesAccount: true } : null,
    source: { kind: 'practice', recording: null, trader: null, misses: () => [] },
  });
  const past = pastDoor({
    reader,
    isReal: options.reader?.fetch === undefined,
    clock: Date.now,
    coins: () => venue.coins(),
    widestStops: () => venue.widestStops(),
    seconds: async (ask) => (options.tape && tape ? tapeCandles(options.tape, ask, Date.now()) : null),
    market: async (coin) => {
      const best = await venue.book(symbolOf(coin), 1).then(
        ({ value }) => value,
        () => null,
      );
      const px = (side: readonly { readonly price: bigint }[] | undefined) => (side?.[0] ? formatAmount(side[0].price) : null);
      return { sizeDecimals: venue.sizeDecimalsOf(coin), bid: px(best?.bids), ask: px(best?.asks) };
    },
  });
  const followed = traderPast({
    addresses,
    prices: reader,
    listed: () => listed,
    book: (coin) => venue.book(symbolOf(coin), 1),
    dexs: options.dexs,
    kept: readings,
  });
  const info = hyperliquidInfo(venue, warn);
  const asked = new Set<http.ServerResponse>();
  const server = http.createServer((req, res) => {
    asked.add(res);
    res.once('close', () => asked.delete(res));
    if (req.method === 'POST' && req.url === '/info') void info(req, res);
    else if (!past(req, res) && !followed(req, res)) answer(req, res);
  });
  /** Until everybody who asked something has the answer. A stream has begun its own and never ends, so nobody waits for that. */
  const answered = async (): Promise<void> => {
    let late: NodeJS.Timeout | undefined;
    const open = [...asked].filter((res) => !res.headersSent || res.writableEnded);
    await Promise.race([
      Promise.all(open.map((res) => new Promise<void>((done) => res.once('close', done)))),
      new Promise<void>((done) => (late = setTimeout(done, LAST_ANSWERS_MS))),
    ]);
    clearTimeout(late);
  };
  const chain = options.chain;
  const excluded = new Set(options.noStart?.map((a) => a.toLowerCase()));
  const stopChain = chain
    ? await startChainDeposits({
        sim: venue,
        route: chain.route,
        rpcUrl: chain.rpcUrl,
        paid: store.payments,
        makesDollars: true,
        log,
        feeCoins: { ...store.feeCoins, eligible: async (address) => !excluded.has(address.toLowerCase()) && chain.isTestWallet(address) },
      })
    : null;
  const ticker = setInterval(() => venue.tick(), TICK_MS);
  const reporter = setInterval(
    () => log({ msg: 'practice.minute', ...reader.status(), away: reader.status().away.length, line: reader.line(), tape: tapeLine(tape) }),
    REPORT_EVERY_MS,
  );
  let closed = false;
  let copying: Promise<void> | null = null;
  const keepCopy = () => {
    if (closed || !options.copy || copying) return;
    const target = options.copy;
    const run = store
      .copyTo(target)
      .catch((error) => {
        warn(`the accounts were not copied for the backup: ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        if (copying === run) copying = null;
      });
    copying = run;
  };
  keepCopy();
  const copier = setInterval(keepCopy, COPY_EVERY_MS);
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    stopChain?.();
    clearInterval(ticker);
    clearInterval(reporter);
    clearInterval(copier);
    if (again) clearTimeout(again);
    if (rateAgain) clearTimeout(rateAgain);
    const gone = new Promise<void>((resolve) => server.close(() => resolve()));
    // An order may wait for its live book: it is refused, and its owner hears that before the connection goes.
    venue.stopWaiting();
    await answered();
    addresses?.close();
    reader.close();
    const taped = tape?.close();
    candles?.close();
    readings?.close();
    interest?.close();
    server.closeAllConnections();
    await gone;
    await venue.settleFunding();
    await taped;
    await copying;
    store.close();
  };
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, host, () => resolve());
  });
  await listMarkets();
  void readLoanRate();
  // The first who has no address of their own finds a few books there already.
  if (addresses) void venue.borrowedBooks();
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : options.port;
  return { server, venue, url: `http://${host}:${port}`, close };
}
