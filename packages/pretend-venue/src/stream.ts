import { deflateRawSync } from 'node:zlib';
import type { WebSocket } from 'ws';
import { text } from './decimal.js';
import { info, assetCtxs, levelsOf } from './info.js';
import { candles, INTERVALS } from './market-data.js';
import type { View } from './view.js';
import type { Order, Row, World } from './world.js';
import { dictOf, isDict, type Dict } from './dict.js';
import { sure } from '@intafaced/feature-kit';

/**
 * The websocket side. Every connection hears the world as its own server sees it: one that is behind says old things late, one that stands
 * still says nothing. "Seen" means seen on the public test network on 23 December 2026.
 */

export type Side = readonly (readonly [px: string, sz: string])[];
export interface Book {
  readonly time: number;
  readonly bids: Side;
  readonly asks: Side;
}
/** What becomes of one message on its way. */
export interface Fate {
  readonly isLost?: boolean;
  readonly isDoubled?: boolean;
  /** It arrives so much later, and those after it overtake it. */
  readonly lateMs?: number;
}
interface Line {
  readonly ws: WebSocket;
  readonly number: number;
  readonly subs: Map<string, { readonly user: string | null; readonly look: (view: View) => void }>;
  /** What waits while it hangs. A venue that hangs loses nothing: it answers late, or the connection ends first. */
  readonly held: (() => void)[];
  isHanging: boolean;
  /** When the way is free for the next message: none overtakes another. */
  free: number;
  told: number;
}
interface Asked {
  readonly coin: string;
  readonly interval: string;
  readonly user: string;
}
/** Says what a new subscription hears first, and gives back what tells the rest. */
type Feed = (asked: Asked, start: View, say: (data: unknown, channel?: string) => void) => (view: View) => void;

/** External: a book at most twice a second. */
const BOOK_MS = 500;
/** Seen, for a few seconds only. */
const CONTEXT_MS = 1_000;
const MIDS_MS = 5_000;
const FILLS_LISTED = 30;
const FUNDINGS_LISTED = 100;
/** External: "The server will close any connection if it hasn't sent a message to it in the last 60 seconds." */
const IDLE_MS = 60_000;
/** External: "Maximum of 10 unique users across user-specific websocket subscriptions". */
const MOST_USERS = 10;
/** External: "Maximum of 10 websocket connections", "Maximum of 30 new websocket connections per minute", "Maximum of 1000 websocket subscriptions". */
const MOST_LINES = 10;
const MOST_NEW_LINES = 30;
const MOST_SUBSCRIPTIONS = 1_000;
const MINUTE_MS = 60_000;
const LIQUIDATOR = `0x${'6'.repeat(40)}`;

const OF_USER = new Set([
  'userFills',
  'orderUpdates',
  'userEvents',
  'userFundings',
  'userNonFundingLedgerUpdates',
  'clearinghouseState',
  'openOrders',
  'spotState',
  'activeAssetData',
]);
/** They name a person and a market. */
const OF_USER_IN_MARKET = new Set(['activeAssetData']);
/** They name no market: each tells of all of them. */
const OF_ALL = new Set(['allMids', 'assetCtxs', 'fastAssetCtxs']);
/** What an account has comes at every change, and as often as this without one. */
const STATE_MS = 5_000;
/** The venue confirms a subscription with these added. */
const FILLED_IN: Readonly<Record<string, Dict>> = {
  l2Book: { nSigFigs: null, mantissa: null, fast: false },
  l2: { s: null, m: null },
  userFills: { aggregateByTime: false },
};

export class Stream {
  /** How long a message to this connection travels. It never overtakes another one. */
  delay: (connection: number) => number = () => 0;
  /** What becomes of each message a feed sends. Confirmations and first lists always arrive. */
  fate: (connection: number, channel: string) => Fate = () => ({});
  /** So many connections are still to be lost right after their first subscription is confirmed. */
  losesAfterConfirming = 0;
  /** Seen: a subscription to a market that does not exist ends the connection without a word. */
  unknownMarket: 'close' | 'error' = 'close';
  /** A change to the compressed book: packed (`c`), or the same as plain JSON (`u`). */
  l2Form: 'c' | 'u' = 'c';
  /** After a full compressed book, also send the change that led to it, as the venue sometimes does. */
  isEchoing = false;
  tradesListed = 30;
  /** Whether the venue's caps on connections and subscriptions count. Its cap on users always does. */
  isLimited = false;
  /** Connections and subscriptions that were turned away because of a cap. */
  turnedAway = 0;
  private opened: number[] = [];
  /** Channels that say nothing by themselves, only what `send` gives them. */
  readonly quiet = new Set<string>();
  connectionsMade = 0;

