import type { Json } from '@intafaced/venue-hyperliquid/wire-json';
import type { Amount } from '@intafaced/ledger-client/money';
import * as read from './answers.js';
import {
  ask,
  isMarket,
  newsOf,
  openLine,
  platformFetch,
  platformSocket,
  marketMessage,
  readAddress,
  streamMessage,
  tradersOf,
  LINES_FOR_ONE,
  LINES_MOST,
  type Since,
  weightOf,
  type AccountNews,
  type AddressFetch,
  type AddressSocket,
  type Question,
  type Stream,
} from './door.js';
import {
  AddressReaderError,
  type Allowance,
  type FillsOptions,
  type ReadOptions,
  type RealAccount,
  type RealCoin,
  type RealCoins,
  type RealFill,
  type RealFunding,
  type RealLeverage,
  type RealLines,
  type RealList,
  type RealMarginMove,
  type RealMoney,
  type RealMove,
  type RealRecord,
  type RealRole,
  type RealSubAccount,
  type RealTrades,
} from './types.js';

export interface AddressReaderOptions {
  readonly allowance: Allowance;
  readonly fetch?: AddressFetch;
  readonly connect?: (url: string) => AddressSocket;
  readonly clock?: () => number;
}

/** When an account isn't there after this long, the exchange doesn't answer. */
const TRADERS_MS = 10_000;
const SILENT_MS = 8_000;
/** An account that trades all the time never says the same twice: from here on its last reading counts. */
const AGREE_MS = 3_000;
const PRICES_KEPT_MS = 60_000;
const LISTS_KEPT_MS = 3_600_000;
const HELD_MS = 10_000;
/** Whoever looks at an account, signs up and copies it asks for the same trades three times within minutes. So do two who look at the same one. */
const TRADES_KEPT_MS = 5 * 60_000;
const TRADES_KEPT = 12;
/** Replay lookups run on their own low-priority queue and cancel cooperatively rather than cutting off at 5s. */
const REPLAY_ANSWER_MS = 15_000;
/** Markets with an order and no position, whose leverage is asked for. Beyond them an order opens with the exchange's own first one. */
const LEVERAGES = 50;
const PARTS = ['about', 'places', 'coins', 'orders', 'sliced'] as const;
/** The two lists of an account's trades. The exchange has the same two for a question and for the open line. */
const TRADES = ['fills', 'slices'] as const;

/** 6,000 lines. */
const SINCE_ASKED_MOST = 12;

/** Who the answer is for: `person` waits for it, and the past comes after everybody who does. */
type Turn = Parameters<Allowance['room']>[1];

/** What changes nothing here has no number of its own. */
const idOf = ({ atMs, move }: read.MoveRow): string => (move === null || move === 'nothing' ? `${move}:${atMs}` : move.id);

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const fillDelta = (fill: RealFill): Amount => (fill.side === 'buy' ? fill.size : -fill.size);

function chainSameCoin(items: readonly RealFill[]): readonly RealFill[] | null {
  const isChained = (list: readonly RealFill[]): boolean => {
    for (let j = 1; j < list.length; j += 1) {
      const prev = list[j - 1];
      const cur = list[j];
      if (!prev || !cur || prev.before + fillDelta(prev) !== cur.before) return false;
    }
    return true;
  };
  if (isChained(items)) return items;
  const used = Array.from({ length: items.length }, () => false);
  const out: RealFill[] = [];
  const search = (expectedBefore: Amount | null): boolean => {
    if (out.length === items.length) return true;
    for (let k = 0; k < items.length; k += 1) {
      if (used[k]) continue;
      const item = items[k];
      if (!item) continue;
      if (expectedBefore !== null && item.before !== expectedBefore) continue;
      used[k] = true;
      out.push(item);
      if (search(item.before + fillDelta(item))) return true;
      out.pop();
      used[k] = false;
    }
    return false;
  };
  return search(null) ? out : null;
}

