/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
/**
 * A made-up trader with the venue's own bookkeeping: positions, rounded results, fees, funding by the hour, daily volume, value over
 * time, blocks and orders. It shares no code with the service, so when both come to the same totals, that means something. Amounts are
 * whole numbers of 10^-12.
 */
const SCALE = 10n ** 12n;
const MICRO = 10n ** 6n;
const CENT = 10n ** 10n;
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const ZEROS = `0x${'0'.repeat(64)}`;

export const num = (text: string): bigint => {
  const m = /^(-)?(\d+)(?:\.(\d{1,12}))?$/.exec(text);
  if (!m) throw new Error(`not a number: ${text}`);
  const value = BigInt(m[2]!) * SCALE + BigInt(m[3] ?? 0) * 10n ** BigInt(12 - (m[3] ?? '').length);
  return m[1] ? -value : value;
};
export const str = (value: bigint): string => {
  const a = value < 0n ? -value : value;
  const part = (a % SCALE).toString().padStart(12, '0').replace(/0+$/, '');
  return `${value < 0n ? '-' : ''}${a / SCALE}${part ? `.${part}` : ''}`;
};
const abs = (v: bigint): bigint => (v < 0n ? -v : v);
const times = (a: bigint, b: bigint): bigint => (a * b) / SCALE;
const floorTo = (value: bigint, unit: bigint): bigint => {
  const q = value / unit;
  return (value < 0n && q * unit !== value ? q - 1n : q) * unit;
};
const cutTo = (value: bigint, unit: bigint): bigint => (value / unit) * unit;
const dates = new Map<number, string>();
function dateOf(t: number): string {
  const day = Math.floor(t / DAY);
  const known = dates.get(day);
  if (known) return known;
  const date = new Date(t).toISOString().slice(0, 10);
  dates.set(day, date);
  return date;
}

export const SPOT = '@107'; // HYPE/USDC
export const DEX_COIN = 'xyz:TSLA';
/** A market of another deployer that is counted in full, unlike the one above. */
export const FULL_COIN = 'xyz:GOLD';
/** A market whose results are paid in a coin that is no dollar, and which one. */
export const UNPRICED = 'unp:GOLD';
export const UNPRICED_IN = 'NOPRICE';
const paidIn = (coin: string): string => (coin === UNPRICED ? UNPRICED_IN : 'USDC');
/** `unit`: the last digit a price can have. */
export const MARKETS: Record<string, { szDecimals: number; unit: bigint }> = {
  BTC: { szDecimals: 5, unit: num('0.1') },
  ETH: { szDecimals: 4, unit: num('0.01') },
  [DEX_COIN]: { szDecimals: 3, unit: num('0.001') },
  [FULL_COIN]: { szDecimals: 4, unit: num('0.01') },
  [UNPRICED]: { szDecimals: 3, unit: num('0.001') },
  [SPOT]: { szDecimals: 2, unit: num('0.000001') },
};

/** A number from 0 to 1 that depends on nothing but the text. */
export function chance(text: string): number {
  let h = 2_166_136_261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16_777_619);
  h = Math.imul(h ^ (h >>> 15), 2_246_822_507);
  h = Math.imul(h ^ (h >>> 13), 3_266_489_909);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}

/** The number of the block is part of the hash. */
export function hashAt(t: number, number: number): string {
  const id = number.toString(16).padStart(20, '0');
  return `0x${id}04${Math.floor((t - Date.UTC(2023, 0, 1)) / 100)
    .toString(16)
    .padStart(8, '0')}${id.padStart(34, '7')}`;
}
const USUAL_RATE = num('0.0000125');
/** The funding rate of a market in an hour: mostly the usual one, now and then another, also below nothing. */
export function rateAt(coin: string, hour: number): bigint {
  const x = chance(`${coin} ${hour}`);
  return x < 0.6 ? USUAL_RATE : BigInt(Math.round((x - 0.75) * 400_000)) * 100n;
}

/** When a payment of funding is made: a moment after its hour. */
export const paidAt = (coin: string, hour: number): number => hour + 21 + Math.floor(chance(`t ${coin} ${hour}`) * 60);
/** What the venue publishes about its fees. The steps come early here, so that accounts cross them. */
export const SCHEDULE = {
  referralDiscount: '0.04',
  tiers: [
    { ntlCutoff: '0.0', cross: '0.00045', add: '0.00015', spotCross: '0.0007', spotAdd: '0.0004' },
    { ntlCutoff: '300000.0', cross: '0.0004', add: '0.00012', spotCross: '0.0006', spotAdd: '0.0003' },
    { ntlCutoff: '2000000.0', cross: '0.00035', add: '0.00008', spotCross: '0.0005', spotAdd: '0.0002' },
  ],
};
const CUTOFFS = SCHEDULE.tiers.map((tier) => num(tier.ntlCutoff));
/** The number a market has in an order. */
const ASSETS: Record<string, number> = {
  BTC: 0,
  ETH: 1,
  SOL: 2,
  HYPE: 3,
  'xyz:TSLA': 110_000,
  'xyz:GOLD': 110_001,
  'unp:GOLD': 120_000,
  '@107': 10_107,
};
/** An app that takes a fee and publishes no file. */
const QUIET = `0x${'8'.repeat(40)}`;

export interface TradeOptions {
  crossed?: boolean;
  /** Of the traded value, in basis points. */
  venueBps?: string;
  appBps?: string;
  app?: string;
  /** A piece of a TWAP order. Pieces of one order carry the same number. */
  twap?: number;
  /** A stop or a take-profit, which the venue sets off by itself. */
  trigger?: boolean;
  /** The trade happens, but the venue leaves it out of its lists. */
  hidden?: boolean;
  liquidated?: boolean;
  /** The order was signed some time before, and lay in the book until now. */
  resting?: boolean;
}

export interface Account {
  address: string;
  /** The venue's clock. */
  at: number;
  fills: any[];
  twaps: any[];
  funding: any[];
  ledger: any[];
  approved: string[];
  appFiles: Record<string, string>;
  state: any;
  dexStates: Record<string, any>;
  /** The venue's own history of staking. */
  stakes: any[];
  days: any[];
  portfolio: [string, any][];
  twapOrders: any[];
  /** The same transfers in the list of the address on the other side, by hash. */
  otherSide: Record<string, any[]>;
  /** What the address signed, the latest first. */
  signed: any[];
  /** Deposits and withdrawals on Arbitrum, by hash. */
  arbitrum: Record<string, { t: number; out: boolean; who: string; nonce: number; amounts: string[] }>;
  /** Lowest, highest and last price, by market and day. */
  candles: Record<string, Record<string, [string, string, string]>>;
}