  private readonly lines = new Map<WebSocket, Line>();
  private readonly timer: NodeJS.Timeout | undefined;
  private readonly onChange = (): void => this.look();

  /**
   * It looks after every change of the world, and every so often because a server that is behind moves on without one. In a world with its
   * own clock it looks when the test moves that clock, so nothing depends on this computer's.
   */
  constructor(
    protected readonly world: World,
    private readonly viewOf: (connection: number) => View,
    everyMs = 50,
  ) {
    world.onChange.push(this.onChange);
    if (world.isManual) {
      const advance = world.advance.bind(world);
      world.advance = (ms) => {
        advance(ms);
        this.look();
      };
    } else if (Number.isFinite(everyMs)) this.timer = setInterval(this.onChange, everyMs).unref();
  }
  close(): void {
    clearInterval(this.timer);
    const at = this.world.onChange.indexOf(this.onChange);
    if (at >= 0) this.world.onChange.splice(at, 1);
    this.drop('all');
  }

  // ---- what tests do ----

  /** The open connections, in the order they were made. */
  get sockets(): WebSocket[] {
    return [...this.lines.keys()];
  }
  numberOf(socket: WebSocket | undefined): number {
    return (socket && this.lines.get(socket)?.number) ?? -1;
  }
  /** As `type|market`, `candle|market|interval` or `type|address`. */
  subscriptions(socket: WebSocket): string[] {
    return [...(this.lines.get(socket)?.subs.keys() ?? [])];
  }
  /** Ends connections without a word: all, or the one at this place among the open ones. */
  drop(which: 'all' | number): void {
    for (const socket of which === 'all' ? this.sockets : this.sockets.slice(which, which + 1)) socket.terminate();
  }
  /** Nothing is heard or said any more, on every open connection or on one, by its number. Afterwards everything held goes through. */
  hang(on: boolean, connection?: number): void {
    for (const line of this.lines.values()) {
      if (connection !== undefined && line.number !== connection) continue;
      line.isHanging = on;
      if (!on) for (const act of line.held.splice(0)) act();
    }
  }
  /** Sends one text, as given, to everyone with this subscription, or only to those at these places among the open connections. */
  send(
    subscription: string,
    { message, only, lateMs = 0 }: { message: string; only?: number | readonly number[] | undefined; lateMs?: number | undefined },
  ): void {
    [...this.lines.values()].forEach((line, i) => {
      if (line.subs.has(subscription) && (only === undefined || [only].flat().includes(i))) this.out(line, message, lateMs);
    });
  }
  /** The same to everyone who listens to anything at all. */
  sendAll(message: string): void {
    for (const line of this.lines.values()) if (line.subs.size > 0) this.out(line, message);
  }
  /** Tells every connection what is new for it. */
  look(): void {
    for (const line of this.lines.values()) {
      if (Date.now() - line.told > IDLE_MS) line.ws.close();
      if (line.subs.size === 0) continue;
      const view = this.viewOf(line.number);
      for (const { look } of line.subs.values()) look(view);
    }
  }

  // ---- connections ----

  /** Whether a new connection fits under the venue's caps. Asking counts as opening one. */
  takesAnother(): boolean {
    const now = Date.now();
    this.opened = this.opened.filter((at) => at > now - MINUTE_MS);
    const fits = this.lines.size < MOST_LINES && this.opened.length < MOST_NEW_LINES;
    if (fits) this.opened.push(now);
    else this.turnedAway += 1;
    return fits;
  }

  accept(ws: WebSocket): void {
    const line: Line = { ws, number: this.connectionsMade, subs: new Map(), held: [], isHanging: false, free: 0, told: Date.now() };
    this.connectionsMade += 1;
    this.lines.set(ws, line);
    ws.on('close', () => this.lines.delete(ws));
    ws.on('error', () => undefined);
    const hear = (raw: string): void => {
      if (line.isHanging) line.held.push(() => hear(raw));
      else this.answer(line, raw);
    };
    ws.on('message', (data) => hear(String(data)));
  }