/** Keeps ascending `atMs` order and, when fills for the same coin share one millisecond, ensures their `before` chain lines up. */
function orderSameMsFills(lines: readonly RealFill[]): RealFill[] {
  const sorted = [...lines].sort((a, b) => a.atMs - b.atMs);
  for (let i = 0; i < sorted.length;) {
    const ms = sorted[i]?.atMs;
    let end = i + 1;
    while (end < sorted.length && sorted[end]?.atMs === ms) end += 1;
    if (end - i >= 2) {
      const byCoin = new Map<string, number[]>();
      for (let k = i; k < end; k += 1) {
        const coin = sorted[k]?.coin;
        if (coin === undefined) continue;
        const list = byCoin.get(coin);
        if (list) list.push(k);
        else byCoin.set(coin, [k]);
      }
      for (const indices of byCoin.values()) {
        if (indices.length < 2 || indices.length > 16) continue;
        const items = indices.flatMap((idx) => {
          const item = sorted[idx];
          return item ? [item] : [];
        });
        const chained = chainSameCoin(items);
        if (!chained) continue;
        for (let j = 0; j < indices.length; j += 1) {
          const slot = indices[j];
          const fill = chained[j];
          if (slot !== undefined && fill) sorted[slot] = fill;
        }
      }
    }
    i = end;
  }
  return sorted;
}

/** A list that is cut somewhere: it ends among the fills of its first moment. An empty one is whole. */
const cut = <T extends { readonly atMs: number }>(lines: readonly T[]): RealLines<T> => ({ lines, fromMs: lines[0] ? lines[0].atMs + 1 : null });

/** What was read a moment ago, with the newest lines behind it. Null: the two don't meet, so something could be missing in between. */
function joined(old: RealLines<RealFill>, { fromMs, lines }: RealLines<RealFill>): RealLines<RealFill> | null {
  if (fromMs === null) return { fromMs, lines };
  if (fromMs > (old.lines.at(-1)?.atMs ?? 0)) return null;
  return { fromMs: old.fromMs, lines: [...old.lines.filter(({ atMs }) => atMs < fromMs), ...lines.filter(({ atMs }) => atMs >= fromMs)] };
}

type Trades = (typeof TRADES)[number];
/** The newest trades of an account, as the open line tells them while the account itself is read. */
class Newest {
  private readonly lists = new Map<Trades, RealLines<RealFill>>();
  /** Not asked for yet, or something was traded since. */
  private readonly older = new Set<Trades>(TRADES);
  /** What holding positions cost. An hour that is paid meanwhile is missing here, and so may be the one before it for some seconds. */
  paid: RealLines<RealFunding> | null = null;

  constructor(private readonly address: string) {}

  hear(of: Trades | 'paid', data: Json): void {
    try {
      if (of === 'paid') {
        const lines = read.newestPaid(data);
        if (lines) this.paid = cut(lines);
        return;
      }
      const lines = read.newestOf(data, this.address);
      if (!lines) return void this.older.add(of);
      this.lists.set(of, cut(lines));
      this.older.delete(of);
    } catch {
      // What can't be read is not told. The whole list is asked for as before.
      if (of !== 'paid') this.lists.delete(of);
    }
  }

  /** What has to be told, or told again. Whoever takes it asks for it. */
  take(): readonly Trades[] {
    const asks = [...this.older];
    for (const of of asks) this.lists.delete(of);
    this.older.clear();
    return asks;
  }

  /** Null: one of the two lists didn't come, or misses what was traded since. */
  all(): RealTrades | null {
    const [fills, slices] = [this.lists.get('fills'), this.lists.get('slices')];
    return fills && slices && !this.older.size ? { fills, slices } : null;
  }
}

type Part = (typeof PARTS)[number];
const isPart = (of: Stream['of']): of is Part => PARTS.some((part) => part === of);
type Round = Partial<Record<Part, Json>>;
const isWhole = (round: Round): round is Required<Round> => PARTS.every((part) => round[part] !== undefined);

interface Listening {
  hear(news: AccountNews): void;
  gone(): void;
}

/** Everybody who is being read shares one connection. It is there only while somebody is. */
class Line {
  private socket: AddressSocket | null = null;
  private open: Promise<void> = Promise.resolve();
  private readonly listening = new Map<string, Listening>();

  constructor(
    private readonly connect: (url: string) => AddressSocket,
    private readonly said: (messages: number) => void,
  ) {}

