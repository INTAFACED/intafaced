import { join } from 'node:path';
import { privateKeyToAccount } from 'viem/accounts';
import { keccak256, toHex } from 'viem';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, UserVenueAccount, VenueIntent, VenueSigner, VenueSubmitOutcome } from '@intafaced/venue-contracts';
import type { ListedCoin } from './market.js';
import type { RealBook, RealHistory, RealTrade } from './engine.js';
import { practiceTypedData } from './signing.js';
import type { KeptInterest } from './interest-file.js';
import { PracticeStore } from './store.js';
import { PracticeVenue, type PublicReads } from './venue.js';
import { ownDir } from './workspace.testkit.js';

export const a = (value: string): Amount => parseAmount(value);
export const f = (value: Amount): string => formatAmount(value);
export const BTC = 'BTC-PERP';
const CHAIN_ID = 421_614;
/** Made up: no chain and no token stands behind it in a test. */
const DEPOSIT = {
  chainId: 84_532,
  token: `0x${'5d'.repeat(20)}`,
  tokenDecimals: 6,
  address: `0x${'de'.repeat(20)}`,
  asset: 'USDC',
  network: 'TEST chain',
};

export const COINS: readonly ListedCoin[] = [
  {
    coin: 'BTC',
    dex: null,
    szDecimals: 5,
    maxLeverage: 40,
    onlyIsolated: false,
    marginTiers: [
      { from: '0', maxLeverage: 40 },
      { from: '150000000', maxLeverage: 20 },
    ],
  },
  { coin: 'HYPE', dex: null, szDecimals: 2, maxLeverage: 10, onlyIsolated: false, marginTiers: [{ from: '0', maxLeverage: 10 }] },
  {
    coin: 'xyz:TSLA',
    dex: 'XYZ',
    szDecimals: 3,
    maxLeverage: 10,
    onlyIsolated: true,
    marginTiers: [{ from: '0', maxLeverage: 10 }],
    feeTerms: { feeTimes: parseAmount('0.2'), rebateTimes: parseAmount('0.1') },
  },
];

/** Never a real key: made here from a word, for a test that signs. */
export const person = (word: string) => {
  const wallet = privateKeyToAccount(keccak256(toHex(`practice test ${word}`)));
  const account: UserVenueAccount = { venueId: 'practice', owner: wallet.address, subAccount: null };
  const signer: VenueSigner = { role: 'owner', address: wallet.address };
  return { wallet, account, signer };
};
export type Person = ReturnType<typeof person>;

export interface World {
  now: number;
  venue: PracticeVenue;
  readonly path: string;
  readonly warnings: string[];
  readonly rates: { timeMs: number; rate: string; premium: string | null }[];
  /** The real market's book in wide steps, by its coin and its figures: "BTC 3". */
  readonly wide: Map<string, RealBook>;
  readonly opens: { openMs: number; open: string; high: string; low: string; close: string; volume: string }[];
  /** The coins whose candles never come. */
  readonly silent: Set<string>;
  /** Until when the candles held of a coin are whole; without one, up to now. */
  readonly heldToMs: Map<string, number>;
  /** With `onlyNeeded`: the coins whose book the venue asked for last, and whether a book asked for comes at once. */
  readonly books: { followed: readonly string[]; come: boolean };
  /** `between` gets the file while no venue has it. */
  restart(between?: () => void): void;
  close(): void;
  /** Whether this address stands anywhere in the file. */
  knows(address: string): boolean;
  /** The whole file as a backup takes it, while the venue goes on. */
  copy(): Promise<string>;
  /** One level each side, `gap` apart, unless whole sides are given. */
  book(coin: string, at: { readonly bid: string; readonly ask: string; readonly size?: string }): void;
  prices(coin: string, mark: string, oracle?: string): void;
  live(coin: string, at: { readonly bid: string; readonly ask: string; readonly mark?: string }): void;
  /** What rests behind the live book: `at` gives a price so far from the middle, and each step holds `size`. The first one holds the live book too. */
  behind(coin: string, at: (away: number) => string, size: string): void;
  trade(coin: string, print: Omit<RealTrade, 'id' | 'timeMs'> & { readonly id?: string }): void;
}