/** What really happened, for each row of a record. */
export interface Truth {
  readonly t: number;
  readonly kind: 'trade' | 'funding' | 'transfer';
  /** Number of the trade, or hash. */
  readonly id: string;
  /** For a transfer: its type. */
  readonly coin: string;
  readonly side: 'buy' | 'sell' | null;
  readonly size: bigint;
  readonly price: bigint;
  readonly venueFee: bigint;
  readonly appFee: bigint;
  readonly feeToken: string;
  /** Of a trade: the result of what it closed. Of the rest: what came in or went out. */
  readonly amount: bigint;
  readonly token: string;
  /** Of a transfer: who is on the other side, and what the row is called. */
  readonly other: string | null;
  readonly row: string;
  /** To or from a vault or staking. */
  readonly place: boolean;
  /** Of a transfer: what it cost, coin by coin. */
  readonly fees: readonly (readonly [string, bigint])[];
  /** After it: USDC without the result of open positions, coins, positions. */
  readonly wallet: bigint;
  readonly coins: bigint;
  readonly held: ReadonlyMap<string, bigint>;
  /** What those positions cost, and what lies in the vault and in staking. */
  readonly costs: ReadonlyMap<string, bigint>;
  readonly vault: bigint;
  readonly staked: bigint;
}

/** Why the exchange changed a balance. */
export type Why =
  | 'paid_in'
  | 'paid_out'
  | 'to_vaults'
  | 'from_vaults'
  | 'to_staking'
  | 'from_staking'
  | 'given'
  /** The traded value itself. Less what the open position cost, it is what closed trades made. */
  | 'perps'
  | 'funding'
  | 'perps_venue_fees'
  | 'perps_app_fees'
  | 'bought'
  | 'sold'
  | 'paid_for_coins'
  | 'got_for_coins'
  | 'coin_venue_fees'
  | 'coin_app_fees'
  | 'transfer_fees';
/** One line in the exchange's own books, written down at the moment it changed the balance. */
export interface Booked {
  readonly t: number;
  readonly coin: string;
  readonly amount: bigint;
  readonly why: Why;
  /** Of a transfer: its hash. */
  readonly id: string;
}

/** The last prices of the venue, where it has others than those of one trader. */
export type Closes = Readonly<Record<string, string>> | ((coin: string, midnight: number) => string);

/** A record ends at the last midnight at least an hour past. */
export const endOf = (now: number): number => Math.floor((now - HOUR) / DAY) * DAY;

interface Position {
  size: bigint;
  /** What was paid for it, signed. */
  cost: bigint;
  mark: bigint;
}
/** What an account had from a moment on. */
interface Had {
  readonly t: number;
  readonly cash: bigint;
  readonly coins: bigint;
  readonly held: ReadonlyMap<string, bigint>;
  readonly net: bigint;
}
interface Entry {
  readonly moves?: [string, bigint][];
  readonly why?: Why;
  readonly fees?: [string, bigint][];
  readonly external?: bigint;
  readonly hash?: string;
  readonly action?: any;
  readonly user?: string;
}

/** What a row is called, by the type of the entry. Between two addresses it goes by the direction. */
const ROWS: Record<string, string> = {
  deposit: 'deposit',
  withdraw: 'withdrawal',
  vaultDeposit: 'to_vault',
  vaultWithdraw: 'from_vault',
  vaultDistribution: 'from_vault',
  vaultLeaderCommission: 'from_vault',
  rewardsClaim: 'reward',
  spotGenesis: 'reward',
  accountActivationGas: 'other',
  somethingNew: 'other',
};
const VAULT = `0x${'f'.repeat(40)}`;
/** What the venue calls a trade. */
function called(start: bigint, change: bigint): string {
  if (change > 0n) return start >= 0n ? 'Open Long' : change <= -start ? 'Close Short' : 'Short > Long';
  return start <= 0n ? 'Open Short' : -change <= start ? 'Close Long' : 'Long > Short';
}

/** Rows never change once they are written, so a list of them is copied as it is. What is kept by name can change, and is copied whole. */
const copied = (value: any): any =>
  value instanceof Map
    ? new Map([...value].map(([key, one]) => [key, copied(one)]))
    : Array.isArray(value)
      ? value.slice()
      : value !== null && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, copied(one)]))
        : value;

export class Trader {
  readonly address: string;
  /** Raw cash: the traded value of open positions is in it. */
  private readonly cash = new Map<string, bigint>([['USDC', 0n]]);
  private readonly positions = new Map<string, Position>();
  private hypeMark = num('20');
  private hypeCost = 0n;
  /** The part of it that went into fees taken in the coin. */
  private hypeFees = 0n;
  private vault = 0n;
  private staked = 0n;
  private readonly volumes = new Map<string, { taker: bigint; maker: bigint }>();
  private volume = 0n;
  /** The venue's sum of money paid in and out, each part in whole cents. */
  private net = 0n;
  private clock = 0;
  private samples: { span: string; t: number }[] | null = null;
  private readonly spans = new Map<string, [number, bigint, bigint][]>();
  /** Where prices go on without this trader, what the account was worth at any moment follows from this and from the prices. */
  private readonly past: Had[] = [];
  private begin = 0;
  /** What positions there are and what they cost, until the next trade. Many rows in a row have the same. */
  private open: { held: ReadonlyMap<string, bigint>; costs: ReadonlyMap<string, bigint>; cost: bigint } | null = null;
  /** Days of funding that are one row by now, by the moment before which they are. Nothing is added to them any more. */
  private merged = new Map<number, any[]>();
  private readonly ranges = new Map<string, Map<number, [bigint, bigint, bigint]>>();
  private readonly twapOrders = new Map<number, { coin: string; side: string; start: number; end: number; size: bigint; value: bigint }>();
  private readonly otherSide: Account['otherSide'] = {};
  private readonly signed: any[] = [];
  private readonly arbitrum: Account['arbitrum'] = {};
  readonly fills: any[] = [];
  readonly twaps: any[] = [];
  readonly funding: any[] = [];
  readonly ledger: any[] = [];
  readonly appRows = new Map<string, string[]>();
  readonly truth: Truth[] = [];
  /** Everything that ever changed a balance. The balances are the sums of these, coin by coin. */
  readonly books: Booked[] = [];
  private readonly stakes: any[] = [];
  private readonly appByTrade = new Map<string, string>();
  /** Numbers of trades, blocks and transactions. The same person at an earlier moment has the same ones. */
  private counter: number;
  /** Days that ended before this are listed as one row. */
  mergedBefore: number;
  /** The explorer keeps this many of the things an address signed. */
  explorerKeeps = 300;
  /** From when on the venue takes less, because somebody referred this address. */
  referredFrom = Infinity;
  /** What the service should come to. Fees of perps only. */
  readonly expected = { closed: 0n, venueFees: 0n, appFees: 0n, funding: 0n, paidIn: 0n, paidOut: 0n, traded: 0n, trades: 0 };