  /** Everything goes out through here. */
  private out(line: Line, message: string, lateMs = 0): void {
    if (line.isHanging) return void line.held.push(() => this.out(line, message, lateMs));
    const now = Date.now();
    const travel = this.delay(line.number);
    const post = (): void => {
      if (line.isHanging) return void line.held.push(post);
      if (line.ws.readyState !== line.ws.OPEN) return;
      line.told = Date.now();
      line.ws.send(message);
    };
    if (travel === 0 && lateMs === 0 && line.free <= now) return post();
    const at = Math.max(now + travel, line.free) + lateMs;
    if (lateMs === 0) line.free = at;
    setTimeout(post, at - now);
  }

  private answer(line: Line, raw: string): void {
    const say = (channel: string, data?: unknown): void => this.out(line, JSON.stringify({ channel, data }));
    let ask: Dict | null = null;
    try {
      const said: unknown = JSON.parse(raw);
      ask = isDict(said) ? said : null;
    } catch {
      // Answered below, like everything else that cannot be read.
    }
    if (ask?.method === 'ping') return say('pong');
    const wanted = ask?.subscription;
    if ((ask?.method !== 'subscribe' && ask?.method !== 'unsubscribe') || !isDict(wanted))
      return say('error', `Error parsing JSON into valid websocket request: ${raw}`);

    const word = (value: unknown): string => (typeof value === 'string' ? value : '');
    const type = word(wanted.type);
    const [coin, interval, user] = [word(type === 'l2' ? wanted.c : wanted.coin), word(wanted.interval), word(wanted.user).toLowerCase()];
    const feed = Object.hasOwn(this.feeds, type) ? this.feeds[type] : undefined;
    const isOfUser = OF_USER.has(type);
    const isReadable = isOfUser
      ? /^0x[0-9a-f]{40}$/.test(user) && (!OF_USER_IN_MARKET.has(type) || coin !== '')
      : OF_ALL.has(type) || (coin !== '' && (type !== 'candle' || Object.hasOwn(INTERVALS, interval)));
    // Rounded books are not made here: better none than one that is not rounded.
    if (!feed || !isReadable || (wanted.nSigFigs ?? null) !== null || word(wanted.dex) !== '')
      return say('error', `Invalid subscription ${JSON.stringify(wanted)}`);

    const isInMarket = OF_USER_IN_MARKET.has(type);
    const key = [type, isOfUser ? user : OF_ALL.has(type) ? '' : coin, type === 'candle' ? interval : isInMarket ? coin : '']
      .filter((part) => part !== '')
      .join('|');
    const subscription = { ...FILLED_IN[type], ...wanted };
    if (ask.method === 'unsubscribe') {
      if (!line.subs.delete(key)) return say('error', `Already unsubscribed: ${JSON.stringify(wanted)}`);
      return say('subscriptionResponse', { method: 'unsubscribe', subscription });
    }
    if (line.subs.has(key)) return say('error', `Already subscribed: ${JSON.stringify(wanted)}`);
    if ((!isOfUser || isInMarket) && !OF_ALL.has(type) && !this.hasMarket(coin)) {
      if (this.unknownMarket === 'close') return line.ws.terminate();
      return say('error', `Invalid subscription ${coin}`);
    }
    const users = new Set([...this.lines.values()].flatMap((l) => [...l.subs.values()].map((s) => s.user)).filter((u) => u !== null));
    if (isOfUser && !users.has(user) && users.size >= MOST_USERS) {
      this.turnedAway += 1;
      return say('error', `Cannot track more than ${MOST_USERS} total users.`);
    }
    if (this.isLimited && [...this.lines.values()].reduce((n, l) => n + l.subs.size, 0) >= MOST_SUBSCRIPTIONS) {
      this.turnedAway += 1;
      return say('error', `Cannot have more than ${MOST_SUBSCRIPTIONS} subscriptions.`);
    }
    say('subscriptionResponse', { method: 'subscribe', subscription });
    if (this.losesAfterConfirming > 0) {
      this.losesAfterConfirming -= 1;
      return line.ws.close();
    }

    let isFirst = true;
    const tell = (data: unknown, channel = type): void => {
      const { isLost, isDoubled, lateMs } = isFirst ? {} : this.fate(line.number, channel);
      if (isLost) return;
      for (let n = isDoubled ? 2 : 1; n > 0; n -= 1) this.out(line, JSON.stringify({ channel, data }), lateMs);
    };
    const look = this.quiet.has(type) ? (): void => undefined : feed({ coin, interval, user }, this.viewOf(line.number), tell);
    isFirst = false;
    line.subs.set(key, { user: isOfUser ? user : null, look });
  }