  async join(address: string, who: Listening): Promise<void> {
    this.listening.set(address, who);
    if (this.socket === null) {
      const socket = openLine(this.connect);
      this.socket = socket;
      this.open = new Promise((ready) => {
        socket.onopen = () => ready();
        socket.onclose = () => {
          ready();
          this.end(socket);
        };
      });
      socket.onmessage = ({ data }) => {
        const news = newsOf(data);
        if (news) this.listening.get(news.address)?.hear(news);
      };
    }
    await this.open;
  }

  say(method: 'subscribe' | 'unsubscribe', stream: Stream): void {
    if (!this.socket) return;
    this.said(1);
    this.socket.send(streamMessage(method, stream));
  }

  leave(address: string): void {
    this.listening.delete(address);
    if (this.listening.size === 0 && this.socket) this.end(this.socket);
  }

  private end(socket: AddressSocket): void {
    if (this.socket !== socket) return;
    this.socket = null;
    const left = [...this.listening.values()];
    this.listening.clear();
    for (const who of left) who.gone();
    socket.close();
  }

  close(): void {
    if (this.socket) this.end(this.socket);
  }
}

/** Reads one public account on the real exchange, and can do nothing else there. */
export class AddressReader {
  private readonly line: Line;
  private readonly fetchImpl: AddressFetch;
  private readonly clock: () => number;
  private readonly kept = new Map<'coins' | 'lists', { readonly untilMs: number; readonly answer: Promise<Json> }>();

  private readonly reading = new Map<string, Promise<RealAccount>>();
  /** Both lists of an account's trades, by its address. */
  private readonly trades = new Map<string, { readonly untilMs: number; readonly lists: Map<Trades, Promise<RealLines<RealFill>>> }>();

  constructor(private readonly options: AddressReaderOptions) {
    this.line = new Line(options.connect ?? platformSocket, (messages) => options.allowance.said(messages));
    this.fetchImpl = options.fetch ?? platformFetch;
    this.clock = options.clock ?? Date.now;
  }

  /** What somebody pasted, as an address. Null: it is none. */
  static address(typed: unknown): string | null {
    return readAddress(typed);
  }

  /** An account's trades in one list. Its past begins where both lists tell everything. */
  static together({ fills, slices }: RealTrades): RealLines<RealFill> {
    const fromMs = Math.max(fills.fromMs ?? 0, slices.fromMs ?? 0);
    const lines = [...fills.lines, ...slices.lines].filter(({ atMs }) => atMs >= fromMs);
    return { fromMs: fromMs || null, lines: orderSameMsFills(lines) };
  }

  /** Whether what was traded is one side of a prediction market: no future, and no coin with a pair of its own either once the market has ended. */
  static isPrediction(coin: string): boolean {
    return read.predictionOf(coin) !== null;
  }

  close(): void {
    this.line.close();
  }

  /** `alone`: no question of the same chain follows, so what its answer cost holds up only the questions of others, never the answer itself. */
  private async ask(question: Question, turn: Turn = 'person', opts?: ReadOptions & { readonly alone?: true }): Promise<Json> {
    const { allowance } = this.options;
    const signal = opts?.signal;
    const timeoutMs = opts?.timeoutMs ?? (turn === 'replay' ? REPLAY_ANSWER_MS : undefined);
    const askOpts =
      signal || timeoutMs !== undefined ? { ...(signal ? { signal } : {}), ...(timeoutMs !== undefined ? { timeoutMs } : {}) } : undefined;
    const takeRoom = async (weight: number) => {
      if (signal?.aborted) throw new AddressReaderError('aborted', `${question.of} was cancelled`);
      try {
        await (signal ? allowance.room(weight, turn, signal) : allowance.room(weight, turn));
      } catch (error) {
        if (signal?.aborted || (error instanceof Error && Reflect.get(error, 'code') === 'aborted')) {
          throw new AddressReaderError('aborted', `${question.of} was cancelled`);
        }
        throw error;
      }
      if (signal?.aborted) throw new AddressReaderError('aborted', `${question.of} was cancelled`);
    };
    for (let tries = 0; ; tries++) {
      await takeRoom(weightOf(question));
      const { status, answer } = await ask(this.fetchImpl, question, askOpts).catch((error: unknown) => {
        if (error instanceof AddressReaderError) throw error;
        if (signal?.aborted) throw new AddressReaderError('aborted', `${question.of} was cancelled`);
        throw new AddressReaderError('down', `${question.of} got no answer: ${messageOf(error)}`);
      });
      if (answer !== undefined) {
        const more = Array.isArray(answer) && Object.hasOwn(LINES_MOST, question.of) ? Math.ceil(answer.length / LINES_FOR_ONE) : 0;
        if (more && opts?.alone) allowance.spent(more, turn);
        else if (more && !signal?.aborted) await takeRoom(more);
        return answer;
      }
      if (status === 429) allowance.held(HELD_MS);
      if (status !== 429 || tries > 0) throw new AddressReaderError('down', `${question.of} answered HTTP ${status}`);
    }
  }