  constructor(
    seed: string,
    public now: number = Date.now(),
    /** The price of a market at a moment, where it goes on without this trader. Otherwise the last trade is the price. */
    private readonly priceOf?: (coin: string, t: number) => bigint,
  ) {
    this.address = `0x${seed.padStart(40, 'a')}`;
    this.counter = Math.floor(chance(this.address) * 2 ** 32) * 10_000;
    this.mergedBefore = Math.floor(now / DAY) * DAY - 7 * DAY;
  }

  /** The same person at a later moment, who goes on from here by themselves. */
  carriedOn(now: number): Trader {
    const next = new Trader(this.address.slice(2), now, this.priceOf);
    const { now: _now, mergedBefore: _before, merged, ...rest } = this;
    for (const [name, value] of Object.entries(rest)) (next as any)[name] = copied(value);
    next.merged = merged;
    return next;
  }

  private book(t: number, coin: string, amount: bigint, why: Why, id = ''): void {
    if (amount === 0n) return;
    this.cash.set(coin, (this.cash.get(coin) ?? 0n) + amount);
    this.books.push({ t, coin, amount, why, id });
  }

  /** What the venue does by itself up to `t`: funding at every hour, and noting down what the account is worth. */
  private until(t: number): void {
    if (this.samples === null) {
      this.begin = t - 1_000;
      this.samples = this.priceOf === undefined ? this.moments() : [];
      this.clock = this.begin;
      this.saw(SPOT, this.begin, this.hypeMark);
    }
    if (t < this.clock) throw new Error(`the model only goes forward: ${new Date(t).toISOString()}`);
    if (t > this.clock) this.keep(this.clock);
    for (let pays = Math.floor(this.clock / HOUR) * HOUR + 20; ; pays += HOUR) {
      const stop = Math.min(pays, t);
      while (this.samples[0] && this.samples[0].t < stop) this.sample(this.samples.shift()!);
      if (pays >= t) break;
      if (pays >= this.clock) {
        this.payFunding(pays - 20);
        this.keep(pays);
      }
    }
    this.clock = t;
  }
  /** The moments up to now at which the venue notes what the account is worth. */
  private moments(): { span: string; t: number }[] {
    const { begin } = this;
    const span = (name: string, from: number, steps: number): { span: string; t: number }[] =>
      [...Array(steps + 1)].map((_, i) => ({
        span: name,
        t: i === 0 ? from : Math.floor((from + ((this.now - from) * i) / (steps + 0.2)) / 60_000) * 60_000 + 40,
      }));
    return [
      ...span('allTime', begin, 85),
      ...span('month', Math.max(begin, this.now - 30 * DAY), 68),
      ...span('week', Math.max(begin, this.now - 7 * DAY), 67),
      ...span('day', Math.max(begin, this.now - DAY), 20),
    ]
      .filter((s) => s.t >= begin)
      .sort((a, b) => a.t - b.t);
  }
  /** Notes what the account has from `t` on. */
  private keep(t: number): void {
    if (this.priceOf === undefined) return;
    const { held } = this.opened();
    const [cash, coins] = [this.cash.get('USDC')! + this.vault, (this.cash.get('HYPE') ?? 0n) + this.staked];
    const last = this.past.at(-1);
    if (last && last.cash === cash && last.coins === coins && last.held === held && last.net === this.net) return;
    this.past.push({ t, cash, coins, held, net: this.net });
  }
  /** What the account was worth at every moment the venue noted it. */
  private noted(): ReadonlyMap<string, [number, bigint, bigint][]> {
    const { priceOf, past } = this;
    if (priceOf === undefined) return this.spans;
    const spans = new Map<string, [number, bigint, bigint][]>();
    let i = 0;
    for (const { span, t } of this.moments()) {
      if (t >= this.now) break;
      while (past[i + 1] !== undefined && past[i + 1]!.t <= t) i++;
      const { cash, coins, held, net } = past[i]!;
      let value = cash + times(coins, priceOf(SPOT, t));
      for (const [coin, size] of held) if (paidIn(coin) === 'USDC') value += times(size, priceOf(coin, t));
      (spans.get(span) ?? spans.set(span, []).get(span)!).push([t, floorTo(value, MICRO), net]);
    }
    return spans;
  }
  private opened(): NonNullable<Trader['open']> {
    if (this.open !== null) return this.open;
    let cost = 0n;
    for (const [coin, p] of this.positions) if (paidIn(coin) === 'USDC') cost += p.cost;
    return (this.open = {
      held: new Map([...this.positions].filter(([, p]) => p.size !== 0n).map(([coin, p]) => [coin, p.size])),
      costs: new Map([...this.positions].map(([coin, p]) => [coin, p.cost])),
      cost,
    });
  }
  private remark(t: number): void {
    if (this.priceOf === undefined) return;
    for (const [coin, p] of this.positions) p.mark = this.priceOf(coin, t);
    this.hypeMark = this.priceOf(SPOT, t);
  }
  private sample({ span, t }: { span: string; t: number }): void {
    this.remark(t);
    (this.spans.get(span) ?? this.spans.set(span, []).get(span)!).push([t, floorTo(this.equity(), MICRO), this.net]);
  }
  /** `last`: the price of the last trade, where the one that was seen is another. */
  private saw(coin: string, t: number, price: bigint, last = price): void {
    const days = this.ranges.get(coin) ?? this.ranges.set(coin, new Map()).get(coin)!;
    const [low, high] = days.get(Math.floor(t / DAY)) ?? [price, price];
    days.set(Math.floor(t / DAY), [price < low ? price : low, price > high ? price : high, last]);
  }
  private payFunding(hour: number): void {
    this.remark(hour);
    for (const [coin, p] of this.positions) {
      if (p.size === 0n) continue;
      // The price from outside is a little beside the last trade.
      const oracle = p.mark + BigInt(Math.round((chance(`o ${coin} ${hour}`) - 0.5) * 4_000)) * (p.mark / 1_000_000n);
      this.saw(coin, hour, oracle, p.mark);
      const rate = rateAt(coin, hour);
      const amount = floorTo(-times(times(p.size, oracle), rate) + MICRO / 2n, MICRO);
      const t = paidAt(coin, hour);
      this.book(t, paidIn(coin), amount, 'funding');
      this.expected.funding += amount;
      const delta = { type: 'funding', coin, usdc: str(amount), szi: str(p.size), fundingRate: str(rate), nSamples: null };
      this.funding.push({ time: t, hash: ZEROS, delta });
      this.note({ t, kind: 'funding', id: '', coin, amount, token: paidIn(coin) });
    }
  }
  private note(what: Pick<Truth, 't' | 'kind' | 'id' | 'coin' | 'amount' | 'token'> & Partial<Truth>): void {
    const { held, costs, cost } = this.opened();
    this.truth.push({
      side: null,
      size: 0n,
      price: 0n,
      venueFee: 0n,
      appFee: 0n,
      feeToken: 'USDC',
      other: null,
      row: what.kind,
      place: false,
      fees: [],
      ...what,
      wallet: this.cash.get('USDC')! + cost,
      coins: this.cash.get('HYPE') ?? 0n,
      held,
      costs,
      vault: this.vault,
      staked: this.staked,
    });
  }
  /** The number of the block is part of the hash. */
  private hash(t: number): string {
    return hashAt(t, ++this.counter);
  }