  // ---- what the channels say ----

  protected hasMarket(coin: string): boolean {
    return this.world.market(coin) !== undefined;
  }
  private levels(coin: string, view: View): { px: string; sz: string; n: number }[][] {
    return levelsOf(this.world, view, coin);
  }
  /** The book the compressed channel tells of. */
  protected bookOf(coin: string, view: View): Book {
    const [bids = [], asks = []] = this.levels(coin, view).map((side) => side.map(({ px, sz }) => [px, sz] as const));
    return { time: view.time, bids, asks };
  }
  protected isSameBook(_coin: string, a: Book, b: Book): boolean {
    return JSON.stringify([a.bids, a.asks]) === JSON.stringify([b.bids, b.asks]);
  }
  private rowsOf(user: string, list: 'fills' | 'funding' | 'ledger'): () => readonly Row[] {
    return () => this.world.known(user)?.[list] ?? [];
  }

  /** What one read would answer, now, when the account's own doing changed it, and every so often. */
  private stateOf(
    user: string,
    { type, coin, start }: { type: string; coin?: string; start: View },
    say: (answer: unknown) => void,
  ): (view: View) => void {
    const news = [newRows(this.rowsOf(user, 'fills')), newRows(this.rowsOf(user, 'funding')), newRows(this.rowsOf(user, 'ledger'))];
    const orders = orderNews(this.world, user, start);
    for (const one of news) one(start);
    let toldAt = -Infinity;
    const look = (view: View): void => {
      const moved = [...news.map((one) => one(view)), orders(view)].some((rows) => rows.length > 0);
      if (!moved && view.time - toldAt < STATE_MS) return;
      toldAt = view.time;
      say(info(this.world, view, { type, user, ...(coin === undefined ? {} : { coin }) }));
    };
    look(start);
    return look;
  }