  private keep(of: 'coins' | 'lists', forMs: number): Promise<Json> {
    const now = this.clock();
    const before = this.kept.get(of);
    if (before && before.untilMs > now) return before.answer;
    const answer = this.ask({ of }, 'first');
    this.kept.set(of, { untilMs: now + forMs, answer });
    answer.catch(() => this.kept.delete(of));
    return answer;
  }

  private async parsed<T>(what: Promise<Json>, how: (answer: Json) => T): Promise<T> {
    const answer = await what;
    try {
      return how(answer);
    } catch (error) {
      throw new AddressReaderError('unreadable', messageOf(error));
    }
  }

  async coins(turn: Turn = 'first', opts?: ReadOptions): Promise<RealCoins> {
    const now = this.clock();
    const before = this.kept.get('coins');
    if (before && before.untilMs > now) return this.parsed(before.answer, read.coinPricesOf);
    if (turn !== 'replay') return this.parsed(this.keep('coins', PRICES_KEPT_MS), read.coinPricesOf);
    const raw = await this.ask({ of: 'coins' }, 'replay', opts);
    const parsed = await this.parsed(Promise.resolve(raw), read.coinPricesOf);
    this.kept.set('coins', { untilMs: this.clock() + PRICES_KEPT_MS, answer: Promise.resolve(raw) });
    return parsed;
  }

  /** How the exchange keeps this account's dollars (`by list`, `together`, or `with loans`). */
  money(address: string, turn: Turn = 'person', opts?: ReadOptions): Promise<RealMoney> {
    return this.parsed(this.ask({ of: 'money', address }, turn, opts), read.moneyOf);
  }

  /** Point-in-time spot balances (including shared USDC on unified accounts) over HTTP (weight 2). */
  spot(address: string, turn: Turn = 'person', opts?: ReadOptions): Promise<readonly RealCoin[]> {
    return this.parsed(this.ask({ of: 'spot', address }, turn, opts), read.spotOf);
  }

  role(address: string, turn: Turn = 'person', opts?: ReadOptions): Promise<RealRole> {
    return this.parsed(this.ask({ of: 'role', address }, turn, opts), read.roleOf);
  }

  /** Who trades one of these markets in the next seconds, each once, whoever trades least first: a machine trades all the time. */
  async traders(coins: readonly string[]): Promise<readonly string[]> {
    const many = new Map<string, number>();
    const socket = openLine(this.options.connect ?? platformSocket);
    await new Promise<void>((done) => {
      const over = setTimeout(done, TRADERS_MS);
      socket.onopen = () => {
        this.options.allowance.said(coins.length);
        coins.forEach((coin) => socket.send(marketMessage('subscribe', { of: 'trades', coin })));
      };
      socket.onmessage = ({ data }) => tradersOf(data).forEach((one) => many.set(one, (many.get(one) ?? 0) + 1));
      socket.onclose = () => {
        clearTimeout(over);
        done();
      };
    });
    socket.onclose = null;
    socket.close();
    return [...many].sort(([, a], [, b]) => a - b).map(([address]) => address);
  }

  /** The other accounts of the same person. Their money is in none of this one's figures. */
  others(address: string): Promise<readonly RealSubAccount[]> {
    return this.parsed(this.ask({ of: 'others', address }), read.subAccountsOf);
  }