  private entry(t: number, delta: any, { moves = [], fees = [], external = 0n, why = 'given', action, user: _user, ...rest }: Entry): this {
    this.until(t);
    this.remark(t);
    const hash = rest.hash ?? this.hash(t);
    for (const [token, amount] of moves) {
      if (token === 'HYPE') {
        const had = this.cash.get('HYPE') ?? 0n;
        const goes = amount < 0n && had !== 0n;
        this.hypeCost = amount > 0n ? this.hypeCost + external : goes ? this.hypeCost - (this.hypeCost * -amount) / had : 0n;
        if (goes) this.hypeFees -= (this.hypeFees * -amount) / had;
      }
      this.book(t, token, amount, why, hash);
    }
    let paid = external;
    for (const [token, amount] of fees) {
      this.book(t, token, -amount, 'transfer_fees', hash);
      // A network fee in HYPE counts at its price of the moment.
      if (token === 'HYPE') this.saw(SPOT, t, this.hypeMark);
      paid -= token === 'HYPE' ? times(amount, this.hypeMark) : amount;
    }
    this.net += cutTo(paid, CENT);
    if (external > 0n) this.expected.paidIn += external;
    else this.expected.paidOut -= external;
    this.ledger.push({ time: t, hash, delta });
    const owner = delta.type.startsWith('vault') ? delta.vault : delta.destination === this.address ? delta.user : delta.destination;
    // A copy: what is wrong in one list must not be wrong in the other by itself.
    if (owner && hash !== ZEROS) (this.otherSide[hash] ??= []).push({ owner, time: t, hash, delta: { ...delta } });
    // For what came in, the explorer names the one who got it as the sender.
    if (action && this.signed.at(-1)?.hash !== hash) this.signed.push({ time: t, user: this.address, action, hash, error: null });
    if (moves.length > 0 || fees.length > 0) {
      const token = moves[0]?.[0] ?? fees[0]![0];
      const own = [...moves, ...fees.map(([coin, fee]): [string, bigint] => [coin, -fee])];
      const amount = own.reduce((sum, [coin, part]) => (coin === token ? sum + part : sum), 0n);
      const fee = fees.filter(([coin]) => coin === token).reduce((sum, [, part]) => sum + part, 0n);
      const staking = amount > 0n ? 'from_staking' : 'to_staking';
      const row = delta.type === 'cStakingTransfer' ? staking : (ROWS[delta.type] ?? (amount > 0n ? 'transfer_in' : 'transfer_out'));
      this.note({
        t,
        kind: 'transfer',
        id: hash,
        coin: delta.type,
        token,
        amount,
        venueFee: fee,
        other: owner ?? null,
        row,
        place: /^vault(Create|Deposit|Withdraw|Distribution|LeaderCommission)$|^cStakingTransfer$/.test(delta.type),
        fees,
      });
    }
    return this;
  }