  private readonly feeds: Readonly<Record<string, Feed>> = {
    trades: ({ coin }, start, say) => {
      const news = newRows(() => this.world.trades);
      const mine = (view: View): Row[] => news(view).filter((r) => r.row.coin === coin);
      const past = mine(start).map((r) => r.row);
      say(past.slice(Math.max(0, past.length - this.tradesListed)));
      return (view) => together(mine(view), say);
    },
    l2Book: ({ coin }, start, say) => {
      const tell = every(BOOK_MS, -Infinity, (view) => say({ coin, time: view.time, levels: this.levels(coin, view) }));
      tell(start);
      return tell;
    },
    /** Only when it changes: a new subscription hears nothing until then. */
    bbo: ({ coin }, start, say) => {
      const best = (view: View): unknown[] => this.levels(coin, view).map((side) => side[0] ?? null);
      let last = JSON.stringify(best(start));
      return (view) => {
        const bbo = best(view);
        if (JSON.stringify(bbo) === last) return;
        last = JSON.stringify(bbo);
        say({ coin, time: view.time, bbo });
      };
    },
    l2: ({ coin }, start, say) => {
      let told = this.bookOf(coin, start);
      const full = (side: Side): Dict[] => side.map(([px, sz], i) => ({ px, sz, n: i + 1 }));
      say({ s: { coin, time: told.time, levels: [full(told.bids), full(told.asks)] } });
      const [best] = told.bids;
      if (this.isEchoing && best) say({ u: { c: coin, t: told.time, l: [[{ p: best[0], s: best[1] }], []], r: [[0, 3], [1]] } });
      return (view) => {
        const [before, book] = [told, this.bookOf(coin, view)];
        if (this.isSameBook(coin, before, book)) return;
        told = book;
        const change = {
          c: coin,
          t: book.time,
          l: [added(before.bids, book.bids), added(before.asks, book.asks)],
          r: [gone(before.bids, book.bids), gone(before.asks, book.asks)],
        };
        say(this.l2Form === 'u' ? { u: change } : { c: deflateRawSync(JSON.stringify(change)).toString('base64') });
      };
    },
    /** Only when somebody trades. The last word on a candle comes with the first look after its close. */
    candle: ({ coin, interval }, start, say) => {
      const length = sure(INTERVALS[interval]);
      const newest = (view: View) =>
        candles(this.world, { view, coin, interval, startTime: Math.max(0, view.time - length) }).filter((c) => c.n > 0);
      let told = newest(start);
      return (view) => {
        const now = newest(view);
        for (const c of now) if (!told.some((old) => old.t === c.t && old.n === c.n && old.v === c.v && old.c === c.c)) say(c);
        told = now;
      };
    },
    allMids: (_asked, start, say) => every(MIDS_MS, start.time, (view) => say({ mids: info(this.world, view, { type: 'allMids' }) })),
    activeAssetCtx: ({ coin }, start, say) => {
      const place = this.world.markets.findIndex((m) => m.name === coin);
      const tell = every(CONTEXT_MS, -Infinity, (view) => {
        say({ coin, ctx: assetCtxs(this.world, view)[place] });
      });
      tell(start);
      return tell;
    },
    /** Not in the documentation, seen on the test network: what every market of a list is at, in the order of its listing. */
    assetCtxs: (_asked, start, say) => {
      const tell = every(CONTEXT_MS, -Infinity, (view) => say({ dex: '', ctxs: assetCtxs(this.world, view) }));
      tell(start);
      return tell;
    },
    /** Every market first, then the ones that moved. */
    fastAssetCtxs: (_asked, start, say) => {
      const told = new Map<string, string>();
      const tell = every(CONTEXT_MS, -Infinity, (view) => {
        const moved = this.world.markets.flatMap(({ name }) => {
          const mark = text(this.world.mark(name, view.change));
          if (told.get(name) === mark) return [];
          told.set(name, mark);
          return [[name, { markPx: mark }] as const];
        });
        if (moved.length > 0) say(deflateRawSync(JSON.stringify(Object.fromEntries(moved))).toString('base64'));
      });
      tell(start);
      return tell;
    },

    clearinghouseState: ({ user }, start, say) =>
      this.stateOf(user, { type: 'clearinghouseState', start }, (clearinghouseState) => say({ dex: '', user, clearinghouseState })),
    openOrders: ({ user }, start, say) =>
      this.stateOf(user, { type: 'frontendOpenOrders', start }, (orders) => say({ dex: '', user, orders })),
    spotState: ({ user }, start, say) =>
      this.stateOf(user, { type: 'spotClearinghouseState', start }, (spotState) => say({ user, spotState })),
    activeAssetData: ({ user, coin }, start, say) => this.stateOf(user, { type: 'activeAssetData', coin, start }, (data) => say(data)),
    userFills: ({ user }, start, say) => {
      const news = newRows(this.rowsOf(user, 'fills'));
      const past = news(start).map((r) => r.row);
      say({ isSnapshot: true, user, fills: past.slice(-FILLS_LISTED) });
      return (view) => together(news(view), (fills) => say({ user, fills }));
    },
    /** No first list. */
    orderUpdates: ({ user }, start, say) => {
      const news = orderNews(this.world, user, start);
      return (view) =>
        together(
          news(view).flatMap(({ change, before, now }) => orderRows(before, now).map((row) => ({ change, row }))),
          say,
        );
    },
    /** Speaks on a channel with another name, `user`, and has no first list either. */
    userEvents: ({ user }, start, say) => {
      const [fills, funding, ledger] = [
        newRows(this.rowsOf(user, 'fills')),
        newRows(this.rowsOf(user, 'funding')),
        newRows(this.rowsOf(user, 'ledger')),
      ];
      const orders = orderNews(this.world, user, start);
      for (const news of [fills, funding, ledger]) news(start);
      return (view) => {
        together(fills(view), (rows) => say({ fills: rows }, 'user'));
        for (const { row } of funding(view)) say({ funding: fundingRow(row) }, 'user');
        for (const { change, row } of ledger(view)) {
          const { type, liquidatedNtlPos, accountValue } = dictOf(row.delta);
          if (type !== 'liquidation') continue;
          const what = { lid: change, liquidator: LIQUIDATOR, liquidated_user: user };
          say({ liquidation: { ...what, liquidated_ntl_pos: liquidatedNtlPos, liquidated_account_value: accountValue } }, 'user');
        }
        const cancels = orders(view).filter(({ now }) => now.status.endsWith('Canceled'));
        if (cancels.length > 0) say({ nonUserCancel: cancels.map(({ now }) => ({ coin: now.coin, oid: now.oid })) }, 'user');
      };
    },
    userFundings: ({ user }, start, say) => {
      const news = newRows(this.rowsOf(user, 'funding'));
      const past = news(start).map((r) => fundingRow(r.row));
      say({ isSnapshot: true, user, fundings: past.slice(-FUNDINGS_LISTED) });
      return (view) => together(news(view), (rows) => say({ user, fundings: rows.map(fundingRow) }));
    },
    userNonFundingLedgerUpdates: ({ user }, start, say) => {
      const news = newRows(this.rowsOf(user, 'ledger'));
      say({ isSnapshot: true, user, nonFundingLedgerUpdates: news(start).map((r) => r.row) });
      return (view) => together(news(view), (nonFundingLedgerUpdates) => say({ user, nonFundingLedgerUpdates }));
    },
  };
}