  /** What the account traded on each of the last days, for the fee it pays. */
  volume(address: string, turn: Turn = 'person', opts?: ReadOptions): Promise<ReadonlyMap<string, Amount>> {
    return this.parsed(this.ask({ of: 'volume', address }, turn, opts), read.volumeOf);
  }

  /**
   * The fills the exchange still tells of. An order that is worked off in slices is told in a list of its own, and the past begins where both lists
   * tell everything.
   */
  async fills(
    address: string,
    turn: Turn = 'past',
    { newest, next, ...opts }: FillsOptions = {},
  ): Promise<RealLines<RealFill>> {
    const ask = (of: Trades, when: Turn): Promise<RealLines<RealFill>> => {
      const answer = this.ask({ of, address }, when, when === 'replay' ? opts : { ...opts, alone: true });
      const told = this.parsed(answer, (rows) => read.fillsOf(rows, address)).then((lines) =>
        lines.length < LINES_MOST[of] ? { fromMs: null, lines } : cut(lines),
      );
      this.keepTrades(address, of, told);
      return told;
    };
    const kept = this.keptTrades(address);
    const again = !!kept?.size;
    const known = async (of: Trades): Promise<RealLines<RealFill> | null> => {
      if (!newest || newest[of].fromMs === null) return newest?.[of] ?? null;
      const old = await kept?.get(of)?.catch(() => null);
      return old ? joined(old, newest[of]) : null;
    };
    const [oldFills, oldSlices] = await Promise.all([known('fills'), known('slices')]);
    // Of trades that were read a moment ago nothing was to be asked, so nobody took a place for them. What is asked after all takes its own.
    const when = (): Turn => {
      if (!again || !newest || !next) return turn;
      return next(AddressReader.together({ fills: oldFills ?? newest.fills, slices: oldSlices ?? newest.slices }));
    };
    if (!newest || !next || oldFills || oldSlices) {
      const first = oldFills && oldSlices ? turn : when();
      const [fills, slices] = await Promise.all([oldFills ?? ask('fills', first), oldSlices ?? ask('slices', first)]);
      return AddressReader.together({ fills, slices });
    }
    const fills = await ask('fills', when());
    const second = next(AddressReader.together({ fills, slices: newest.slices }));
    return AddressReader.together({ fills, slices: await ask('slices', second) });
  }

  /** Its trades were read a moment ago, or are being read. With its newest ones they cost no question. */
  hasTrades(address: string): boolean {
    return !!this.keptTrades(address)?.size;
  }

  private keptTrades(address: string): ReadonlyMap<Trades, Promise<RealLines<RealFill>>> | null {
    const now = this.clock();
    for (const [old, { untilMs }] of this.trades) if (untilMs <= now) this.trades.delete(old);
    return this.trades.get(address)?.lists ?? null;
  }

  private keepTrades(address: string, of: Trades, told: Promise<RealLines<RealFill>>): void {
    const lists = this.trades.get(address)?.lists ?? new Map<Trades, Promise<RealLines<RealFill>>>();
    lists.set(of, told);
    this.trades.delete(address);
    this.trades.set(address, { untilMs: this.clock() + TRADES_KEPT_MS, lists });
    for (const [oldest] of this.trades) if (this.trades.size > TRADES_KEPT) this.trades.delete(oldest);
    // One that didn't come serves nobody.
    told.catch(() => lists.get(of) === told && lists.delete(of));
  }

  /**
   * What holding positions cost between two moments, both of them in it, the oldest first. The exchange tells the oldest lines first, so whoever wants
   * the newest asks for a short time. Null: more happened in it than this reader asks for, and a sum with a hole is wrong.
   */
  funding(
    address: string,
    { fromMs, untilMs, signal, timeoutMs }: { readonly fromMs: number; readonly untilMs: number } & ReadOptions,
    turn: Turn = 'past',
  ): Promise<readonly RealFunding[] | null> {
    const opts =
      signal !== undefined || timeoutMs !== undefined
        ? { ...(signal ? { signal } : {}), ...(timeoutMs !== undefined ? { timeoutMs } : {}) }
        : undefined;
    return this.since(
      { of: 'funding', address, sinceMs: fromMs, untilMs, turn, ...(opts ? { opts } : {}) },
      read.fundingOf,
      (one) => `${one.coin}:${one.atMs}`,
    );
  }