  /** Deposits and withdrawals have the hash of a transaction on Arbitrum, which says nothing about blocks here. */
  private bridge(t: number, usdc: string, out: boolean, nonce = 0): string {
    const hash = `0x${(++this.counter).toString(16).padStart(20, '0')}ff${'e'.repeat(42)}`;
    this.arbitrum[hash] = { t: t - 13_000, out, who: this.address, nonce, amounts: [usdc] };
    return hash;
  }
  deposit(t: number, usdc: string): this {
    const hash = this.bridge(t, usdc, false);
    return this.entry(t, { type: 'deposit', usdc }, { moves: [['USDC', num(usdc)]], why: 'paid_in', external: num(usdc), hash });
  }
  withdraw(t: number, usdc: string): this {
    // Signed some minutes before the bridge pays out, in a transaction with a hash of its own.
    const signedAt = t - 240_000;
    const action = { type: 'withdraw3', destination: this.address, amount: str(num(usdc) + SCALE), time: signedAt };
    this.signed.push({ time: signedAt + 900, user: this.address, action, hash: this.hash(signedAt), error: null });
    const delta = { type: 'withdraw', usdc, nonce: signedAt * 1_000, fee: '1.0' };
    const hash = this.bridge(t, usdc, true, signedAt * 1_000);
    return this.entry(t, delta, { moves: [['USDC', -num(usdc)]], why: 'paid_out', fees: [['USDC', SCALE]], external: -num(usdc), hash });
  }
  /** `count`: so many alike in one transaction, as a wallet that pays several people at once does it. `gas`: a fee in HYPE, `fee`: one in USDC. */
  send(t: number, token: string, amount: string, usdcValue: string, count = 1, gas = '0.0', fee = '0.0'): this {
    this.until(t);
    const hash = this.hash(t);
    for (let i = 0; i < count; i++) this.coins(t, 'send', this.address, `0x${'b'.repeat(40)}`, token, amount, usdcValue, gas, fee, hash);
    return this;
  }
  receive(t: number, token: string, amount: string, usdcValue: string, type: 'send' | 'spotTransfer' = 'send'): this {
    return this.coins(t, type, `0x${'c'.repeat(40)}`, this.address, token, amount, usdcValue, '0.0', '0.0');
  }
  /** To another trader of the tests, or from one, under a hash that both have in their lists. */
  withTrader(t: number, other: string, amount: string, hash: string, out: boolean): this {
    const [user, destination] = out ? [this.address, other] : [other, this.address];
    return this.coins(t, 'spotTransfer', user, destination, 'USDC', amount, amount, '0.0', '0.0', hash);
  }
  private coins(
    t: number,
    type: string,
    user: string,
    destination: string,
    token: string,
    amount: string,
    usdcValue: string,
    gas: string,
    fee: string,
    hash?: string,
  ): this {
    const sign = destination === this.address ? 1n : -1n;
    const dexs = { sourceDex: 'spot', destinationDex: 'spot' };
    const delta = {
      type,
      user,
      destination,
      ...dexs,
      token,
      amount,
      usdcValue,
      fee,
      nativeTokenFee: gas,
      nonce: 1,
      feeToken: num(fee) === 0n ? '' : 'USDC',
    };
    return this.entry(t, delta, {
      moves: [[token, sign * num(amount)]],
      why: sign > 0n ? 'paid_in' : 'paid_out',
      fees: [
        ...(num(gas) === 0n ? [] : ([['HYPE', num(gas)]] as [string, bigint][])),
        ...(num(fee) === 0n ? [] : ([['USDC', num(fee)]] as [string, bigint][])),
      ],
      external: sign * num(usdcValue),
      user,
      action: { type: type === 'send' ? 'sendAsset' : 'spotSend', destination, token: `${token}:0x6d`, amount },
      ...(hash === undefined ? {} : { hash }),
    });
  }
  /** The first transfer to a new account costs that account a dollar. */
  internalTransfer(t: number, usdc: string, out: boolean): this {
    const other = `0x${'d'.repeat(40)}`;
    const [user, destination] = out ? [this.address, other] : [other, this.address];
    return this.entry(
      t,
      { type: 'internalTransfer', usdc, user, destination, fee: '1.0' },
      {
        moves: [['USDC', out ? -num(usdc) : num(usdc)]],
        why: out ? 'paid_out' : 'paid_in',
        fees: out ? [] : [['USDC', SCALE]],
        external: out ? -num(usdc) : num(usdc),
        user,
        action: { type: 'usdSend', destination, amount: usdc },
      },
    );
  }
  subAccount(t: number, usdc: string, out: boolean): this {
    const sub = `0x${'5'.repeat(40)}`;
    const [user, destination] = out ? [this.address, sub] : [sub, this.address];
    const amount = out ? -num(usdc) : num(usdc);
    const action = { type: 'subAccountTransfer', subAccountUser: sub, isDeposit: out, usd: Number(num(usdc) / MICRO) };
    return this.entry(
      t,
      { type: 'subAccountTransfer', usdc, user, destination },
      { moves: [['USDC', amount]], why: out ? 'paid_out' : 'paid_in', external: amount, action },
    );
  }
  /** Coins to a sub-account or from it. In the lists it is a transfer like any other, and what is signed has a name of its own. */
  subAccountCoins(t: number, amount: string, usdcValue: string, out: boolean): this {
    const sub = `0x${'5'.repeat(40)}`;
    const [user, destination] = out ? [this.address, sub] : [sub, this.address];
    const action = { type: 'subAccountSpotTransfer', subAccountUser: sub, isDeposit: out, token: 'HYPE:0x6d', amount };
    const plain = { type: 'spotTransfer', user, destination, sourceDex: 'spot', destinationDex: 'spot', token: 'HYPE', amount, usdcValue };
    return this.entry(
      t,
      { ...plain, fee: '0.0', nativeTokenFee: '0.0', nonce: 1, feeToken: '' },
      {
        moves: [['HYPE', out ? -num(amount) : num(amount)]],
        why: out ? 'paid_out' : 'paid_in',
        external: num(usdcValue) * (out ? -1n : 1n),
        action,
      },
    );
  }
  between(t: number, usdc: string): this {
    return this.entry(
      t,
      { type: 'accountClassTransfer', usdc, toPerp: true },
      { action: { type: 'usdClassTransfer', amount: usdc, toPerp: true } },
    );
  }
  liquidation(t: number): this {
    return this.entry(t, { type: 'liquidation', liquidatedNtlPos: '100.0', accountValue: '1.0', leverageType: 'Cross' }, {});
  }
  toVault(t: number, usdc: string): this {
    this.until(t);
    this.vault += num(usdc);
    const action = { type: 'vaultTransfer', vaultAddress: VAULT, isDeposit: true, usd: Number(num(usdc) / MICRO) };
    return this.entry(t, { type: 'vaultDeposit', vault: VAULT, usdc }, { moves: [['USDC', -num(usdc)]], why: 'to_vaults', action });
  }
  fromVault(t: number, usdc: string): this {
    this.until(t);
    this.vault -= num(usdc);
    const delta = { type: 'vaultWithdraw', vault: VAULT, user: this.address, requestedUsd: usdc, netWithdrawnUsd: usdc };
    const action = { type: 'vaultTransfer', vaultAddress: VAULT, isDeposit: false, usd: Number(num(usdc) / MICRO) };
    return this.entry(t, delta, { moves: [['USDC', num(usdc)]], why: 'from_vaults', action });
  }
  /** Rewards are asked for, so they have a transaction, but it doesn't state the amount. The rest the venue pays by itself. */
  reward(t: number, type: 'rewardsClaim' | 'vaultDistribution' | 'vaultLeaderCommission', usdc: string): this {
    if (type === 'rewardsClaim')
      return this.entry(t, { type, amount: usdc, token: 'USDC' }, { moves: [['USDC', num(usdc)]], action: { type } });
    // A payout comes out of what is in the vault. A leader's commission comes from the others in it.
    this.until(t);
    if (type === 'vaultDistribution') this.vault = this.vault > num(usdc) ? this.vault - num(usdc) : 0n;
    return this.entry(t, { type, vault: VAULT, usdc }, { moves: [['USDC', num(usdc)]], why: 'from_vaults', hash: ZEROS });
  }
  /** Coins given out when a coin starts. */
  genesis(t: number, amount: string): this {
    return this.entry(
      t,
      { type: 'spotGenesis', token: 'HYPE', amount },
      { moves: [['HYPE', num(amount)]], action: { type: 'spotDeploy' } },
    );
  }
  stake(t: number, amount: string): this {
    this.until(t);
    this.staked += num(amount);
    const hash = this.hash(t);
    this.stakes.push({ time: t, hash, delta: { cDeposit: { amount } } });
    this.stakes.push({ time: t + 1, hash: this.hash(t), delta: { delegate: { validator: VAULT, amount, isUndelegate: false } } });
    const moves: [string, bigint][] = [['HYPE', -num(amount)]];
    return this.entry(t, { type: 'cStakingTransfer', token: 'HYPE', amount, isDeposit: true }, { moves, why: 'to_staking', hash });
  }
  unstake(t: number, amount: string): this {
    this.until(t);
    this.staked -= num(amount);
    // Asked for a week before. The venue gives them back by itself, so there is no transaction.
    this.stakes.push({ time: t - 7 * DAY, hash: this.hash(t), delta: { withdrawal: { amount, phase: 'initiated' } } });
    this.stakes.push({ time: t, hash: ZEROS, delta: { withdrawal: { amount, phase: 'finalized' } } });
    const moves: [string, bigint][] = [['HYPE', num(amount)]];
    return this.entry(
      t,
      { type: 'cStakingTransfer', token: 'HYPE', amount, isDeposit: false },
      { moves, why: 'from_staking', hash: ZEROS },
    );
  }
  /** What is in the vault grows or shrinks. No list says so. */
  earn(t: number, usdc: string): this {
    this.until(t);
    this.vault += num(usdc);
    return this;
  }
  inVault(): bigint {
    return this.vault;
  }
  inStaking(): bigint {
    return this.staked;
  }
  /** What a new account costs. */
  activation(t: number): this {
    return this.entry(t, { type: 'accountActivationGas', amount: '1.0', token: 'USDC' }, { fees: [['USDC', SCALE]] });
  }
  /** Money moves in a way the service has never heard of. */
  strange(t: number, usdc: string): this {
    return this.entry(t, { type: 'somethingNew', amount: usdc }, { moves: [['USDC', num(usdc)]] });
  }

