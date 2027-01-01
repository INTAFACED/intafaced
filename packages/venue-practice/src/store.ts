import { Buffer } from 'node:buffer';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname } from 'node:path';
import { backup, DatabaseSync, type StatementSync } from 'node:sqlite';
import { add, min, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  COPIED,
  type AccountWorthThen,
  type UserVenueArrival,
  type UserVenueDeposit,
  type UserVenueFill,
  type UserVenueFundingPayment,
  type UserVenueHistoryPoint,
  type UserVenueLiquidation,
  type UserVenueMarginChange,
  type UserVenueOrderRecord,
  type UserVenueOwnMove,
  type UserVenueWithdrawal,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { midnightOf, moneyIn, newAccount, type AccountState, type OwedFunding, type PlacedOrder } from './account.js';
import type { LentBook } from './books.js';
import { orderKey } from './change.js';
import { freeze, thaw } from './codec.js';
import { KeptLists } from './kept-lists.js';
import type { Loan, LoanRate } from './loans.js';
import type { ListedCoin } from './market.js';
import type { OlderPart, Past, PastMove, PastPoint } from './past.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS venue (k TEXT PRIMARY KEY, v TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS accounts (no INTEGER PRIMARY KEY, owner TEXT NOT NULL UNIQUE, version INTEGER NOT NULL, state TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS entries (account INTEGER NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, amount TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (account, seq), UNIQUE (account, ref)) STRICT;
CREATE TABLE IF NOT EXISTS coin_entries (account INTEGER NOT NULL, seq INTEGER NOT NULL, coin TEXT NOT NULL, ref TEXT NOT NULL, amount TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (account, seq), UNIQUE (account, ref)) STRICT;
CREATE TABLE IF NOT EXISTS loans (account INTEGER PRIMARY KEY, owed TEXT NOT NULL, charged TEXT NOT NULL, through INTEGER NOT NULL, pledged TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS loan_entries (account INTEGER NOT NULL, seq INTEGER NOT NULL, ref TEXT NOT NULL, amount TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (account, seq), UNIQUE (account, ref)) STRICT;
CREATE TABLE IF NOT EXISTS arrivals (account INTEGER NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (account, id)) STRICT;
CREATE INDEX IF NOT EXISTS arrivals_id ON arrivals (id);
CREATE TABLE IF NOT EXISTS withdrawals (account INTEGER NOT NULL, nonce TEXT NOT NULL, pending INTEGER NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (account, nonce)) STRICT;
CREATE INDEX IF NOT EXISTS withdrawals_pending ON withdrawals (pending);
CREATE TABLE IF NOT EXISTS payments (k TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS chain_deposits (ref TEXT PRIMARY KEY, account INTEGER NOT NULL, at INTEGER NOT NULL, due INTEGER, body TEXT NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS chain_deposits_of ON chain_deposits (account, at);
CREATE INDEX IF NOT EXISTS chain_deposits_due ON chain_deposits (due);
CREATE TABLE IF NOT EXISTS orders (account INTEGER NOT NULL, cloid TEXT NOT NULL, live INTEGER NOT NULL, placed_at INTEGER NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (account, cloid)) STRICT;
CREATE INDEX IF NOT EXISTS orders_live ON orders (live, account);
CREATE INDEX IF NOT EXISTS orders_placed ON orders (account, placed_at);
CREATE TABLE IF NOT EXISTS fills (account INTEGER NOT NULL, seq INTEGER NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (account, seq)) STRICT;
CREATE INDEX IF NOT EXISTS fills_at ON fills (account, at);
CREATE TABLE IF NOT EXISTS fundings (account INTEGER NOT NULL, ref TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (account, ref)) STRICT;
CREATE INDEX IF NOT EXISTS fundings_account_at ON fundings (account, at, ref);
CREATE TABLE IF NOT EXISTS liquidations (account INTEGER NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (account, id)) STRICT;
CREATE INDEX IF NOT EXISTS liquidations_account_at ON liquidations (account, at, id);
CREATE TABLE IF NOT EXISTS margin_changes (account INTEGER NOT NULL, nonce TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (account, nonce)) STRICT;
CREATE TABLE IF NOT EXISTS own_margins (account INTEGER NOT NULL, symbol TEXT NOT NULL, at INTEGER NOT NULL, size TEXT NOT NULL, margin TEXT NOT NULL, PRIMARY KEY (account, symbol, at)) STRICT;
CREATE TABLE IF NOT EXISTS actions (account INTEGER NOT NULL, nonce TEXT NOT NULL, digest TEXT NOT NULL, at INTEGER NOT NULL, outcome TEXT NOT NULL, PRIMARY KEY (account, nonce)) STRICT;
CREATE INDEX IF NOT EXISTS actions_at ON actions (at);
CREATE TABLE IF NOT EXISTS points (account INTEGER NOT NULL, at INTEGER NOT NULL, value TEXT NOT NULL, pnl TEXT NOT NULL, PRIMARY KEY (account, at)) STRICT;
CREATE TABLE IF NOT EXISTS copies (account INTEGER PRIMARY KEY, before INTEGER NOT NULL, body TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS runs (account INTEGER PRIMARY KEY, kept_at INTEGER, since INTEGER) STRICT;
CREATE TABLE IF NOT EXISTS sub_accounts (id TEXT PRIMARY KEY, account INTEGER NOT NULL UNIQUE, main INTEGER NOT NULL, name TEXT NOT NULL, UNIQUE (main, name)) STRICT;
CREATE TABLE IF NOT EXISTS own_moves (account INTEGER NOT NULL, id TEXT NOT NULL, asked TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (account, id), UNIQUE (account, asked)) STRICT;
CREATE TABLE IF NOT EXISTS copy_charts (account INTEGER PRIMARY KEY, points TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS pasts (account INTEGER PRIMARY KEY, body TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS past_fills (account INTEGER NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (account, seq)) STRICT;
CREATE TABLE IF NOT EXISTS past_fundings (account INTEGER NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (account, seq)) STRICT;
CREATE TABLE IF NOT EXISTS past_moves (account INTEGER NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (account, seq)) STRICT;
CREATE TABLE IF NOT EXISTS builders (builder TEXT PRIMARY KEY, earned TEXT NOT NULL) STRICT;
`;

export interface Entry {
  readonly kind:
    | 'start'
    | 'grant'
    | 'fill'
    | 'funding'
    | 'covered'
    | 'forfeit'
    | 'coin'
    | 'deposit'
    | 'withdrawal'
    | 'returned'
    | 'copy'
    | 'own_move'
    | 'loan';
  /** The business key of this movement. The same key on the same account is refused, so nothing is ever booked twice. */
  readonly ref: string;
  readonly amount: Amount;
}

/** What one movement did to a coin. The dollars it cost or brought are an `Entry` under the same key. */
export interface CoinEntry {
  readonly coin: string;
  readonly ref: string;
  readonly amount: Amount;
}

/** What one movement did to what is owed: borrowed, an hour's interest, paid back, or taken off for coins that were sold. */
export interface LoanEntry {
  readonly ref: string;
  readonly amount: Amount;
}

/** An account beside the main one of the same person. `main` is the number of the account it was opened from, and it goes where that one goes. */
export interface SubAccount {
  readonly id: string;
  readonly no: number;
  readonly main: number;
  readonly name: string;
}

export type Withdrawn = UserVenueWithdrawal & { readonly requestedAt: Date; readonly destination: string };

/** What of a late payment no longer reached the account, from which moment on. */
export interface Unreached {
  readonly fromMs: number;
  readonly amount: Amount;
}

export interface Change {
  readonly state: AccountState;
  readonly entries: readonly Entry[];
  readonly coinEntries: readonly CoinEntry[];
  readonly loanEntries: readonly LoanEntry[];
  readonly arrivals: readonly UserVenueArrival[];
  readonly withdrawals: readonly Withdrawn[];
  /** `asked`: the key of the person's own wish. The same wish is done once, however often it is signed. */
  readonly ownMoves: readonly { readonly asked: string; readonly move: UserVenueOwnMove }[];
  /** Opened by this very change, with nothing in it. */
  readonly opens: { readonly state: AccountState; readonly sub: SubAccount } | null;
  readonly orders: readonly PlacedOrder[];
  readonly fills: readonly UserVenueFill[];
  readonly fundings: readonly UserVenueFundingPayment[];
  readonly unreached: readonly Unreached[];
  readonly liquidations: readonly UserVenueLiquidation[];
  readonly marginChanges: readonly UserVenueMarginChange[];
  readonly builderEarned: ReadonlyMap<string, Amount>;
  readonly action: { readonly nonce: string; readonly digest: string; readonly outcome: VenueSubmitOutcome } | null;
  readonly point: { readonly value: Amount; readonly pnl: Amount } | null;
  readonly at: Date;
}

/** Coins by name. A coin that came and went whole is not there. */
function coinSums(
  rows: Iterable<{ readonly coin: string; readonly amount: Amount }>,
  from: Iterable<[string, Amount]> = [],
): Map<string, Amount> {
  const sums = new Map(from);
  for (const { coin, amount } of rows) sums.set(coin, add(sums.get(coin) ?? ZERO, amount));
  for (const [coin, amount] of sums) if (amount === ZERO) sums.delete(coin);
  return sums;
}
const sameCoins = (a: ReadonlyMap<string, Amount>, b: ReadonlyMap<string, Amount>): boolean =>
  a.size === b.size && [...a].every(([coin, amount]) => b.get(coin) === amount);
/** An account written before a person could own coins here has none, and nothing was put into it. */
type KeptOwed = Pick<OwedFunding, 'symbol' | 'hour' | 'size' | 'price'> & Partial<OwedFunding>;
type KeptState = Omit<AccountState, 'orders' | 'owed'> & { readonly owed: readonly KeptOwed[] };
function stateOf(body: string): Omit<AccountState, 'orders'> {
  const kept: KeptState = {
    coins: new Map(),
    putIn: ZERO,
    used: false,
    sinceOwed: [],
    ...thaw<Omit<KeptState, 'coins' | 'putIn' | 'used' | 'sinceOwed'>>(body),
  };
  // An hour that was written down before its terms were kept with it gets those of now, which is what it was paid by then.
  const own = (symbol: string): OwedFunding['own'] => {
    const p = kept.settings.get(symbol)?.mode === 'isolated' ? kept.positions.get(symbol) : undefined;
    return p ? { size: p.size, margin: p.margin, cost: p.cost, mark: null } : null;
  };
  const owed = kept.owed.map((o): OwedFunding => ({ expected: null, own: own(o.symbol), after: 0, ...o }));
  return { ...kept, owed };
}

export const isLive = (o: PlacedOrder): boolean => o.order.status === 'open' || o.order.status === 'partially_filled';

/** Stands in the owner of an account that another one took the place of, before its own number. No address has it. */
const SET_ASIDE = '#';
const PAST_TABLES = ['pasts', 'past_fills', 'past_fundings', 'past_moves'] as const;

/** The same move without anything that can be looked up. */
function unnamed(move: PastMove, seq: number): PastMove {
  const id = `${COPIED}${seq}`;
  if (move.is === 'arrival') return { is: move.is, row: { ...move.row, arrivalId: id } };
  if (move.is === 'departure') return { is: move.is, row: { ...move.row, departureId: id, destination: null } };
  return { is: move.is, row: { ...move.row, moveId: id, place: '' } };
}

type Row = Record<string, unknown>;
const text = (row: Row | undefined, key: string): string => {
  const value = row?.[key];
  if (typeof value !== 'string') throw new Error(`practice store: ${key} is not text`);
  return value;
};
const whole = (row: Row | undefined, key: string): number => {
  const value = row?.[key];
  if (typeof value !== 'number') throw new Error(`practice store: ${key} is not a number`);
  return value;
};

type KeptPoint = UserVenueHistoryPoint & { readonly pnl: Amount };
/** What a position on its own margin held, and how much of it. */
export interface OwnMargin {
  readonly size: Amount;
  readonly margin: Amount;
}
interface AccountSnapshot {
  readonly booked: Amount;
  readonly coins: ReadonlyMap<string, Amount>;
  readonly ownMargins: ReadonlyMap<string, OwnMargin>;
}
const ownMarginsOf = ({ positions, settings }: Pick<AccountState, 'positions' | 'settings'>): Map<string, OwnMargin> =>
  new Map(
    [...positions].flatMap(([symbol, { size, margin }]) => (settings.get(symbol)?.mode === 'isolated' ? [[symbol, { size, margin }]] : [])),
  );
interface AccountSeqs {
  readonly entry?: number;
  readonly coin?: number;
  readonly fill?: number;
}
interface WrittenChange {
  readonly snapshot: AccountSnapshot;
  readonly seqs: AccountSeqs;
  readonly fills: readonly string[];
  readonly fundings: readonly string[];
}
const NO_BODIES: readonly string[] = [];
/** A committed fill is a snapshot. The next list can carry the same row, including its wire representation. */
const fillFromDisk = (body: string): UserVenueFill => Object.freeze(thaw<UserVenueFill>(body));
/**
 * Join the committed entries of one account, both on a warm append and on reopening older files. A fill can have its own
 * cover. A takeover also settles the remainder once, on the last part of that liquidation. Funding has its own keys.
 * The stored fill and replay's exact price result stay untouched.
 */
function settledFills(
  fills: readonly UserVenueFill[],
  liquidations: readonly UserVenueLiquidation[],
  entries: readonly Pick<Entry, 'ref' | 'amount'>[],
): readonly UserVenueFill[] {
  if (liquidations.length === 0 && !entries.some((e) => e.ref.startsWith('covered:'))) return fills;
  const booked = new Map(entries.map(({ ref, amount }) => [ref, amount]));
  const forced = new Map<string, Amount>();
  for (const { liquidationId, parts } of liquidations) {
    for (const part of parts) forced.set(part.partId, ZERO);
    const last = parts.at(-1);
    if (last) forced.set(last.partId, booked.get(`forfeit:${liquidationId}`) ?? booked.get(`covered:${liquidationId}`) ?? ZERO);
  }
  return fills.map((fill) => {
    const remainder = forced.get(fill.fillId);
    const adjustment = add(booked.get(`covered:${fill.fillId}`) ?? ZERO, remainder ?? ZERO);
    if (remainder === undefined && adjustment === ZERO) return fill;
    return Object.freeze({
      ...fill,
      ...(remainder !== undefined ? { origin: 'liquidation' as const } : {}),
      ...(adjustment !== ZERO ? { settlementAdjustment: adjustment } : {}),
    });
  });
}

const fillInOrder = (prev: UserVenueFill, next: UserVenueFill): boolean => prev.filledAt.getTime() <= next.filledAt.getTime();
const fundingInOrder = (prev: UserVenueFundingPayment, next: UserVenueFundingPayment): boolean => {
  const prevAt = prev.periodAt.getTime();
  const nextAt = next.periodAt.getTime();
  if (prevAt !== nextAt) return prevAt < nextAt;
  return Buffer.compare(Buffer.from(prev.paymentId, 'utf8'), Buffer.from(next.paymentId, 'utf8')) < 0;
};
export interface PointRow {
  readonly no: number;
  readonly at: number;
  readonly value: Amount;
  readonly pnl: Amount;
}
const pointOf = (row: Row | undefined): KeptPoint => ({
  at: new Date(whole(row, 'at')),
  value: BigInt(text(row, 'value')),
  pnl: BigInt(text(row, 'pnl')),
});

/** In minutes. Each goes into a day without a rest, so that none reaches over midnight (UTC). */
const STRETCHES = [5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 480, 720, 1440];

/** One file owns every practice account. Each change is one transaction that is on disk before anyone is told it happened. */
export class PracticeStore {
  private readonly db: DatabaseSync;
  private readonly prepared = new Map<string, StatementSync>();
  private readonly versions = new Map<number, number>();
  private readonly snapshots = new Map<number, AccountSnapshot>();
  private readonly seqs = new Map<number, AccountSeqs>();
  private readonly fillLists = new KeptLists<UserVenueFill>();
  private readonly fundingLists = new KeptLists<UserVenueFundingPayment>();
  private readonly pastFillLists = new KeptLists<UserVenueFill>();
  private readonly pastFundingLists = new KeptLists<UserVenueFundingPayment>();
  private readonly liquidationLists = new KeptLists<UserVenueLiquidation>();
  readonly orderLists = new KeptLists<UserVenueOrderRecord>();
  // Keep only the last page per account for a few active traders. SQLite still selects
  // every row and its position. Only byte-identical bodies can skip decoding again.
  private readonly decodedOrders = new Map<number, Map<string, UserVenueOrderRecord>>();
  /** Told apart from every other file, so an id is never used again after a fresh start. */
  readonly epoch: string;

  constructor(readonly path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    // One process at a time: two venues on one file would fill the same order twice.
    this.db.exec(
      'PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON; PRAGMA cache_size = -64000; PRAGMA temp_store = MEMORY; PRAGMA mmap_size = 268435456;',
    );
    this.db.exec(SCHEMA);
    this.atomic(() => {
      this.forgetGone();
      this.readPastsAgain();
    });
    this.run('INSERT OR IGNORE INTO venue (k, v) VALUES (?, ?)', 'epoch', randomBytes(4).toString('hex'));
    this.epoch = text(this.row('SELECT v FROM venue WHERE k = ?', 'epoch'), 'v');
  }

  /** The markets as the real exchange last listed them, so an account opens also while nobody answers. */
  listing(): readonly ListedCoin[] {
    const r = this.row('SELECT v FROM venue WHERE k = ?', 'listing');
    return r ? thaw(text(r, 'v')) : [];
  }

  keepListing(coins: readonly ListedCoin[]): void {
    const kept = new Map([...this.listing(), ...coins].map((c) => [c.coin, c]));
    this.run('INSERT INTO venue (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', 'listing', freeze([...kept.values()]));
  }

  /** The accounts that the app lent in the last hours. Whose they are stands only here, and goes with the next write once nobody can ask any more. */
  lent(): readonly LentBook[] {
    const r = this.row('SELECT v FROM venue WHERE k = ?', 'lent');
    return r ? thaw(text(r, 'v')) : [];
  }

  /** What the real exchange asked for a loan when that was last read, so that a restart doesn't forget it. */
  loanRate(): LoanRate | null {
    const r = this.row('SELECT v FROM venue WHERE k = ?', 'loan-rate');
    return r ? thaw(text(r, 'v')) : null;
  }

  anyOwed(): boolean {
    return this.row("SELECT 1 AS any FROM loans WHERE owed <> '0' LIMIT 1") !== undefined;
  }

  keepLoanRate(rate: LoanRate): void {
    this.run('INSERT INTO venue (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', 'loan-rate', freeze(rate));
  }

  keepLent(all: readonly LentBook[]): void {
    this.run('INSERT INTO venue (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', 'lent', freeze(all));
  }

  private statement(sql: string): StatementSync {
    const kept = this.prepared.get(sql);
    if (kept) return kept;
    const made = this.db.prepare(sql);
    this.prepared.set(sql, made);
    return made;
  }

  private run(sql: string, ...values: (string | number)[]): number {
    return Number(this.statement(sql).run(...values).changes);
  }

  private row(sql: string, ...values: (string | number)[]): Row | undefined {
    return this.statement(sql).get(...values);
  }

  private rows(sql: string, ...values: (string | number)[]): Row[] {
    return this.statement(sql).all(...values);
  }

  private atomic<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = work();
      this.db.exec('COMMIT');
      return out;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /** The revision of the last committed state, paired with the account number. */
  revision(no: number): number {
    const revision = this.versions.get(no);
    if (revision === undefined) throw new Error(`practice account ${no} was never opened`);
    return revision;
  }

  /** The loan of an account, and none where nothing was ever borrowed. Its entries have to come to what is owed. */
  private loanOf(no: number, coins: ReadonlyMap<string, Amount>): { readonly loan?: Loan } {
    const r = this.row('SELECT owed, charged, through, pledged FROM loans WHERE account = ?', no);
    if (!r) return {};
    const owed = BigInt(text(r, 'owed'));
    if (this.owedByEntries(no) !== owed) throw new Error(`practice account ${no} does not add up: its entries and its debt differ`);
    // A version from before loans may have sold what stood behind this one.
    const pledged = new Map<string, Amount>();
    for (const [coin, amount] of thaw<ReadonlyMap<string, Amount>>(text(r, 'pledged'))) {
      const there = min(amount, coins.get(coin) ?? ZERO);
      if (there > ZERO) pledged.set(coin, there);
    }
    return { loan: { pledged, owed, charged: BigInt(text(r, 'charged')), through: whole(r, 'through') } };
  }

  /** How often the person or a forced sale changed the loan. Every such change has an entry, and no entry ever goes. */
  loanChanges(no: number): number {
    return whole(this.row("SELECT COUNT(*) AS many FROM loan_entries WHERE account = ? AND ref NOT LIKE 'interest:%'", no), 'many');
  }

  private owedByEntries(no: number): Amount {
    return this.rows('SELECT amount FROM loan_entries WHERE account = ?', no).reduce((sum, r) => add(sum, BigInt(text(r, 'amount'))), ZERO);
  }

  /** Reads every account back and adds its entries up again. One that does not add up stops the venue. */
  load(): AccountState[] {
    const orders = new Map<number, PlacedOrder[]>();
    for (const r of this.rows('SELECT account, body FROM orders WHERE live = 1 ORDER BY account, seq')) {
      const account = whole(r, 'account');
      orders.set(account, [...(orders.get(account) ?? []), thaw<PlacedOrder>(text(r, 'body'))]);
    }
    const booked = new Map<number, Amount>();
    for (const r of this.rows('SELECT account, amount FROM entries')) {
      const account = whole(r, 'account');
      booked.set(account, add(booked.get(account) ?? ZERO, BigInt(text(r, 'amount'))));
    }
    const coins = new Map<number, { coin: string; amount: Amount }[]>();
    for (const r of this.rows('SELECT account, coin, amount FROM coin_entries')) {
      const account = whole(r, 'account');
      const own = coins.get(account) ?? [];
      own.push({ coin: text(r, 'coin'), amount: BigInt(text(r, 'amount')) });
      coins.set(account, own);
    }
    const loaded = this.rows('SELECT no, version, state FROM accounts WHERE owner NOT LIKE ? ORDER BY no', `%${SET_ASIDE}%`).map((r) => {
      const no = whole(r, 'no');
      const kept = stateOf(text(r, 'state'));
      const state: AccountState = { ...kept, ...this.loanOf(no, kept.coins), orders: new Map() };
      for (const o of orders.get(no) ?? []) state.orders.set(orderKey(o), o);
      const entries = booked.get(no) ?? ZERO;
      if (entries !== state.booked || moneyIn(state) !== state.booked)
        throw new Error(`practice account ${no} does not add up: its entries and its money differ`);
      if (!sameCoins(coinSums(coins.get(no) ?? []), state.coins))
        throw new Error(`practice account ${no} does not add up: its entries and its coins differ`);
      this.versions.set(no, whole(r, 'version'));
      this.snapshots.set(no, { booked: state.booked, coins: new Map(state.coins), ownMargins: ownMarginsOf(state) });
      this.seqs.delete(no);
      return state;
    });
    this.clearLists();
    return loaded;
  }

  nextNo(): number {
    return whole(this.row('SELECT COALESCE(MAX(no), 0) + 1 AS no FROM accounts'), 'no');
  }

  open(owner: string, at: Date): AccountState {
    const state = this.atomic(() => this.opened(newAccount(this.nextNo(), owner, at)));
    this.isNew(state.no);
    return state;
  }

  private isNew(no: number): void {
    this.versions.set(no, 0);
    this.snapshots.set(no, { booked: ZERO, coins: new Map(), ownMargins: new Map() });
    this.seqs.set(no, { entry: 0, coin: 0, fill: 0 });
    this.forgetLists(no);
  }

  /** The main account that this one stands beside. Null: it stands beside none. */
  mainOf(id: string): number | null {
    const [row] = this.rows('SELECT main FROM sub_accounts WHERE id = ?', id);
    return row ? whole(row, 'main') : null;
  }

  /** The accounts beside this one, the first opened first. */
  subAccounts(main: number): SubAccount[] {
    return this.rows('SELECT id, account, name FROM sub_accounts WHERE main = ? ORDER BY account', main).map((r) => ({
      id: text(r, 'id'),
      no: whole(r, 'account'),
      main,
      name: text(r, 'name'),
    }));
  }

  ownMoves(no: number): UserVenueOwnMove[] {
    return this.rows('SELECT body FROM own_moves WHERE account = ? ORDER BY at, id', no).map((r) => thaw(text(r, 'body')));
  }

  /** What the loan of an account cost, one line for each day (UTC), at the last hour that was counted of it. */
  loanCosts(no: number, asset: string): UserVenueOwnMove[] {
    const days = new Map<number, { amount: Amount; at: number }>();
    for (const r of this.rows("SELECT ref, amount FROM loan_entries WHERE account = ? AND ref LIKE 'interest:%' ORDER BY seq", no)) {
      const hour = Number(text(r, 'ref').slice('interest:'.length));
      // The hour that ends at midnight belongs to the day before.
      const day = midnightOf(hour - 1);
      days.set(day, { amount: add(days.get(day)?.amount ?? ZERO, BigInt(text(r, 'amount'))), at: hour });
    }
    return [...days].map(([day, { amount, at }]) => ({
      moveId: `loan-interest:${no}-${new Date(day).toISOString().slice(0, 10)}`,
      with: 'interest',
      direction: 'out',
      asset,
      amount,
      place: '',
      movedAt: new Date(at),
      debt: amount,
    }));
  }

  ownMoveAsked(no: number, asked: string): UserVenueOwnMove | null {
    const r = this.row('SELECT body FROM own_moves WHERE account = ? AND asked = ?', no, asked);
    return r ? thaw(text(r, 'body')) : null;
  }

  ownMove(no: number, id: string): UserVenueOwnMove | null {
    const r = this.row('SELECT body FROM own_moves WHERE account = ? AND id = ?', no, id);
    return r ? thaw(text(r, 'body')) : null;
  }

  private opened(state: AccountState): AccountState {
    this.run('INSERT INTO accounts (no, owner, version, state) VALUES (?, ?, 0, ?)', state.no, state.owner, this.bodyOf(state));
    return state;
  }

  /**
   * Another account takes the place of this one for the same person. What was written on the old one stays there. Only the actions the
   * person has already sent move along, so that none of them can be sent a second time.
   */
  private setAside(no: number, owner: string, next: number): void {
    this.run('UPDATE accounts SET owner = ? WHERE no = ?', `${owner}${SET_ASIDE}${no}`, no);
    this.run('UPDATE actions SET account = ? WHERE account = ?', next, no);
  }

  /** A copy opens in place of this account. `before` is the one that comes back when the copy is taken back. */
  replace(no: number, change: Change, copy: { readonly before: number; readonly body: unknown }): void {
    this.takePlace(no, change, () => {
      this.run('INSERT INTO copies (account, before, body) VALUES (?, ?, ?)', change.state.no, copy.before, freeze(copy.body));
    });
  }

  /** The account from before a copy stands there again. */
  bringBack(no: number, change: Change): void {
    this.takePlace(no, change);
  }

  /** A new account, or one that was set aside, stands in the place of this one from now on. All of it is written, or nothing. */
  private takePlace(no: number, change: Change, also: () => void = () => undefined): void {
    const { state } = change;
    const known = this.row('SELECT version FROM accounts WHERE no = ?', state.no);
    const version = known ? whole(known, 'version') : 0;
    const committed = this.atomic(() => {
      this.setAside(no, state.owner, state.no);
      if (known) this.run('UPDATE accounts SET owner = ? WHERE no = ?', state.owner, state.no);
      else this.opened(newAccount(state.no, state.owner, state.createdAt));
      // what stands there now is no longer one of those that are kept
      this.run('UPDATE runs SET kept_at = NULL WHERE account = ?', state.no);
      also();
      const out = this.write(change, version);
      this.forgetGone();
      return out;
    });
    this.versions.delete(no);
    this.snapshots.delete(no);
    this.seqs.delete(no);
    this.versions.set(state.no, version + 1);
    this.snapshots.set(state.no, committed.snapshot);
    this.seqs.set(state.no, committed.seqs);
    this.forgetLists(no);
    this.forgetLists(state.no);
  }

  /**
   * A fresh account of the same person, or one of theirs that was kept, stands in the place of this one. `keeps`: those that can be brought back from
   * now on. What was signed until `since` was meant for the account before. A kept copy no longer says whose it is: nobody could press that any more.
   */
  turnRun(no: number, change: Change, { keeps, since }: { readonly keeps: readonly number[]; readonly since: number }): void {
    this.takePlace(no, change, () => {
      this.forgetAddresses(no);
      for (const one of keeps)
        this.run(
          'INSERT INTO runs (account, kept_at) VALUES (?, ?) ON CONFLICT (account) DO UPDATE SET kept_at = excluded.kept_at',
          one,
          change.at.getTime(),
        );
      this.run(
        'INSERT INTO runs (account, since) VALUES (?, ?) ON CONFLICT (account) DO UPDATE SET since = excluded.since',
        change.state.no,
        since,
      );
    });
  }

  /** Include set-aside and replaced accounts, even when they can no longer be brought back. */
  accountsOf(owner: string): number[] {
    const sql = `WITH mine(no) AS (SELECT no FROM accounts WHERE owner = ? OR owner = ? || no)
      SELECT no FROM mine UNION SELECT account AS no FROM sub_accounts WHERE main IN (SELECT no FROM mine) ORDER BY no`;
    return this.rows(sql, owner, `${owner}${SET_ASIDE}`).map((r) => whole(r, 'no'));
  }

  /** Whether this account is this person's, standing or set aside. */
  isOf(no: number, owner: string): boolean {
    return this.row('SELECT 1 FROM accounts WHERE no = ? AND owner IN (?, ?)', no, owner, `${owner}${SET_ASIDE}${no}`) !== undefined;
  }

  /**
   * A change of an account that is set aside. In the same write it becomes one that can be brought back: nobody kept it while it was unused, or while
   * a copy was taken back. One that the way back out of the copy standing there leads to anyway stays where it is.
   */
  commitAside(change: Change, standing: number): void {
    const { no } = change.state;
    const version = whole(this.row('SELECT version FROM accounts WHERE no = ?', no), 'version');
    this.atomic(() => {
      this.write(change, version);
      this.run(
        `WITH RECURSIVE behind (no) AS (SELECT before FROM copies WHERE account = ?1 UNION SELECT before FROM copies JOIN behind ON account = behind.no)
          INSERT INTO runs (account, kept_at) SELECT ?2, ?3 WHERE ?2 NOT IN (SELECT no FROM behind)
          ON CONFLICT (account) DO UPDATE SET kept_at = coalesce(kept_at, excluded.kept_at)`,
        standing,
        no,
        change.at.getTime(),
      );
    });
    this.forgetLists(no);
  }

  /** What this account was given on top of its start, and how many times. */
  grants(no: number): { readonly nth: number; readonly added: Amount } {
    const all = this.rows("SELECT amount FROM entries WHERE account = ? AND ref >= 'grant:' AND ref < 'grant;'", no);
    return { nth: all.length, added: all.reduce((sum, r) => add(sum, BigInt(text(r, 'amount'))), ZERO) };
  }

  /** What was signed until then was meant for another account of this person. */
  standsSince(no: number): number {
    const since = this.row('SELECT since FROM runs WHERE account = ?', no)?.['since'];
    return typeof since === 'number' ? since : 0;
  }

  /** The newest of those moments. What is prepared after a restart comes behind it too. */
  lastTurn(): number {
    return whole(this.row('SELECT COALESCE(MAX(since), 0) AS since FROM runs'), 'since');
  }

  /** The accounts of this person that can be brought back, the one kept last first. */
  keptRuns(owner: string): { readonly no: number; readonly keptAt: Date }[] {
    const sql = `SELECT no, kept_at FROM accounts JOIN runs ON account = no
      WHERE owner > ? AND owner < ? AND kept_at IS NOT NULL ORDER BY kept_at DESC, no DESC`;
    return this.rows(sql, `${owner}${SET_ASIDE}`, `${owner}${SET_ASIDE}:`).map((r) => ({
      no: whole(r, 'no'),
      keptAt: new Date(whole(r, 'kept_at')),
    }));
  }

  /** Whether everything ever written on this account still comes to what it holds. */
  addsUp({ no, booked, coins, loan }: AccountState): boolean {
    const own = this.rows('SELECT coin, amount FROM coin_entries WHERE account = ?', no);
    return (
      this.bookedBefore(no, Number.MAX_SAFE_INTEGER) === booked &&
      this.owedByEntries(no) === (loan?.owed ?? ZERO) &&
      sameCoins(coinSums(own.map((r) => ({ coin: text(r, 'coin'), amount: BigInt(text(r, 'amount')) }))), coins)
    );
  }

  /** An account that was set aside, as it was then. */
  aside(no: number): AccountState {
    const orders = this.rows('SELECT body FROM orders WHERE live = 1 AND account = ? ORDER BY seq', no).map((r) =>
      thaw<PlacedOrder>(text(r, 'body')),
    );
    const body = text(this.row('SELECT state FROM accounts WHERE no = ?', no), 'state');
    const kept = stateOf(body);
    return { ...kept, ...this.loanOf(no, kept.coins), orders: new Map(orders.map((o) => [orderKey(o), o])) };
  }

  /** Every placed order on this account, oldest first, so replay can restore standing stops, targets, and limits at an earlier minute. */
  allOrders(no: number): readonly PlacedOrder[] {
    return this.rows('SELECT body FROM orders WHERE account = ? ORDER BY placed_at, seq', no).map((r) =>
      thaw<PlacedOrder>(text(r, 'body')),
    );
  }

  /** What this account is a copy of, and which account comes back without it. Null: it is no copy. */
  copyOf<T>(no: number): { readonly before: number; readonly body: T } | null {
    const r = this.row('SELECT before, body FROM copies WHERE account = ?', no);
    return r ? { before: whole(r, 'before'), body: thaw<T>(text(r, 'body')) } : null;
  }

  /** Separate from account history: these public points never affect balances, returns or fills. */
  keepChart(no: number, points: readonly AccountWorthThen[]): void {
    this.run('INSERT OR IGNORE INTO copy_charts (account, points) VALUES (?, ?)', no, freeze(points));
  }

  copyChart(no: number): readonly AccountWorthThen[] | undefined {
    const row = this.row('SELECT points FROM copy_charts WHERE account = ?', no);
    return row && thaw<readonly AccountWorthThen[]>(text(row, 'points'));
  }

  /**
   * Whose accounts these are copies of is written down nowhere any more: neither here nor in a copy that comes back without this one. Every copy
   * stays, and so does the money that came and went before it. The number of such a move and the address at its other end would lead back to the
   * account, so they go.
   */
  forgetAddress(no: number): void {
    this.atomic(() => this.forgetAddresses(no));
  }

  /** Inside one transaction, or not at all. */
  private forgetAddresses(no: number): void {
    const mine = `WITH RECURSIVE mine (no) AS (VALUES (?) UNION SELECT before FROM copies JOIN mine ON account = mine.no)
      SELECT account FROM copies WHERE account IN (SELECT no FROM mine)`;
    for (const r of this.rows(mine, no)) {
      const account = whole(r, 'account');
      this.nameless(account);
      this.pastMoves(account).forEach((move, seq) =>
        this.run('UPDATE past_moves SET body = ? WHERE account = ? AND seq = ?', freeze(unnamed(move, seq)), account, seq),
      );
    }
  }

  private nameless(no: number): void {
    this.run('DELETE FROM copy_charts WHERE account = ?', no);
    const copy = this.copyOf<object>(no);
    if (copy) this.run('UPDATE copies SET body = ? WHERE account = ?', freeze({ ...copy.body, address: null, futures: null }), no);
  }

  /** A copy that can't come back any more keeps neither the address nor what happened there: both say whose account it was. */
  private forgetGone(): void {
    const gone = `WITH RECURSIVE kept (no) AS (
        SELECT no FROM accounts WHERE owner NOT LIKE ? UNION SELECT account FROM runs WHERE kept_at IS NOT NULL
        UNION SELECT before FROM copies JOIN kept ON account = kept.no
      ) SELECT account FROM copies WHERE account NOT IN (SELECT no FROM kept)
        AND (body NOT LIKE '%"address":null%' OR account IN (SELECT account FROM pasts) OR account IN (SELECT account FROM copy_charts))`;
    for (const r of this.rows(gone, `%${SET_ASIDE}%`)) {
      const no = whole(r, 'account');
      this.nameless(no);
      for (const table of PAST_TABLES) this.run(`DELETE FROM ${table} WHERE account = ?`, no);
      this.forgetLists(no);
      this.pastFillLists.forget(no);
      this.pastFundingLists.forget(no);
    }
  }

  /**
   * Pasts whose line was off begin again: until the last change of this name it guessed what had been made by the time of the copy. One whose
   * address is forgotten can't be read again and stays as it was.
   */
  private readPastsAgain(): void {
    if (this.run('INSERT OR IGNORE INTO venue (k, v) VALUES (?, ?)', 'pasts to the second', 'yes') !== 1) return;
    for (const r of this.rows('SELECT account FROM pasts')) {
      const no = whole(r, 'account');
      const copy = this.copyOf<{ readonly address: string | null; readonly copiedAt: Date }>(no)?.body;
      if (!copy || copy.address === null) continue;
      this.run('DELETE FROM points WHERE account = ? AND at < ?', no, copy.copiedAt.getTime());
      for (const table of PAST_TABLES) this.run(`DELETE FROM ${table} WHERE account = ?`, no);
    }
  }

  /** The copies that stand here now and have no past yet, those made last first. */
  withoutPast<T>(): { readonly no: number; readonly body: T; readonly begins: Omit<PastPoint, 'at'> | null }[] {
    const sql = `SELECT copies.account AS no, copies.body AS body FROM copies JOIN accounts ON no = copies.account
      WHERE owner NOT LIKE ? AND copies.account NOT IN (SELECT account FROM pasts) ORDER BY copies.account DESC`;
    return this.rows(sql, `%${SET_ASIDE}%`).map((r) => {
      const no = whole(r, 'no');
      return { no, body: thaw<T>(text(r, 'body')), begins: this.firstPoint(no) };
    });
  }

  /** What was before the copy, whole and once: a second time changes nothing. */
  keepPast(no: number, { told, olderTo, fills, fundings, moves, points }: Past): void {
    const first = this.firstPoint(no)?.at.getTime() ?? 0;
    this.atomic(() => {
      if (this.run('INSERT OR IGNORE INTO pasts (account, body) VALUES (?, ?)', no, freeze({ ...told, olderTo })) !== 1) return;
      fills.forEach((f, seq) => this.run('INSERT INTO past_fills (account, seq, body) VALUES (?, ?, ?)', no, seq, freeze(f)));
      fundings.forEach((f, seq) => this.run('INSERT INTO past_fundings (account, seq, body) VALUES (?, ?, ?)', no, seq, freeze(f)));
      moves.forEach((m, seq) => this.run('INSERT INTO past_moves (account, seq, body) VALUES (?, ?, ?)', no, seq, freeze(m)));
      for (const { at, ...point } of points) if (at < first) this.point(no, at, point);
      // They may have taken the copy back while this was read.
      this.forgetGone();
    });
    this.pastFillLists.forget(no);
    this.pastFundingLists.forget(no);
  }

  /** The copies that stand here now and whose oldest funding isn't here yet, those made last first. */
  withoutOlder<T>(): { readonly no: number; readonly body: T; readonly from: Date; readonly to: Date }[] {
    const sql = `SELECT copies.account AS no, copies.body AS body FROM copies JOIN accounts ON no = copies.account JOIN pasts ON pasts.account = copies.account
      WHERE owner NOT LIKE ? AND pasts.body LIKE '%"olderTo":%' AND pasts.body NOT LIKE '%"olderTo":null%' ORDER BY copies.account DESC`;
    return this.rows(sql, `%${SET_ASIDE}%`).flatMap((r) => {
      const no = whole(r, 'no');
      const { fundingFrom: from, olderTo: to } = this.pastOf(no) ?? {};
      return from && to ? [{ no, body: thaw<T>(text(r, 'body')), from, to }] : [];
    });
  }

  /** Older funding, in front of what is here. The same part a second time, or one that doesn't join, changes nothing. */
  keepOlder(no: number, { after, from, olderTo, fundings }: OlderPart): void {
    this.atomic(() => {
      const told = this.pastOf(no);
      if (!told?.olderTo || told.fundingFrom?.getTime() !== after.getTime()) return;
      const first = whole(this.row('SELECT COALESCE(MIN(seq), 0) AS seq FROM past_fundings WHERE account = ?', no), 'seq');
      fundings.forEach((f, i) =>
        this.run('INSERT INTO past_fundings (account, seq, body) VALUES (?, ?, ?)', no, first - fundings.length + i, freeze(f)),
      );
      this.run('UPDATE pasts SET body = ? WHERE account = ?', freeze({ ...told, fundingFrom: from, olderTo }), no);
    });
    this.pastFundingLists.forget(no);
  }

  pastOf(no: number): (Past['told'] & Pick<Past, 'olderTo'>) | null {
    const r = this.row('SELECT body FROM pasts WHERE account = ?', no);
    // One that was kept before older funding came by itself has all there is.
    return r ? { olderTo: null, ...thaw<Past['told'] & Partial<Pick<Past, 'olderTo'>>>(text(r, 'body')) } : null;
  }

  pastFills(no: number, since: number): readonly UserVenueFill[] {
    const all = () => this.rows('SELECT body FROM past_fills WHERE account = ? ORDER BY seq', no).map((r) => fillFromDisk(text(r, 'body')));
    return this.pastFillLists.since(no, since, { at: (f) => f.filledAt, all });
  }

  pastFundings(no: number, since: number): readonly UserVenueFundingPayment[] {
    const sql = 'SELECT body FROM past_fundings WHERE account = ? ORDER BY seq';
    const all = () => this.rows(sql, no).map((r) => thaw<UserVenueFundingPayment>(text(r, 'body')));
    return this.pastFundingLists.since(no, since, { at: (f) => f.periodAt, all });
  }

  pastMoves(no: number): readonly PastMove[] {
    return this.rows('SELECT body FROM past_moves WHERE account = ? ORDER BY seq', no).map((r) => thaw<PastMove>(text(r, 'body')));
  }

  /** Whether this address is one of ours: somebody trades here with it, or pasted it. */
  knows(address: string): boolean {
    const sql = `SELECT 1 FROM accounts WHERE owner = ?1 UNION ALL SELECT 1 FROM copies WHERE instr(body, ?1) > 0 LIMIT 1`;
    return this.row(sql, address) !== undefined;
  }

  /** Whether anything was traded on this account or came to it or left it. It answers for those that were used before `used` was kept. */
  hasPast(no: number): boolean {
    return (
      this.row(
        `SELECT 1 FROM orders WHERE account = ?1 AND NOT EXISTS (SELECT 1 FROM copies WHERE account = ?1)
         UNION ALL SELECT 1 FROM arrivals WHERE account = ?1 UNION ALL SELECT 1 FROM withdrawals WHERE account = ?1 LIMIT 1`,
        no,
      ) !== undefined
    );
  }

  /** When the last deposit was seen on the chain for this account that isn't in its dollars yet. */
  landing(no: number): Date | null {
    return this.chainDeposits(no).find(({ status }) => status === 'confirming')?.seenAt ?? null;
  }

  /** Whether dollars are on their way to this account or from it. */
  moving(no: number): boolean {
    const sql = `SELECT 1 FROM withdrawals WHERE account = ?1 AND pending = 1
      UNION ALL SELECT 1 FROM chain_deposits WHERE account = ?1 AND due IS NOT NULL LIMIT 1`;
    return this.row(sql, no) !== undefined;
  }

  private bodyOf(state: AccountState): string {
    // A loan stands in a table of its own. A version of this file from before loans writes the account without it, and then neither loses the other.
    const { orders: _kept, loan: _loan, ...rest } = state;
    return freeze(rest);
  }

  private forgetLists(no: number): void {
    this.decodedOrders.delete(no);
    for (const lists of [this.fillLists, this.fundingLists, this.liquidationLists, this.orderLists]) lists.forget(no);
  }

  private clearLists(): void {
    this.decodedOrders.clear();
    for (const lists of [
      this.fillLists,
      this.fundingLists,
      this.pastFillLists,
      this.pastFundingLists,
      this.liquidationLists,
      this.orderLists,
    ])
      lists.clear();
  }

  private snapshotFromDb(no: number): AccountSnapshot {
    const before = stateOf(text(this.row('SELECT state FROM accounts WHERE no = ?', no), 'state'));
    return { booked: before.booked, coins: coinSums([], before.coins), ownMargins: ownMarginsOf(before) };
  }

  commit(change: Change): void {
    this.commitAll([change]);
  }

  /** Several accounts in one transaction, each of them once: all are written or none, and together they wait for the disk a single time. */
  commitAll(changes: readonly Change[]): void {
    if (changes.length === 0) return;
    const due = changes.map((change) => {
      const { no } = change.state;
      return { change, version: this.revision(no) };
    });
    let written: readonly { readonly change: Change; readonly version: number; readonly committed: WrittenChange }[];
    try {
      written = this.atomic(() => due.map((d) => ({ ...d, committed: this.write(d.change, d.version) })));
    } catch (error) {
      for (const { state } of changes) {
        this.seqs.delete(state.no);
        this.snapshots.delete(state.no);
        this.forgetLists(state.no);
      }
      throw error;
    }
    for (const { change, version, committed } of written) this.took(change, version, committed);
  }

  /** What is kept in memory follows, once it is on disk. */
  private took(change: Change, version: number, committed: WrittenChange): void {
    const { no } = change.state;
    if (change.opens) this.isNew(change.opens.state.no);
    this.versions.set(no, version + 1);
    this.snapshots.set(no, committed.snapshot);
    this.seqs.set(no, committed.seqs);
    if (committed.fills.length > 0 && this.fillLists.has(no)) {
      this.fillLists.append(no, settledFills(committed.fills.map(fillFromDisk), change.liquidations, change.entries), fillInOrder);
    }
    if (committed.fundings.length > 0 && this.fundingLists.has(no)) {
      this.fundingLists.append(
        no,
        committed.fundings.map((body) => thaw<UserVenueFundingPayment>(body)),
        fundingInOrder,
      );
    }
    if (change.liquidations.length > 0) this.liquidationLists.forget(no);
    if (change.orders.length > 0) this.orderLists.forget(no);
  }

  /** The debt and what stands behind it, with each step that made it. What is written has to come to what the account says. */
  private writeLoan(
    no: number,
    { loan, entries, at }: { readonly loan: Loan; readonly entries: readonly LoanEntry[]; readonly at: number },
  ): void {
    const before = this.row('SELECT owed FROM loans WHERE account = ?', no);
    const added = entries.reduce((sum, e) => add(sum, e.amount), ZERO);
    if (add(before ? BigInt(text(before, 'owed')) : ZERO, added) !== loan.owed)
      throw new Error(`practice account ${no} does not add up: the change of its debt was not written`);
    this.run(
      `INSERT INTO loans (account, owed, charged, through, pledged) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (account) DO UPDATE SET owed = excluded.owed, charged = excluded.charged, through = excluded.through, pledged = excluded.pledged`,
      no,
      loan.owed.toString(),
      loan.charged.toString(),
      loan.through,
      freeze(loan.pledged),
    );
    if (entries.length === 0) return;
    let seq = whole(this.row('SELECT COALESCE(MAX(seq), 0) AS seq FROM loan_entries WHERE account = ?', no), 'seq');
    for (const { ref, amount } of entries)
      this.run('INSERT INTO loan_entries (account, seq, ref, amount, at) VALUES (?, ?, ?, ?, ?)', no, ++seq, ref, amount.toString(), at);
  }

  /** Inside one transaction, or not at all. */
  private write(change: Change, version: number): WrittenChange {
    const { state } = change;
    const { no } = state;
    const at = change.at.getTime();
    const added = change.entries.reduce((sum, e) => add(sum, e.amount), ZERO);
    const before = this.snapshots.get(no) ?? this.snapshotFromDb(no);
    const nextCoins = change.coinEntries.length > 0 ? coinSums(change.coinEntries, before.coins) : before.coins;
    if (add(before.booked, added) !== state.booked || moneyIn(state) !== state.booked || !sameCoins(nextCoins, state.coins))
      throw new Error(`practice account ${no} does not add up: the change was not written`);
    if (
      this.run('UPDATE accounts SET version = version + 1, state = ? WHERE no = ? AND version = ?', this.bodyOf(state), no, version) !== 1
    )
      throw new Error(`practice account ${no} changed under this action: the change was not written`);
    const keptSeqs = this.seqs.get(no);
    let entrySeq = keptSeqs?.entry;
    if (change.entries.length > 0) {
      entrySeq ??= whole(this.row('SELECT COALESCE(MAX(seq), 0) AS seq FROM entries WHERE account = ?', no), 'seq');
      for (const e of change.entries)
        this.run(
          'INSERT INTO entries (account, seq, kind, ref, amount, at) VALUES (?, ?, ?, ?, ?, ?)',
          no,
          ++entrySeq,
          e.kind,
          e.ref,
          e.amount.toString(),
          at,
        );
    }
    let coinSeq = keptSeqs?.coin;
    if (change.coinEntries.length > 0) {
      coinSeq ??= whole(this.row('SELECT COALESCE(MAX(seq), 0) AS seq FROM coin_entries WHERE account = ?', no), 'seq');
      for (const e of change.coinEntries)
        this.run(
          'INSERT INTO coin_entries (account, seq, coin, ref, amount, at) VALUES (?, ?, ?, ?, ?, ?)',
          no,
          ++coinSeq,
          e.coin,
          e.ref,
          e.amount.toString(),
          at,
        );
    }
    if (state.loan) this.writeLoan(no, { loan: state.loan, entries: change.loanEntries, at });
    for (const a of change.arrivals)
      this.run('INSERT INTO arrivals (account, id, at, body) VALUES (?, ?, ?, ?)', no, a.arrivalId, a.arrivedAt.getTime(), freeze(a));
    for (const { asked, move } of change.ownMoves)
      this.run(
        'INSERT INTO own_moves (account, id, asked, at, body) VALUES (?, ?, ?, ?, ?)',
        no,
        move.moveId,
        asked,
        move.movedAt.getTime(),
        freeze(move),
      );
    if (change.opens) {
      const { state: opened, sub: beside } = change.opens;
      this.opened(opened);
      this.run('INSERT INTO sub_accounts (id, account, main, name) VALUES (?, ?, ?, ?)', beside.id, beside.no, beside.main, beside.name);
    }
    for (const w of change.withdrawals)
      this.run(
        'INSERT INTO withdrawals (account, nonce, pending, at, body) VALUES (?, ?, ?, ?, ?) ON CONFLICT (account, nonce) DO UPDATE SET pending = excluded.pending, body = excluded.body',
        no,
        w.nonce,
        w.status === 'pending' ? 1 : 0,
        w.requestedAt.getTime(),
        freeze(w),
      );
    for (const o of change.orders)
      this.run(
        'INSERT INTO orders (account, cloid, live, placed_at, seq, body) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (account, cloid) DO UPDATE SET live = excluded.live, body = excluded.body',
        no,
        orderKey(o),
        isLive(o) ? 1 : 0,
        o.placedAt.getTime(),
        o.seq,
        freeze(o),
      );
    let fillSeq = keptSeqs?.fill;
    let fillBodies: string[] | undefined;
    if (change.fills.length > 0) {
      fillSeq ??= whole(this.row('SELECT COALESCE(MAX(seq), 0) AS seq FROM fills WHERE account = ?', no), 'seq');
      fillBodies = [];
      for (const f of change.fills) {
        const body = freeze(f);
        this.run('INSERT INTO fills (account, seq, at, body) VALUES (?, ?, ?, ?)', no, ++fillSeq, f.filledAt.getTime(), body);
        fillBodies.push(body);
      }
    }
    let fundingBodies: string[] | undefined;
    if (change.fundings.length > 0) {
      fundingBodies = [];
      for (const f of change.fundings) {
        const body = freeze(f);
        this.run('INSERT INTO fundings (account, ref, at, body) VALUES (?, ?, ?, ?)', no, f.paymentId, f.periodAt.getTime(), body);
        fundingBodies.push(body);
        // it is of that hour, and was paid a little later: what was kept in between didn't have it yet
        this.addToPoints(no, { fromMs: f.periodAt.getTime(), amount: f.amount }, at);
      }
      for (const gone of change.unreached) this.addToPoints(no, gone, at);
    }
    for (const l of change.liquidations)
      this.run(
        'INSERT INTO liquidations (account, id, at, body) VALUES (?, ?, ?, ?) ON CONFLICT (account, id) DO UPDATE SET body = excluded.body',
        no,
        l.liquidationId,
        l.startedAt.getTime(),
        freeze(l),
      );
    // Whatever moved it: a trade, an hour of funding, a late one, or the person. So a replay starts with what really stood there.
    const ownMargins = ownMarginsOf(state);
    for (const [symbol, { size, margin }] of ownMargins) {
      const was = before.ownMargins.get(symbol);
      if (was?.size === size && was.margin === margin) continue;
      this.run(
        'INSERT INTO own_margins (account, symbol, at, size, margin) VALUES (?, ?, ?, ?, ?) ON CONFLICT (account, symbol, at) DO UPDATE SET size = excluded.size, margin = excluded.margin',
        no,
        symbol,
        at,
        size.toString(),
        margin.toString(),
      );
    }
    for (const c of change.marginChanges)
      this.run('INSERT INTO margin_changes (account, nonce, body) VALUES (?, ?, ?)', no, c.nonce, freeze(c));
    for (const [builder, amount] of change.builderEarned) {
      const earned = add(this.builderEarned(builder), amount);
      this.run(
        'INSERT INTO builders (builder, earned) VALUES (?, ?) ON CONFLICT (builder) DO UPDATE SET earned = excluded.earned',
        builder,
        earned.toString(),
      );
    }
    if (change.action)
      this.run(
        'INSERT INTO actions (account, nonce, digest, at, outcome) VALUES (?, ?, ?, ?, ?)',
        no,
        change.action.nonce,
        change.action.digest,
        at,
        freeze(change.action.outcome),
      );
    if (change.point) this.point(no, at, change.point);
    return {
      snapshot: { booked: state.booked, coins: nextCoins, ownMargins },
      seqs: {
        ...(entrySeq === undefined ? {} : { entry: entrySeq }),
        ...(coinSeq === undefined ? {} : { coin: coinSeq }),
        ...(fillSeq === undefined ? {} : { fill: fillSeq }),
      },
      fills: fillBodies ?? NO_BODIES,
      fundings: fundingBodies ?? NO_BODIES,
    };
  }

  action(no: number, nonce: string): { digest: string; outcome: VenueSubmitOutcome } | null {
    const r = this.row('SELECT digest, outcome FROM actions WHERE account = ? AND nonce = ?', no, nonce);
    return r ? { digest: text(r, 'digest'), outcome: thaw(text(r, 'outcome')) } : null;
  }

  forgetActionsBefore(at: number): void {
    this.run('DELETE FROM actions WHERE at < ?', at);
  }

  order(no: number, cloid: string): PlacedOrder | null {
    const r = this.row('SELECT body FROM orders WHERE account = ? AND cloid = ?', no, cloid);
    return r ? thaw(text(r, 'body')) : null;
  }

  /** The newest orders whole, with how and when each ended. */
  newestOrders(no: number, most: number): readonly PlacedOrder[] {
    return this.rows('SELECT body FROM orders WHERE account = ? ORDER BY placed_at DESC, seq DESC LIMIT ?', no, most).map((r) =>
      thaw<PlacedOrder>(text(r, 'body')),
    );
  }

  orderHistory(no: number, most: number): UserVenueOrderRecord[] {
    const previous = this.decodedOrders.get(no);
    const next = new Map<string, UserVenueOrderRecord>();
    const rows = this.rows('SELECT body FROM orders WHERE account = ? ORDER BY placed_at DESC, seq DESC LIMIT ?', no, most);
    const records = rows.map((row) => {
      const body = text(row, 'body');
      let record = previous?.get(body);
      if (!record) {
        const { order, placedAt, endedAt } = thaw<PlacedOrder>(body);
        record = { order, placedAt, ...(endedAt ? { endedAt } : {}) };
      }
      next.set(body, record);
      return record;
    });
    this.decodedOrders.delete(no);
    this.decodedOrders.set(no, next);
    if (this.decodedOrders.size > 4) {
      const oldest = this.decodedOrders.keys().next().value;
      if (oldest !== undefined) this.decodedOrders.delete(oldest);
    }
    return records;
  }

  fills(no: number, since: number): readonly UserVenueFill[] {
    const all = () => {
      const fills = this.rows('SELECT body FROM fills WHERE account = ? ORDER BY seq', no).map((r) => fillFromDisk(text(r, 'body')));
      if (fills.length === 0) return fills;
      const entries = this.rows("SELECT ref, amount FROM entries WHERE account = ? AND kind IN ('covered', 'forfeit')", no);
      return settledFills(
        fills,
        this.liquidations(no, 0),
        entries.map((r) => ({ ref: text(r, 'ref'), amount: BigInt(text(r, 'amount')) })),
      );
    };
    return this.fillLists.since(no, since, { at: (f) => f.filledAt, all });
  }

  /** Exact sum of every dollar entry booked on `no` strictly before `beforeMs`. */
  bookedBefore(no: number, beforeMs: number): Amount {
    let total = ZERO;
    for (const r of this.rows('SELECT amount FROM entries WHERE account = ? AND at < ?', no, beforeMs)) {
      total = add(total, BigInt(text(r, 'amount')));
    }
    return total;
  }

  /** What a position on its own margin held right before `beforeMs`. Null: nothing was written down for it by then. */
  ownMarginBefore(no: number, symbol: string, beforeMs: number): OwnMargin | null {
    const sql = 'SELECT size, margin FROM own_margins WHERE account = ? AND symbol = ? AND at < ? ORDER BY at DESC LIMIT 1';
    const r = this.row(sql, no, symbol, beforeMs);
    return r ? { size: BigInt(text(r, 'size')), margin: BigInt(text(r, 'margin')) } : null;
  }

  fundings(no: number, since: number): readonly UserVenueFundingPayment[] {
    const sql = 'SELECT body FROM fundings WHERE account = ? ORDER BY at, ref';
    const all = () => this.rows(sql, no).map((r) => thaw<UserVenueFundingPayment>(text(r, 'body')));
    return this.fundingLists.since(no, since, { at: (f) => f.periodAt, all });
  }

  liquidations(no: number, since: number): readonly UserVenueLiquidation[] {
    const sql = 'SELECT body FROM liquidations WHERE account = ? ORDER BY at, id';
    const all = () => this.rows(sql, no).map((r) => thaw<UserVenueLiquidation>(text(r, 'body')));
    return this.liquidationLists.since(no, since, { at: (l) => l.startedAt, all });
  }

  arrivals(no: number): UserVenueArrival[] {
    return this.rows('SELECT body FROM arrivals WHERE account = ? ORDER BY at, id', no).map((r) => thaw(text(r, 'body')));
  }

  /** Whether it was ever credited to this person, also on an account of theirs that is set aside. */
  arrived(owner: string, id: string): boolean {
    const sql = 'SELECT 1 FROM arrivals JOIN accounts ON no = account WHERE id = ? AND (owner = ? OR owner LIKE ?)';
    return this.row(sql, id, owner, `${owner}${SET_ASIDE}%`) !== undefined;
  }

  /** A copy starts strictly after every order it inherits (copy.ts). Those orders keep their placement
   * time even if filled later. Look on the owner's set-aside accounts too, just as for arrivals. */
  hasPlacedOrder(owner: string): boolean {
    const sql = `SELECT 1 FROM accounts a LEFT JOIN copies c ON c.account = a.no
      WHERE (a.owner = ? OR (a.owner > ? AND a.owner < ?))
      AND EXISTS (SELECT 1 FROM orders o WHERE o.account = a.no
        AND o.placed_at >= coalesce(round(unixepoch(json_extract(c.body, '$.copiedAt.$d'), 'subsec') * 1000), 0)
        AND json_extract(o.body, '$.order.origin') != 'liquidation') LIMIT 1`;
    return this.row(sql, owner, `${owner}${SET_ASIDE}`, `${owner}${SET_ASIDE}:`) !== undefined;
  }

  /** What came to the accounts of this person that don't stand here now. */
  arrivedElsewhere(owner: string): string[] {
    // behind the sign stand only digits, and ":" comes right after them: so the index on the owner finds them
    const sql = 'SELECT id FROM accounts JOIN arrivals ON account = no WHERE owner > ? AND owner < ? ORDER BY at, id';
    return this.rows(sql, `${owner}${SET_ASIDE}`, `${owner}${SET_ASIDE}:`).map((r) => text(r, 'id'));
  }

  withdrawals(no: number): Withdrawn[] {
    return this.rows('SELECT body FROM withdrawals WHERE account = ? ORDER BY at, nonce', no).map((r) => thaw(text(r, 'body')));
  }

  withdrawal(no: number, nonce: string): Withdrawn | null {
    const r = this.row('SELECT body FROM withdrawals WHERE account = ? AND nonce = ?', no, nonce);
    return r ? thaw(text(r, 'body')) : null;
  }

  /** One of this person, also when it left an account of theirs that doesn't stand here now: an action is one, whichever account is there by then. */
  withdrawalBy(owner: string, nonce: string): Withdrawn | null {
    const sql =
      'SELECT body FROM withdrawals JOIN accounts ON no = account WHERE nonce = ? AND (owner = ? OR (owner > ? AND owner < ?)) LIMIT 1';
    const r = this.row(sql, nonce, owner, `${owner}${SET_ASIDE}`, `${owner}${SET_ASIDE}:`);
    return r ? thaw(text(r, 'body')) : null;
  }

  /** Those of every account that were taken out and not paid yet, the oldest first. */
  pendingWithdrawals(): { readonly no: number; readonly withdrawal: Withdrawn }[] {
    return this.rows('SELECT account, body FROM withdrawals WHERE pending = 1 ORDER BY at, account').map((r) => ({
      no: whole(r, 'account'),
      withdrawal: thaw(text(r, 'body')),
    }));
  }

  /** A payment on the chain is on disk before it is sent, so a stop between the two never pays it twice. */
  readonly payments = {
    get: <T>(key: string): T | undefined => {
      const r = this.row('SELECT body FROM payments WHERE k = ?', key);
      return r ? thaw<T>(text(r, 'body')) : undefined;
    },
    set: (key: string, payment: unknown): void => {
      this.run('INSERT INTO payments (k, body) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET body = excluded.body', key, freeze(payment));
    },
    values: <T>(): T[] => this.rows('SELECT body FROM payments').map((r) => thaw<T>(text(r, 'body'))),
  };

  /** The TEST wallet’s outgoing transaction count before covering a receipt, or done once reconciled. */
  readonly feeCoins = {
    get: (ref: string): number | 'done' | undefined => {
      const row = this.row('SELECT v FROM venue WHERE k = ?', `gas:${ref}`);
      return row ? thaw(text(row, 'v')) : undefined;
    },
    set: (ref: string, state: number | 'done'): void => {
      this.run('INSERT INTO venue (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', `gas:${ref}`, freeze(state));
    },
  };

  chainDeposit(ref: string): UserVenueDeposit | null {
    const r = this.row('SELECT body FROM chain_deposits WHERE ref = ?', ref);
    return r ? thaw(text(r, 'body')) : null;
  }

  /** `due`: when one that takes days arrives. Null: the chain itself says when. */
  keepChainDeposit(no: number, d: UserVenueDeposit, due: number | null = null): void {
    this.statement(
      'INSERT INTO chain_deposits (ref, account, at, due, body) VALUES (?, ?, ?, ?, ?) ON CONFLICT (ref) DO UPDATE SET due = excluded.due, body = excluded.body',
    ).run(d.depositRef, no, d.seenAt.getTime(), due, freeze(d));
  }

  depositsDue(at: number): { readonly no: number; readonly deposit: UserVenueDeposit }[] {
    return this.rows('SELECT account, body FROM chain_deposits WHERE due <= ? ORDER BY due, ref', at).map((r) => ({
      no: whole(r, 'account'),
      deposit: thaw(text(r, 'body')),
    }));
  }

  /** The newest first. */
  chainDeposits(no: number): UserVenueDeposit[] {
    return this.rows('SELECT due, body FROM chain_deposits WHERE account = ? ORDER BY at DESC, ref', no).map((r) => {
      const deposit = thaw<UserVenueDeposit>(text(r, 'body'));
      return r['due'] === null ? deposit : { ...deposit, arrivesAt: new Date(whole(r, 'due')) };
    });
  }

  marginChange(no: number, nonce: string): UserVenueMarginChange | null {
    const r = this.row('SELECT body FROM margin_changes WHERE account = ? AND nonce = ?', no, nonce);
    return r ? thaw(text(r, 'body')) : null;
  }

  /**
   * What an account was worth since then, beginning with the last point before it: the last one of each stretch of the clock, in at most `most`
   * stretches, or in days. So whenever it is read, the same moments of the past are in it, and the last one of every day always is: a month begins there.
   */
  line(no: number, since: number, most: number): KeptPoint[] {
    const before = this.row('SELECT MAX(at) AS at FROM points WHERE account = ? AND at < ?', no, since)?.at;
    const from = typeof before === 'number' ? before : since;
    // An account that trades has a point every five minutes. Only the times are read of them all: the index alone has those.
    const times = this.rows('SELECT at FROM points WHERE account = ? AND at >= ? ORDER BY at', no, from).map((r) => whole(r, 'at'));
    if (times.length === 0) return [];
    if (times.length <= most) {
      return this.rows('SELECT at, value, pnl FROM points WHERE account = ? AND at >= ? ORDER BY at', no, from).map((r) => pointOf(r));
    }
    // a point at midnight itself closes the day before it
    const lastOf = (minutes: number) => {
      const stretch = (at: number | undefined) => (at === undefined ? null : Math.ceil(at / (minutes * 60_000)));
      return times.filter((at, i) => i === 0 || stretch(at) !== stretch(times[i + 1]));
    };
    let kept: number[] = [];
    for (const minutes of STRETCHES) {
      kept = lastOf(minutes);
      if (kept.length <= most) break;
    }
    const sql = 'SELECT at, value, pnl FROM points WHERE account = ? AND at IN (SELECT value FROM json_each(?)) ORDER BY at';
    return this.rows(sql, no, JSON.stringify(kept)).map((r) => pointOf(r));
  }

  firstPoint(no: number): KeptPoint | null {
    const r = this.row('SELECT at, value, pnl FROM points WHERE account = ? ORDER BY at LIMIT 1', no);
    return r ? pointOf(r) : null;
  }

  point(no: number, at: number, p: { readonly value: Amount; readonly pnl: Amount }): void {
    this.run('INSERT OR REPLACE INTO points (account, at, value, pnl) VALUES (?, ?, ?, ?)', no, at, p.value.toString(), p.pnl.toString());
  }

  private addToPoints(no: number, { fromMs, amount }: Unreached, untilMs: number): void {
    for (const r of this.rows('SELECT at, value, pnl FROM points WHERE account = ? AND at >= ? AND at < ?', no, fromMs, untilMs)) {
      const p = pointOf(r);
      this.point(no, p.at.getTime(), { value: add(p.value, amount), pnl: add(p.pnl, amount) });
    }
  }

  /** Writes every due point in one transaction so the five-minute tick costs a single fsync. */
  points(rows: readonly PointRow[]): void {
    if (rows.length === 0) return;
    this.atomic(() => {
      const insert = this.statement('INSERT OR REPLACE INTO points (account, at, value, pnl) VALUES (?, ?, ?, ?)');
      for (const r of rows) insert.run(r.no, r.at, r.value.toString(), r.pnl.toString());
    });
  }

  /** The same moment of many accounts, all of them or none. */
  pointsAt(at: number, all: ReadonlyMap<number, { readonly value: Amount; readonly pnl: Amount }>): void {
    if (all.size > 0) this.atomic(() => all.forEach((p, no) => this.point(no, at, p)));
  }

  builderEarned(builder: string): Amount {
    const r = this.row('SELECT earned FROM builders WHERE builder = ?', builder);
    return r ? BigInt(text(r, 'earned')) : ZERO;
  }

  /** A whole copy that opens on its own, beside the live file and swapped in at once, so a backup never meets a half-written one. */
  async copyTo(target: string): Promise<void> {
    const next = `${target}.next`;
    rmSync(next, { force: true });
    try {
      await backup(this.db, next, { rate: 100 });
      renameSync(next, target);
    } catch (error) {
      rmSync(next, { force: true });
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }
}