  /** What came to the account and left it without a trade since then. It is whole from behind the last one of a kind that nobody here knows. */
  async moves(address: string, sinceMs: number, turn: Turn = 'past'): Promise<RealLines<RealMove>> {
    const rows = await this.since({ of: 'moves', address, sinceMs, turn }, (data) => read.movesOf(data, address), idOf);
    if (!rows) return { fromMs: this.clock(), lines: [] };
    const fromMs = rows.reduce((from, { atMs, move }) => (move === null ? Math.max(from, atMs + 1) : from), sinceMs);
    const lines = rows.flatMap(({ atMs, move }) => (move === null || move === 'nothing' || atMs < fromMs ? [] : [move]));
    return { fromMs, lines: lines.sort((a, b) => a.atMs - b.atMs) };
  }

  /**
   * Non-trade ledger updates since `sinceMs` expressed as exact USDC margin-pool effects.
   * Null: more than 6,000 updates occurred since `sinceMs`, so newer rows could be missing.
   */
  marginMoves(address: string, sinceMs: number, opts?: ReadOptions & { readonly turn?: Turn }): Promise<readonly RealMarginMove[] | null> {
    const turn = opts?.turn ?? 'past';
    return this.since(
      { of: 'moves', address, sinceMs, turn, ...(opts ? { opts } : {}) },
      (data) => read.marginMovesOf(data, address),
      (one) => one.id,
    );
  }

  /** A list that goes on from a moment, answer after answer, the oldest first. Null: its newest lines are out of reach. */
  private async since<T extends { readonly atMs: number }>(
    { sinceMs, turn, opts, ...asked }: Extract<Question, { readonly of: Since }> & { readonly turn: Turn; readonly opts?: ReadOptions },
    how: (answer: Json) => T[],
    key: (one: T) => string,
  ): Promise<readonly T[] | null> {
    const found = new Map<string, T>();
    let from = sinceMs;
    for (let n = 0; n < SINCE_ASKED_MOST; n++) {
      const lines = await this.parsed(this.ask({ ...asked, sinceMs: from }, turn, opts), how);
      for (const one of lines) found.set(key(one), one);
      if (lines.length < LINES_MOST[asked.of]) return [...found.values()].sort((a, b) => a.atMs - b.atMs);
      from = Math.max(from + 1, lines.at(-1)?.atMs ?? from);
    }
    return null;
  }

  private async lists(turn: Turn, opts?: ReadOptions): Promise<ReadonlyMap<string, number>> {
    const now = this.clock();
    const before = this.kept.get('lists');
    if (before && before.untilMs > now) return this.parsed(before.answer, read.tokensOf);
    if (turn !== 'replay') return this.parsed(this.keep('lists', LISTS_KEPT_MS), read.tokensOf);
    const raw = await this.ask({ of: 'lists' }, 'replay', opts);
    const parsed = await this.parsed(Promise.resolve(raw), read.tokensOf);
    this.kept.set('lists', { untilMs: this.clock() + LISTS_KEPT_MS, answer: Promise.resolve(raw) });
    return parsed;
  }

  /** Point-in-time snapshot of the account's open perp positions across every market list (main + builder dexes) over HTTP (weight 2 per list). */
  async positions(address: string, turn: Turn = 'person', opts?: ReadOptions): Promise<readonly RealList[]> {
    const tokens = await this.lists(turn, opts);
    return Promise.all(
      [...tokens].map(async ([list, token]) => {
        const state = await this.parsed(
          this.ask({ of: 'state', address, ...(list === '' ? {} : { dex: list }) }, turn, opts),
          read.stateOf,
        );
        return { list, token, worth: state.worth, positions: state.positions, atMs: state.atMs };
      }),
    );
  }