  trade(t: number, coin: string, side: 'B' | 'A', px: string, sz: string, options: TradeOptions = {}): this {
    this.until(t);
    const price = num(px);
    const size = num(sz);
    const value = times(price, size);
    const spot = coin === SPOT;
    const change = side === 'B' ? size : -size;
    const crossed = options.crossed ?? true;
    const rate = options.venueBps === undefined ? this.rate(t, coin, crossed) : num(options.venueBps) / 10_000n;
    let venueFee = cutTo((value * rate) / SCALE, MICRO);
    const appFee = options.appBps === undefined ? 0n : floorTo(times(value, num(options.appBps)) / 10_000n, MICRO);
    let start: bigint;
    let feeToken = 'USDC';
    /** The result, and what the venue says it is. */
    let result = 0n;
    let closed = 0n;
    this.saw(coin, t, price);
    if (spot) {
      start = this.cash.get('HYPE') ?? 0n;
      this.hypeMark = price;
      if (side === 'B') {
        feeToken = 'HYPE';
        venueFee = cutTo((size * rate) / SCALE, 10_000n);
        this.hypeCost += value;
        this.hypeFees += times(venueFee, price);
      } else {
        const released = start === 0n ? 0n : (this.hypeCost * size) / start;
        const fees = start === 0n ? 0n : (this.hypeFees * size) / start;
        // The venue counts a fee that was taken in the coin as part of the loss. For us it is a fee.
        closed = floorTo(value - released, 10_000n);
        result = value - released + fees;
        this.hypeCost -= released;
        this.hypeFees -= fees;
      }
      this.book(t, 'HYPE', change, side === 'B' ? 'bought' : 'sold');
      this.book(t, 'USDC', side === 'B' ? -value : value, side === 'B' ? 'paid_for_coins' : 'got_for_coins');
      this.book(t, feeToken, -venueFee, 'coin_venue_fees');
      this.book(t, feeToken, -appFee, 'coin_app_fees');
    } else {
      const held = this.positions.get(coin) ?? { size: 0n, cost: 0n, mark: price };
      start = held.size;
      const signed = side === 'B' ? value : -value;
      let cost = held.cost + signed;
      if (start !== 0n && start > 0n !== change > 0n) {
        const out = abs(change) < abs(start) ? abs(change) : abs(start);
        const released = (held.cost * out) / abs(start);
        const paid = (signed * out) / abs(change);
        result = -paid - released;
        cost = held.cost - released + (signed - paid);
        // The venue rounds the entry price to the last digit a price can have, which is why its results drift away from the money.
        const { unit } = MARKETS[coin]!;
        const entry = floorTo((abs(held.cost) * SCALE) / abs(start) + unit / 2n, unit);
        closed = floorTo(times(start > 0n ? price - entry : entry - price, out), MICRO);
      }
      this.positions.set(coin, { size: start + change, cost: start + change === 0n ? 0n : cost, mark: price });
      this.open = null;
      feeToken = paidIn(coin);
      this.book(t, feeToken, -signed, 'perps');
      this.book(t, feeToken, -venueFee, 'perps_venue_fees');
      this.book(t, feeToken, -appFee, 'perps_app_fees');
      this.expected.venueFees += venueFee;
      this.expected.appFees += appFee;
    }
    this.expected.closed += result;
    this.expected.traded += value;
    this.expected.trades++;
    this.count(t, coin, value, crossed);

    const tid = ++this.counter + 1_000_000;
    const byVenue = options.twap !== undefined || options.trigger === true;
    const fill = {
      coin,
      px,
      sz,
      side,
      time: t,
      startPosition: str(start),
      dir: spot ? (side === 'B' ? 'Buy' : 'Sell') : called(start, change),
      closedPnl: str(closed),
      hash: byVenue ? ZEROS : this.hash(t),
      oid: tid,
      crossed,
      fee: str(venueFee + appFee),
      tid,
      feeToken,
      twapId: null,
      ...(appFee > 0n ? { builderFee: str(appFee) } : {}),
      ...(options.liquidated ? { liquidation: { liquidatedUser: this.address, markPx: px, method: 'market' } } : {}),
    };
    if (!byVenue && !options.liquidated) {
      const app = options.app ?? QUIET;
      const orders = [{ a: ASSETS[coin], b: side === 'B', p: px, s: sz, r: false, t: { limit: { tif: 'Ioc' } } }];
      const action = {
        type: 'order',
        orders,
        grouping: 'na',
        ...(appFee > 0n ? { builder: { b: app, f: Math.round(Number(options.appBps) * 10) } } : {}),
      };
      this.signed.push({ time: t, user: this.address, action, hash: options.resting ? this.hash(t) : fill.hash, error: null });
    }
    if (options.twap !== undefined) {
      const order = this.twapOrders.get(options.twap) ?? { coin, side, start: t - 2_100, end: t, size: 0n, value: 0n };
      this.twapOrders.set(options.twap, { ...order, end: t, size: order.size + size, value: order.value + value });
      if (!options.hidden) this.twaps.push({ fill, twapId: options.twap });
    } else if (!options.hidden) this.fills.push(fill);
    if (appFee > 0n) this.appByTrade.set(String(tid), options.app ?? QUIET);
    if (options.app && appFee > 0n) this.toAppFile(options.app, fill, appFee);
    const shown = { side: side === 'B' ? 'buy' : 'sell', size, price, venueFee, appFee, feeToken } as const;
    this.note({ t, kind: 'trade', id: String(tid), coin, amount: result, token: spot ? 'USDC' : paidIn(coin), ...shown });
    return this;
  }
  /** The venue's fee goes by what was traded in the 14 days before, and is less for who was referred. */
  private rate(t: number, coin: string, crossed: boolean): bigint {
    let volume = 0n;
    for (let day = 1; day <= 14; day++) {
      const { taker = 0n, maker = 0n } = this.volumes.get(dateOf(t - day * DAY)) ?? {};
      volume += taker + maker;
    }
    const tier = SCHEDULE.tiers.findLast((_, i) => volume >= CUTOFFS[i]!)!;
    let rate = num(coin === SPOT ? (crossed ? tier.spotCross : tier.spotAdd) : crossed ? tier.cross : tier.add);
    // Markets of other deployers take double, and in growth mode a tenth of that.
    if (coin === DEX_COIN) rate /= 5n;
    else if (coin.includes(':')) rate *= 2n;
    return t >= this.referredFrom ? (rate * 96n) / 100n : rate;
  }
  private count(t: number, coin: string, value: bigint, crossed: boolean): void {
    const cents = floorTo(value, CENT);
    const day = this.volumes.get(dateOf(t)) ?? { taker: 0n, maker: 0n };
    // For the fee level, markets of other deployers count for a tenth and coins double. For the whole life every trade counts once.
    const counted = coin === DEX_COIN ? floorTo(value / 10n, CENT) : coin === SPOT ? cents * 2n : cents;
    if (crossed) day.taker += counted;
    else day.maker += counted;
    this.volumes.set(dateOf(t), day);
    this.volume += cents;
  }
  private toAppFile(app: string, fill: any, appFee: bigint): void {
    const key = `${app}/${dateOf(fill.time).replaceAll('-', '')}`;
    const time = new Date(fill.time).toISOString().replace(/\.\d+Z$/, 'Z');
    const side = fill.side === 'B' ? 'Bid' : 'Ask';
    const other = `0x${'c'.repeat(40)}`;
    const line = [
      time,
      this.address,
      fill.coin,
      side,
      fill.px,
      fill.sz,
      fill.crossed,
      'Na',
      'Ioc',
      false,
      other,
      fill.closedPnl,
      0,
      str(appFee),
    ];
    this.appRows.set(key, [...(this.appRows.get(key) ?? []), line.join(',')]);
  }
  /** What is left of a coin and worth less than a dollar is sold by the venue just after midnight, at a price it rounds. */
  dust(midnight: number): this {
    const t = midnight + 60;
    this.until(t);
    this.remark(t);
    const size = this.cash.get('HYPE') ?? 0n;
    const value = times(size, this.hypeMark);
    this.saw(SPOT, t, this.hypeMark);
    this.book(t, 'HYPE', -size, 'sold');
    this.book(t, 'USDC', value + num('0.004'), 'got_for_coins');
    const result = value - this.hypeCost + this.hypeFees;
    this.hypeCost = 0n;
    this.hypeFees = 0n;
    this.expected.closed += result;
    this.expected.traded += value;
    this.expected.trades++;
    this.count(t, SPOT, value, true);
    const plain = {
      coin: SPOT,
      px: str(this.hypeMark),
      sz: str(size),
      side: 'A',
      time: t,
      startPosition: str(size),
      dir: 'Spot Dust Conversion',
    };
    this.fills.push({ ...plain, closedPnl: '0.0', hash: ZEROS, oid: 0, crossed: true, fee: '0.0', tid: 0, feeToken: 'USDC', twapId: null });
    this.note({
      t,
      kind: 'trade',
      id: '0',
      coin: SPOT,
      side: 'sell',
      size,
      price: this.hypeMark,
      amount: result,
      token: 'USDC',
    });
    return this;
  }