export function world(
  over: {
    readonly path?: string;
    readonly venueId?: string;
    readonly start?: string;
    readonly now?: string;
    readonly addresses?: PublicReads;
    readonly history?: Partial<RealHistory>;
    /** The venue hears only the books it asks for, each from the newest one on, as the real reader hands them over. */
    readonly onlyNeeded?: boolean;
    readonly interest?: KeptInterest;
    readonly lends?: boolean;
  } = {},
): World {
  const path = over.path || join(ownDir('practice-'), 'accounts.sqlite');
  let store = new PracticeStore(path);
  let trades = 0;
  const time = { now: Date.parse(over.now ?? '2026-12-22T10:10:00Z') };
  const newest = new Map<string, RealBook>();
  const kept: Pick<World, 'warnings' | 'rates' | 'opens' | 'wide' | 'silent' | 'heldToMs' | 'books'> = {
    warnings: [],
    rates: [],
    opens: [],
    wide: new Map(),
    silent: new Set(),
    heldToMs: new Map(),
    books: { followed: [], come: true },
  };
  const hand = (coin: string) => {
    const book = newest.get(coin);
    if (book && kept.books.come && kept.books.followed.includes(coin)) w.venue.onBook(book);
  };
  const followBooks = (coins: readonly string[]) => {
    const before = kept.books.followed;
    kept.books.followed = coins;
    for (const coin of coins) if (!before.includes(coin)) hand(coin);
  };
  const open = () =>
    new PracticeVenue({
      id: over.venueId ?? 'practice',
      displayName: 'Practice',
      appEnv: 'test',
      chainId: CHAIN_ID,
      deposit: DEPOSIT,
      clock: () => new Date(time.now),
      store,
      markets: COINS,
      start: a(over.start ?? '10000'),
      addresses: over.addresses ?? null,
      interest: over.interest ?? null,
      lends: over.lends ?? false,
      warn: (message) => kept.warnings.push(message),
      ...(over.onlyNeeded ? { followBooks } : {}),
      history: {
        candles: async ({ coin }) => (kept.silent.has(coin) ? new Promise(() => undefined) : kept.opens),
        candlesSoFar: async ({ coin, endMs }) =>
          kept.silent.has(coin) ? new Promise(() => undefined) : { rows: kept.opens, wholeToMs: kept.heldToMs.get(coin) ?? endMs },
        fundingHistory: async ({ startMs }) => kept.rates.filter((r) => r.timeMs >= startMs),
        wideBook: async ({ coin, figures }) => {
          const book = kept.wide.get(`${coin} ${figures}`);
          if (!book) throw new Error('no answer');
          return book;
        },
        ...over.history,
      },
    });
  const w: World = {
    get now() {
      return time.now;
    },
    set now(at) {
      time.now = at;
    },
    venue: open(),
    path,
    ...kept,
    close: () => store.close(),
    knows: (address: string) => store.knows(address),
    restart(between) {
      store.close();
      between?.();
      store = new PracticeStore(path);
      kept.books.followed = [];
      w.venue = open();
    },
    async copy() {
      await store.copyTo(`${path}.copy`);
      return `${path}.copy`;
    },
    book(coin, { bid, ask, size = '100' }) {
      w.now += 1;
      const book = { coin, timeMs: w.now, bids: [{ px: bid, sz: size }], asks: [{ px: ask, sz: size }] };
      newest.set(coin, book);
      if (over.onlyNeeded) hand(coin);
      else w.venue.onBook(book);
    },
    prices(coin, mark, oracle = mark) {
      w.venue.onPrices({ coin, mark, oracle, dayOpen: null, funding: null, openInterest: null, dayBaseVolume: null, dayVolume: null });
    },
    live(coin, { bid, ask, mark = bid }) {
      w.book(coin, { bid, ask });
      w.prices(coin, mark);
    },
    behind(coin, at, size) {
      const steps = (sign: 1 | -1, by: number) => [1, 2, 3].map((n) => ({ px: at(sign * n * by), sz: size }));
      for (const [figures, by] of [
        [4, 0.002],
        [3, 0.01],
      ] as const)
        w.wide.set(`${coin} ${figures}`, { coin, timeMs: w.now, bids: steps(-1, by), asks: steps(1, by) });
    },
    trade(coin, print) {
      w.now += 1;
      w.venue.onTrades(coin, [{ id: `t${++trades}`, ...print, timeMs: w.now }]);
    },
  };
  return w;
}

let keys = 0;
export const key = (word = 'order'): string => `${word}:test:${++keys}`;

type Asked = Omit<Partial<PlaceUserOrderIntent>, 'amount' | 'price'> & { readonly amount: string };

export function order(side: 'buy' | 'sell', { amount, price, ...more }: Asked & { readonly price: string }): PlaceUserOrderIntent {
  return {
    kind: 'place_order',
    symbol: BTC,
    side,
    type: 'limit',
    timeInForce: 'GTC',
    price: a(price),
    amount: a(amount),
    reduceOnly: false,
    clientOrderKey: key(),
    builderFee: null,
    ...more,
  };
}

/** `price` is the worst price it may fill at. */
export const market = (side: 'buy' | 'sell', asked: Asked & { readonly price: string }) =>
  order(side, { type: 'market', timeInForce: 'IOC', ...asked });

/** A stop or a target that closes at the market, down to a tenth beyond its trigger. */
export const exit = (
  role: 'stop_loss' | 'take_profit',
  side: 'buy' | 'sell',
  { at, ...asked }: Asked & { readonly at: string },
): PlaceUserOrderIntent =>
  market(side, {
    price: String(Math.round(Number(at) * (side === 'sell' ? 0.9 : 1.1))),
    reduceOnly: true,
    trigger: { price: a(at), source: 'mark', role },
    ...asked,
  });

interface By {
  readonly signer?: Person;
  readonly landBy?: Date;
}

export async function signed(...[w, who, intent, { signer = who, landBy } = {}]: [w: World, who: Person, intent: VenueIntent, by?: By]) {
  const as: VenueSigner = signer === who ? who.signer : { role: 'agent', address: signer.wallet.address };
  const prepared = await w.venue.prepare(who.account, as, intent, landBy);
  // What the wallet is shown is built here once more: the venue takes the signature only if it is what it prepared.
  const signature = await signer.wallet.signTypedData(practiceTypedData(w.venue.venue.id, CHAIN_ID, prepared));
  return { prepared, signature: { digest: prepared.digest, signature, signedBy: signer.wallet.address } };
}

export async function send(...asked: Parameters<typeof signed>): Promise<VenueSubmitOutcome> {
  const { prepared, signature } = await signed(...asked);
  return asked[0].venue.submit(prepared, signature);
}

export async function money(w: World, who: Person): Promise<string> {
  const [balance] = (await w.venue.balances(who.account)).value;
  if (!balance) throw new Error('the practice account shows no balance');
  return f(balance.total);
}
export const openOf = async (w: World, who: Person) => (await w.venue.openOrders(who.account)).value;
export const positionOf = async (w: World, who: Person, symbol = BTC) =>
  (await w.venue.positions(who.account)).value.find((p) => p.symbol === symbol) ?? null;
export const fillsOf = async (w: World, who: Person) => (await w.venue.fills(who.account, new Date(0))).value;
