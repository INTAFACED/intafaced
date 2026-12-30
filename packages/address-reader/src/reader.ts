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
  linesWeight,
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
  type RealPastOrder,
  type RealRecord,
  type RealRole,
  type RealSubAccount,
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
/** Replay lookups run on their own low-priority queue and cancel cooperatively rather than cutting off at 5s. */
const REPLAY_ANSWER_MS = 15_000;
/** Markets with an order and no position, whose leverage is asked for. Beyond them an order opens with the exchange's own first one. */
const LEVERAGES = 50;
const PARTS = ['about', 'places', 'coins', 'orders', 'sliced'] as const;

/** 6,000 lines. */
const SINCE_ASKED_MOST = 12;

/** Who the answer is for: `person` waits for it, and the past comes after everybody who does. */
type Turn = Parameters<Allowance['room']>[1];
/** Those stand in a line of their own and wait for as long as it takes. */
const isPatient = (turn: Turn): boolean => turn === 'replay' || turn === 'follow' || turn === 'ahead';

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

type Part = (typeof PARTS)[number];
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

  constructor(private readonly connect: (url: string) => AddressSocket) {}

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
    this.socket?.send(streamMessage(method, stream));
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

  constructor(private readonly options: AddressReaderOptions) {
    this.line = new Line(options.connect ?? platformSocket);
    this.fetchImpl = options.fetch ?? platformFetch;
    this.clock = options.clock ?? Date.now;
  }

  /** What somebody pasted, as an address. Null: it is none. */
  static address(typed: unknown): string | null {
    return readAddress(typed);
  }

  /** Whether what was traded is one side of a prediction market: no future, and no coin with a pair of its own either once the market has ended. */
  static isPrediction(coin: string): boolean {
    return read.predictionOf(coin) !== null;
  }

  close(): void {
    this.line.close();
  }

  /** `alone`: no question of the same chain follows, so what its answer cost holds up only the questions of others, never the answer itself. */
  private ask(question: Question, turn: Turn = 'person', opts?: ReadOptions & { readonly alone?: true }): Promise<Json> {
    const asks = () => this.askNow(question, turn, opts);
    return opts?.once ? opts.once(JSON.stringify(question), asks) : asks();
  }

  private async askNow(question: Question, turn: Turn, opts?: ReadOptions & { readonly alone?: true }): Promise<Json> {
    const { allowance } = this.options;
    const signal = opts?.signal;
    const timeoutMs = opts?.timeoutMs ?? (isPatient(turn) ? REPLAY_ANSWER_MS : undefined);
    const askOpts =
      signal || timeoutMs !== undefined ? { ...(signal ? { signal } : {}), ...(timeoutMs !== undefined ? { timeoutMs } : {}) } : undefined;
    const takeRoom = async (weight: number): Promise<(unused: number) => void> => {
      let giveBack: ((unused: number) => void) | undefined | void;
      if (signal?.aborted) throw new AddressReaderError('aborted', `${question.of} was cancelled`);
      try {
        giveBack = await (signal ? allowance.room(weight, turn, signal) : allowance.room(weight, turn));
      } catch (error) {
        if (signal?.aborted || (error instanceof Error && Reflect.get(error, 'code') === 'aborted')) {
          throw new AddressReaderError('aborted', `${question.of} was cancelled`);
        }
        throw error;
      }
      if (signal?.aborted) {
        giveBack?.(weight);
        throw new AddressReaderError('aborted', `${question.of} was cancelled`);
      }
      return (unused) => giveBack?.(unused);
    };
    // Nobody sits in front of a trader's months, and they are asked beside everybody who does: what the answer can cost at most is taken before it is
    // asked, and what it didn't cost is given back. Counted afterwards, a few full answers at once went far over the share they have.
    const most = turn === 'follow' ? linesWeight(question) : 0;
    for (let tries = 0; ; tries++) {
      const giveBack = await takeRoom(weightOf(question) + most);
      const { status, answer } = await ask(this.fetchImpl, question, askOpts).catch((error: unknown) => {
        if (error instanceof AddressReaderError) throw error;
        if (signal?.aborted) throw new AddressReaderError('aborted', `${question.of} was cancelled`);
        throw new AddressReaderError('down', `${question.of} got no answer: ${messageOf(error)}`);
      });
      if (answer !== undefined) {
        const more = Array.isArray(answer) && Object.hasOwn(LINES_MOST, question.of) ? Math.ceil(answer.length / LINES_FOR_ONE) : 0;
        if (most > 0) giveBack(most - more);
        else if (more && opts?.alone) void allowance.room(more, turn).catch(() => undefined);
        else if (more && !signal?.aborted) await takeRoom(more);
        return answer;
      }
      // Nothing was told, so no line of it is paid for.
      giveBack(most);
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
    if (turn !== 'replay' && turn !== 'ahead') return this.parsed(this.keep('coins', PRICES_KEPT_MS), read.coinPricesOf);
    const raw = await this.ask({ of: 'coins' }, turn, opts);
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
      socket.onopen = () => coins.forEach((coin) => socket.send(marketMessage('subscribe', { of: 'trades', coin })));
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
  others(address: string, turn: Turn = 'person', opts?: ReadOptions): Promise<readonly RealSubAccount[]> {
    return this.parsed(this.ask({ of: 'others', address }, turn, opts), read.subAccountsOf);
  }

  /** What the account traded on each of the last days, for the fee it pays. */
  volume(address: string, turn: Turn = 'person', opts?: ReadOptions): Promise<ReadonlyMap<string, Amount>> {
    return this.parsed(this.ask({ of: 'volume', address }, turn, opts), read.volumeOf);
  }

  /**
   * The fills the exchange still tells of. An order that is worked off in slices is told in a list of its own, and the past begins where both lists
   * tell everything.
   */
  async fills(address: string, turn: Turn = 'past', opts?: ReadOptions): Promise<RealLines<RealFill>> {
    const told = await Promise.all(
      (['fills', 'slices'] as const).map(async (of) => {
        const answer = this.ask({ of, address }, turn, isPatient(turn) ? opts : { ...opts, alone: true });
        const lines = await this.parsed(answer, (rows) => read.fillsOf(rows, address));
        // A full answer ends somewhere among the fills of its first moment.
        return { lines, fromMs: lines.length < LINES_MOST[of] ? 0 : (lines[0]?.atMs ?? 0) + 1 };
      }),
    );
    const fromMs = Math.max(...told.map((list) => list.fromMs));
    const lines = told.flatMap((list) => list.lines).filter(({ atMs }) => atMs >= fromMs);
    return { fromMs: fromMs || null, lines: orderSameMsFills(lines) };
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
  async moves(
    address: string,
    sinceMs: number,
    how: Turn | (ReadOptions & { readonly turn: Turn }) = 'past',
  ): Promise<RealLines<RealMove> & { readonly older?: readonly RealMove[] }> {
    const { turn, ...opts } = typeof how === 'string' ? { turn: how } : how;
    const rows = await this.since({ of: 'moves', address, sinceMs, turn, opts }, (data) => read.movesOf(data, address), idOf);
    if (!rows) return { fromMs: this.clock(), lines: [] };
    const fromMs = rows.reduce((from, { atMs, move }) => (move === null ? Math.max(from, atMs + 1) : from), sinceMs);
    const known = rows.flatMap(({ move }) => (move === null || move === 'nothing' ? [] : [move])).sort((a, b) => a.atMs - b.atMs);
    return { fromMs, lines: known.filter(({ atMs }) => atMs >= fromMs), older: known.filter(({ atMs }) => atMs < fromMs) };
  }

  /**
   * Non-trade ledger updates since `sinceMs` expressed as exact USDC margin-pool effects.
   * Null: more than 6,000 updates occurred since `sinceMs`, so newer rows could be missing.
   */
  marginMoves(address: string, sinceMs: number, opts?: ReadOptions & { readonly turn?: Turn }): Promise<readonly RealMarginMove[] | null> {
    const turn = opts?.turn ?? 'past';
    return this.since(
      { of: 'moves', address, sinceMs, turn, opts },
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
    if (turn !== 'replay' && turn !== 'ahead') return this.parsed(this.keep('lists', LISTS_KEPT_MS), read.tokensOf);
    const raw = await this.ask({ of: 'lists' }, turn, opts);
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
   * `truncated` is true when either list hit the cap and newer fills up to `untilMs` may be missing. `wholeBeforeMs`: before this moment none is, in
   * neither list, so whoever reads on begins there. The two lists end at different moments, and the last fill of both together says nothing.
   */
  async fillsByTime(
    address: string,
    { fromMs, untilMs }: { readonly fromMs: number; readonly untilMs?: number },
    opts?: ReadOptions & { readonly turn?: Turn },
  ): Promise<RealLines<RealFill> & { readonly truncated: boolean; readonly wholeBeforeMs?: number }> {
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
    const ends = told.filter((list) => list.truncated).map(({ lines }) => lines.at(-1)?.atMs ?? fromMs);
    const seen = new Map<string, RealFill>();
    for (const list of told) for (const f of list.lines) seen.set(`${f.id}:${f.side}`, f);
    const lines = orderSameMsFills([...seen.values()]);
    return ends.length === 0 ? { fromMs, lines, truncated: false } : { fromMs, lines, truncated: true, wholeBeforeMs: Math.min(...ends) };
  }

  /**
   * The orders that stand now in these market lists, and all others the exchange still tells of. What stands is asked first: an order that ends
   * between the two answers is then in both. One that was placed long ago and still stands is only in the first.
   */
  async orders(
    address: string,
    dexes: readonly string[],
    opts?: ReadOptions & { readonly turn?: Turn },
  ): Promise<{ readonly standing: readonly RealPastOrder[]; readonly past: RealLines<RealPastOrder> }> {
    const turn = opts?.turn ?? 'past';
    const standing = await Promise.all(
      dexes.map((dex) => this.parsed(this.ask({ of: 'open', address, ...(dex === '' ? {} : { dex }) }, turn, opts), read.standingOf)),
    );
    return { standing: standing.flat(), past: await this.parsed(this.ask({ of: 'past', address }, turn, opts), read.pastOrdersOf) };
  }

  /** What the exchange counts for the address in all, now and over time. */
  record(address: string, turn: Turn = 'person', opts?: ReadOptions): Promise<RealRecord> {
    return this.parsed(this.ask({ of: 'total', address }, turn, opts), read.recordOf);
  }

  /** The whole account at one moment: read until two readings agree. Two people who ask for the same one get the same reading. */
  account(address: string, opts?: { readonly signal?: AbortSignal }): Promise<RealAccount> {
    if (opts?.signal?.aborted) return Promise.reject(new AddressReaderError('aborted', 'account read was cancelled'));
    const running = this.reading.get(address) ?? this.read(address).finally(() => this.reading.delete(address));
    this.reading.set(address, running);
    const signal = opts?.signal;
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

  private async read(address: string): Promise<RealAccount> {
    const paidIn = () => this.parsed(this.keep('lists', LISTS_KEPT_MS), read.tokensOf);
    // It is awaited below. Until then a refusal has to wait there and not end the process.
    const known = paidIn();
    known.catch(() => undefined);
    const leverage = new Map<string, RealLeverage>();
    const streams = new Set<Stream>();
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
      for (const old of streams) if (old.of !== 'leverage') drop(old);
      for (const of of PARTS) listen({ of, address });
      return Promise.race([answer, gone]);
    };
    const silent = setTimeout(() => lost(new AddressReaderError('down', 'the exchange said nothing about the account')), SILENT_MS);
    try {
      await this.line.join(address, {
        hear: ({ of, data }) => {
          if (of === 'leverage') {
            const set = read.leverageSet(data);
            if (set) leverage.set(...set);
            return;
          }
          round[of] = data;
          if (isWhole(round)) whole?.(round);
        },
        gone: () => lost(new AddressReaderError('down', 'the connection to the exchange ended')),
      });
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
        if (steady || this.clock() > until) return { ...now, leverage, steady };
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
  ): Omit<RealAccount, 'steady' | 'leverage'> {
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