  /** The same, by the moment at which it happens. */
  crumbs(t: number): this {
    return this.dust(t - 60);
  }

  /** One more moment at which the venue notes what the account is worth. */
  point(t: number): this {
    if (this.priceOf !== undefined) throw new Error('where prices go on without the trader, its moments are the ones of the venue');
    this.until(t);
    this.sample({ span: 'allTime', t });
    return this;
  }

  // --- what the venue answers

  equity(): bigint {
    let value = this.cash.get('USDC')! + this.vault;
    for (const [coin, p] of this.positions) if (paidIn(coin) === 'USDC') value += times(p.size, p.mark);
    return value + times((this.cash.get('HYPE') ?? 0n) + this.staked, this.hypeMark);
  }
  /** The last price before a midnight. */
  closeAt(coin: string, midnight: number, closes?: Closes): bigint {
    if (closes !== undefined) return num(typeof closes === 'function' ? closes(coin, midnight) : closes[coin]!);
    const days = [...(this.ranges.get(coin) ?? [])].filter(([day]) => day * DAY < midnight);
    return days.length === 0 ? 0n : days.reduce((a, b) => (b[0] > a[0] ? b : a))[1][2];
  }
  /** The result of the positions open at a midnight. */
  openAt(midnight: number, closes?: Closes): bigint {
    const then = this.truth.findLast((e) => e.t < midnight);
    let open = 0n;
    for (const [coin, size] of then?.held ?? []) open += times(size, this.closeAt(coin, midnight, closes)) - then!.costs.get(coin)!;
    return open;
  }
  /** The app a trade went through, if it took something. */
  appOf(id: string): string | null {
    return this.appByTrade.get(id) ?? null;
  }
  /** What the exchange booked in a stretch of time, coin by coin and reason by reason. */
  booked(from: number, to: number, isIn: (b: Booked) => boolean = () => true): Map<string, Map<Why, bigint>> {
    const out = new Map<string, Map<Why, bigint>>();
    for (const b of this.books) {
      if (b.t < from || b.t >= to || !isIn(b)) continue;
      const lines = out.get(b.coin) ?? out.set(b.coin, new Map()).get(b.coin)!;
      lines.set(b.why, (lines.get(b.why) ?? 0n) + b.amount);
    }
    return out;
  }
  /** What positions paid in USDC had cost that were open at a moment. */
  costAt(t: number): bigint {
    const then = this.truth.findLast((e) => e.t < t);
    return [...(then?.held.keys() ?? [])].reduce((sum, coin) => (paidIn(coin) === 'USDC' ? sum + then!.costs.get(coin)! : sum), 0n);
  }
  usdc(): bigint {
    return this.cash.get('USDC')!;
  }
  hype(): bigint {
    return this.cash.get('HYPE') ?? 0n;
  }
  position(coin: string): bigint {
    return this.positions.get(coin)?.size ?? 0n;
  }