  /** Point-in-time snapshot of specific market lists only (weight 2 per list), for confirming a consistent reading. */
  async states(address: string, dexes: readonly string[], opts?: ReadOptions & { readonly turn?: Turn }): Promise<readonly RealList[]> {
    const turn = opts?.turn ?? 'person';
    const tokens = await this.lists(turn, opts);
    return Promise.all(
      dexes.map(async (list) => {
        const token = tokens.get(list);
        if (token === undefined) throw new AddressReaderError('unreadable', 'unknown market list');
        const state = await this.parsed(
          this.ask({ of: 'state', address, ...(list === '' ? {} : { dex: list }) }, turn, opts),
          read.stateOf,
        );
        return { list, token, worth: state.worth, positions: state.positions, atMs: state.atMs };
      }),
    );
  }

  /**
   * Fills inside `[fromMs, untilMs]` (both regular fills and TWAP slices). Hyperliquid caps each list at 2,000 rows oldest-first;
   * `truncated` is true when either list hit the cap and newer fills up to `untilMs` may be missing.
   */
  async fillsByTime(
    address: string,
    { fromMs, untilMs }: { readonly fromMs: number; readonly untilMs?: number },
    opts?: ReadOptions & { readonly turn?: Turn },
  ): Promise<RealLines<RealFill> & { readonly truncated: boolean }> {
    const turn = opts?.turn ?? 'past';
    const told = await Promise.all(
      (['fillsWindow', 'slicesWindow'] as const).map(async (of) => {
        const lines = await this.parsed(
          this.ask({ of, address, sinceMs: fromMs, ...(untilMs === undefined ? {} : { untilMs }) }, turn, opts),
          (answer) => read.fillsOf(answer, address, 'oldest-first'),
        );
        return { lines, truncated: lines.length >= LINES_MOST[of] };
      }),
    );
    const truncated = told.some((list) => list.truncated);
    const seen = new Map<string, RealFill>();
    for (const list of told) for (const f of list.lines) seen.set(`${f.id}:${f.side}`, f);
    const lines = orderSameMsFills([...seen.values()]);
    return { fromMs, lines, truncated };
  }

  /** What the exchange counts for the address in all, now and over time. */
  record(address: string, turn: Turn = 'person', opts?: ReadOptions): Promise<RealRecord> {
    return this.parsed(this.ask({ of: 'total', address }, turn, opts), read.recordOf);
  }

  /**
   * The whole account at one moment: read until two readings agree. Two people who ask for the same one get the same reading. `past`: nobody waits
   * for it, so it lets everybody else go first and leaves out the newest trades.
   */
  async account(
    address: string,
    { turn = 'person', signal }: { readonly turn?: 'person' | 'past'; readonly signal?: AbortSignal } = {},
  ): Promise<RealAccount> {
    if (!signal?.aborted && !this.reading.has(address))
      await this.options.allowance.quiet(turn, signal).catch((error: unknown) => {
        if (!signal?.aborted) throw error;
      });
    if (signal?.aborted) throw new AddressReaderError('aborted', 'account read was cancelled');
    const running = this.reading.get(address) ?? this.read(address, turn).finally(() => this.reading.delete(address));
    this.reading.set(address, running);
    if (!signal) return running;
    return new Promise<RealAccount>((resolve, reject) => {
      const onAbort = () => reject(new AddressReaderError('aborted', 'account read was cancelled'));
      signal.addEventListener('abort', onAbort, { once: true });
      running.then(
        (value) => {
          signal.removeEventListener('abort', onAbort);
          resolve(value);
        },
        (err: unknown) => {
          signal.removeEventListener('abort', onAbort);
          reject(err);
        },
      );
    });
  }