// ---- what is new for one subscription ----

/** The rows of a list that a server has come to see since the last time, each once. */
function newRows(rows: () => readonly Row[]): (view: View) => Row[] {
  let first = 0;
  const told = new Set<Row>();
  return (view) => {
    const all = rows();
    const fresh: Row[] = [];
    for (let i = first; i < all.length; i += 1) {
      const row = sure(all[i]);
      if (row.change > view.change) break;
      if (told.has(row) || row.shownAt > view.time) continue;
      told.add(row);
      fresh.push(row);
    }
    for (let row = all[first]; row !== undefined && told.delete(row); row = all[first]) first += 1;
    return fresh;
  };
}
/** Rows of one change come in one message. */
function together(rows: readonly Pick<Row, 'change' | 'row'>[], say: (rows: Dict[]) => void): void {
  const groups = new Map<number, Dict[]>();
  for (const { change, row } of rows) groups.set(change, [...(groups.get(change) ?? []), row]);
  for (const group of groups.values()) say(group);
}
function every(ms: number, from: number, tell: (view: View) => void): (view: View) => void {
  let last = from;
  return (view) => {
    if (view.time - last < ms) return;
    last = view.time;
    tell(view);
  };
}

interface OrderNews {
  readonly change: number;
  readonly before: Order | null;
  readonly now: Order;
}
/** What became of an account's orders, change by change, not only how they are in the end. */
function orderNews(world: World, user: string, start: View): (view: View) => OrderNews[] {
  let told = start.change;
  return (view) => {
    const found: OrderNews[] = [];
    for (const { since, kept } of world.known(user, view.change)?.orders.values() ?? []) {
      if (since > view.change) break;
      let before = since > told ? null : kept.at(told);
      if (before === kept.at(view.change)) continue;
      for (let change = Math.max(since, told + 1); change <= view.change; change += 1) {
        const now = kept.at(change);
        if (now !== before) found.push({ change, before, now });
        before = now;
      }
    }
    told = Math.max(told, view.change);
    return found.sort((a, b) => a.change - b.change);
  };
}
/** Seen: an order that fills at once is told as open with its whole size first, then with what is left. */
function orderRows(before: Order | null, now: Order): Dict[] {
  const row = (size: bigint, status: string, statusTimestamp: number): Dict => ({
    order: {
      coin: now.coin,
      side: now.buy ? 'B' : 'A',
      limitPx: text(now.price),
      sz: text(size),
      oid: now.oid,
      timestamp: now.at,
      origSz: text(now.original),
      ...(now.reduceOnly ? { reduceOnly: true } : {}),
      ...(now.cloid === null ? {} : { cloid: now.cloid }),
    },
    status,
    statusTimestamp,
  });
  const isPlain = now.status === 'open' && now.size === now.original;
  // Seen: an immediate order the book could not fill whole ends as "filled".
  const status = now.status === 'canceled' && now.tif === 'Ioc' && now.size < now.original ? 'filled' : now.status;
  return [
    ...(before === null && !/rejected$/i.test(now.status) ? [row(now.original, 'open', now.at)] : []),
    ...(before === null && isPlain ? [] : [row(now.size, status, now.statusAt)]),
  ];
}

/** Levels that are new or have another size, and the places of those that went, counted in the book before. */
const added = (was: Side, is: Side): Dict[] => is.filter(([p, s]) => !was.some(([q, z]) => q === p && z === s)).map(([p, s]) => ({ p, s }));
const gone = (was: Side, is: Side): number[] => was.flatMap(([p], at) => (is.some(([q]) => q === p) ? [] : [at]));

function fundingRow(row: Dict): Dict {
  const { coin, usdc, szi, fundingRate, nSamples } = dictOf(row.delta);
  return { time: row.time, coin, usdc, szi, fundingRate, nSamples };
}