  /** The venue lists the hours of older days as one row per day and market, stamped at the midnight before. */
  private listedFunding(): any[] {
    const kept = this.funding.filter((f) => f.time >= this.mergedBefore);
    return [...this.mergedFunding(), ...kept].sort((a, b) => a.time - b.time);
  }
  private mergedFunding(): any[] {
    const known = this.merged.get(this.mergedBefore);
    if (known) return known;
    const merged = new Map<string, { time: number; coin: string; sum: bigint; size: bigint; rate: bigint; n: bigint }>();
    for (const { time, delta } of this.funding.filter((x) => x.time < this.mergedBefore)) {
      const day = Math.floor(time / DAY) * DAY;
      const row = merged.get(`${day} ${delta.coin}`) ?? { time: day, coin: delta.coin, sum: 0n, size: 0n, rate: 0n, n: 0n };
      row.sum += num(delta.usdc);
      row.size += num(delta.szi);
      row.rate += num(delta.fundingRate);
      row.n += 1n;
      merged.set(`${day} ${delta.coin}`, row);
    }
    const rows = [...merged.values()].map((m) => ({
      time: m.time,
      hash: ZEROS,
      delta: {
        type: 'funding',
        coin: m.coin,
        usdc: str(m.sum),
        szi: str(cutTo(m.size / m.n, 100n)),
        fundingRate: str(cutTo(m.rate / m.n, 100n)),
        nSamples: Number(m.n),
      },
    }));
    if (this.clock >= this.mergedBefore) this.merged.set(this.mergedBefore, rows);
    return rows;
  }

  /** What the venue would answer now. `errors` lets it lie. */
  account(errors: { cash?: string } = {}): Account {
    return structuredClone(this.shown(errors));
  }
  /** The same, not to be changed. */
  shown(errors: { cash?: string } = {}): Account {
    this.until(this.now);
    this.remark(this.now);
    const usdc = this.cash.get('USDC')! + num(errors.cash ?? '0');
    // The cash is split over the perp venue and the coin balance, as it is in reality.
    const main = [...this.positions].filter(([coin, p]) => p.size !== 0n && !coin.includes(':'));
    const other = [...this.positions].filter(([coin, p]) => p.size !== 0n && coin.startsWith('xyz:'));
    const strange = [...this.positions].filter(([coin, p]) => p.size !== 0n && coin === UNPRICED);
    const sumOf = (list: typeof main): bigint => list.reduce((sum, [, p]) => sum + times(p.size, p.mark), 0n);
    const state = (list: typeof main, raw: bigint): any => ({
      marginSummary: { accountValue: str(raw + sumOf(list)), totalNtlPos: '0', totalRawUsd: str(raw), totalMarginUsed: '0' },
      assetPositions: list.map(([coin, p]) => ({
        type: 'oneWay',
        position: {
          coin,
          szi: str(p.size),
          entryPx: str((abs(p.cost) * SCALE) / abs(p.size)),
          positionValue: str(abs(times(p.size, p.mark))),
          unrealizedPnl: str(floorTo(times(p.size, p.mark) - p.cost, MICRO)),
        },
      })),
      time: 1,
    });
    const rawMain = -sumOf(main) + num('5');
    const rawOther = other.length === 0 ? 0n : -sumOf(other) + num('3');
    const balances = [{ coin: 'USDC', token: 0, total: str(usdc - rawMain - rawOther), hold: '0.0', entryNtl: '0.0' }];
    const rawStrange = strange.length === 0 ? 0n : -sumOf(strange);
    for (const [coin, amount] of this.cash) {
      const total = coin === UNPRICED_IN ? amount - rawStrange : amount;
      if (coin !== 'USDC' && total !== 0n) balances.push({ coin, token: 150, total: str(total), hold: '0.0', entryNtl: '0.0' });
    }
    const spans = this.noted();
    const header = 'time,user,coin,side,px,sz,crossed,special_trade_type,tif,is_trigger,counterparty,closed_pnl,twap_id,builder_fee';
    return {
      address: this.address,
      at: this.now,
      fills: this.fills,
      twaps: this.twaps,
      funding: this.listedFunding(),
      ledger: this.ledger,
      approved: [...new Set([...this.appRows.keys()].map((key) => key.split('/')[0]!))],
      appFiles: Object.fromEntries([...this.appRows].map(([key, lines]) => [key, `${header}\n${lines.join('\n')}\n`])),
      state: {
        clearinghouseState: state(main, rawMain),
        spotState: { balances },
        cumLedger: str(this.net),
        totalVaultEquity: str(this.vault),
        // Not read any more. Earlier versions of the service, which can be put to these tests as well, need it.
        spotAssetCtxs: [{ coin: SPOT, markPx: str(this.hypeMark) }],
      },
      dexStates: { xyz: state(other, rawOther), unp: state(strange, rawStrange) },
      stakes: [...this.stakes].sort((a, b) => b.time - a.time),
      days: [...Array(15)].map((_, i) => {
        const date = dateOf(this.now - (14 - i) * DAY);
        const day = this.volumes.get(date);
        return { date, userCross: str(day?.taker ?? 0n), userAdd: str(day?.maker ?? 0n), exchange: '1' };
      }),
      // Profit counts from the first point of a span.
      // The last point is the moment of the answer.
      portfolio: ['day', 'week', 'month', 'allTime'].map((span): [string, any] => {
        const points = [...(spans.get(span) ?? []), [this.now, floorTo(this.equity(), MICRO), this.net] as const];
        const [, value = 0n, net = 0n] = points[0] ?? [];
        const base = span === 'allTime' ? 0n : value - net;
        return [
          span,
          {
            accountValueHistory: points.map(([t, v]) => [t, str(v)]),
            pnlHistory: points.map(([t, v, n]) => [t, str(v - n - base)]),
            vlm: str(this.volume),
          },
        ];
      }),
      twapOrders: [...this.twapOrders].flatMap(([twapId, o]) => {
        const line = (time: number, status: string, size: bigint, value: bigint): any => ({
          time: Math.floor(time / 1_000),
          state: { coin: o.coin, side: o.side, sz: str(o.size), executedSz: str(size), executedNtl: str(value), timestamp: o.start },
          status: { status },
          twapId,
        });
        return [line(o.end, 'finished', o.size, o.value), line(o.start, 'activated', 0n, 0n)];
      }),
      otherSide: this.otherSide,
      signed: [...this.signed].reverse().slice(0, this.explorerKeeps),
      arbitrum: this.arbitrum,
      candles: Object.fromEntries(
        [...this.ranges].map(([coin, days]) => [
          coin,
          Object.fromEntries([...days].map(([day, [low, high, last]]) => [day, [str(low), str(high), str(last)]])),
        ]),
      ),
    };
  }
}