  private async read(address: string, turn: 'person' | 'past'): Promise<RealAccount> {
    const paidIn = () => this.parsed(this.keep('lists', LISTS_KEPT_MS), read.tokensOf);
    // It is awaited below. Until then a refusal has to wait there and not end the process.
    const known = paidIn();
    known.catch(() => undefined);
    const leverage = new Map<string, RealLeverage>();
    const streams = new Set<Stream>();
    const newest = new Newest(address);
    let round: Round = {};
    let whole: ((round: Required<Round>) => void) | null = null;
    let lost: (error: AddressReaderError) => void = () => undefined;
    const gone = new Promise<never>((_, refuse) => (lost = refuse));
    gone.catch(() => undefined);
    const drop = (stream: Stream) => {
      this.line.say('unsubscribe', stream);
      streams.delete(stream);
    };
    const listen = (stream: Stream) => {
      this.line.say('subscribe', stream);
      streams.add(stream);
    };
    const next = (): Promise<Required<Round>> => {
      round = {};
      const answer = new Promise<Required<Round>>((take) => (whole = take));
      const asks = turn === 'past' ? [] : newest.take();
      for (const old of streams) if (isPart(old.of) || asks.some((of) => of === old.of)) drop(old);
      // No reading waits for the newest trades. They are told once, and again only when something was traded since.
      for (const of of [...asks, ...PARTS]) listen({ of, address });
      return Promise.race([answer, gone]);
    };
    const silent = setTimeout(() => lost(new AddressReaderError('down', 'the exchange said nothing about the account')), SILENT_MS);
    try {
      await this.line.join(address, {
        hear: ({ of, data }) => {
          if (of === 'leverage') {
            const set = read.leverageSet(data);
            if (set) leverage.set(...set);
          } else if (isPart(of)) {
            round[of] = data;
            if (isWhole(round)) whole?.(round);
          } else newest.hear(of, data);
        },
        gone: () => lost(new AddressReaderError('down', 'the connection to the exchange ended')),
      });
      if (turn === 'person') listen({ of: 'paid', address });
      const first = await next();
      let tokens = await known;
      if (this.isNew(first, tokens)) {
        this.kept.delete('lists');
        tokens = await paidIn();
      }
      const said = await this.parsed(Promise.resolve(first.about), read.moneySaid);
      const money = said ?? (await this.parsed(this.ask({ of: 'money', address }), read.moneyOf));
      const until = this.clock() + AGREE_MS;
      let before = this.putTogether(first, money, tokens);
      this.leverages(before).forEach((coin) => listen({ of: 'leverage', address, coin }));
      for (;;) {
        const now = this.putTogether(await next(), money, tokens);
        const steady = read.agree(before, now);
        if (steady || this.clock() > until) {
          // An account that keeps trading is ahead of what was told about its trades.
          const trades = steady ? newest.all() : null;
          return { ...now, leverage, steady, ...(trades && { newest: trades }), ...(newest.paid && { paid: newest.paid }) };
        }
        before = now;
      }
    } finally {
      clearTimeout(silent);
      for (const stream of streams) drop(stream);
      this.line.leave(address);
    }
  }

  private leverages({ orders, lists }: Pick<RealAccount, 'orders' | 'lists'>): string[] {
    const held = new Set(lists.flatMap(({ positions }) => positions.map(({ coin }) => coin)));
    const waiting = orders.filter(({ coin, closesOnly }) => !closesOnly && !held.has(coin) && isMarket(coin));
    return [...new Set(waiting.map(({ coin }) => coin))].slice(0, LEVERAGES);
  }

  /** The exchange opened a market list since its lists were asked, and this account has something on it. */
  private isNew({ places }: Required<Round>, tokens: ReadonlyMap<string, number>): boolean {
    try {
      return read.placesOf(places).lists.some((list) => !tokens.has(list.list) && read.isUsed(list));
    } catch (error) {
      throw new AddressReaderError('unreadable', messageOf(error));
    }
  }

  private putTogether(
    round: Required<Round>,
    money: RealMoney,
    tokens: ReadonlyMap<string, number>,
  ): Omit<RealAccount, 'steady' | 'leverage' | 'newest' | 'paid'> {
    try {
      const { atMs, lists } = read.placesOf(round.places);
      return {
        money,
        atMs,
        lists: lists.flatMap((list) => {
          const token = tokens.get(list.list);
          if (token !== undefined) return [{ ...list, token }];
          if (read.isUsed(list)) throw new Error('venue answer: nobody says what a market list is paid in');
          return [];
        }),
        coins: read.coinsOf(round.coins),
        orders: read.ordersOf(round.orders),
        ordersCut: read.ordersCut(round.orders),
        sliced: read.slicedOf(round.sliced),
      };
    } catch (error) {
      throw new AddressReaderError('unreadable', messageOf(error));
    }
  }
}
