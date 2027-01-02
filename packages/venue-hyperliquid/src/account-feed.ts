import type { Json } from './core.js';
import { ordersMayLack } from './wire-json.js';

export type Fields = { readonly [key: string]: Json };
export const isObj = (v: unknown): v is { [key: string]: Json } => v !== null && typeof v === 'object' && !Array.isArray(v);

export interface AccountSubscription {
  readonly type: 'clearinghouseState' | 'openOrders' | 'spotState' | 'userFills' | 'orderUpdates' | 'activeAssetData' | 'twapStates';
  readonly user: string;
  readonly dex?: string;
  readonly coin?: string;
}

export interface AccountMove {
  readonly user: string;
  readonly what: 'state' | 'orders' | 'fills';
  readonly outdated: readonly string[];
}

export interface AskedAccount {
  readonly own: AccountSubscription;
  readonly needs: readonly AccountSubscription[];
  readonly startTime: number | null;
}

interface Held {
  readonly text: string;
  readonly figures: string;
  readonly fields: readonly string[];
  readonly atMs: number;
  readonly timeMs: number;
  readonly orders: readonly Fields[];
  /** The push may lack some: it says that something moved, and a read answers. */
  readonly mayLack?: boolean;
}

interface HeldFills {
  readonly rows: Map<string, Fields>;
  readonly texts: Map<number, string>;
  coveredFromMs: number | null;
}

/** What was pushed longer ago than this says nothing about now by itself. */
export const PUSH_FRESH_MS = 10_000;
const STATE_READ_GAP_MS = 1_000;
const LIST_READ_GAP_MS = 10_000;
const HISTORY_READ_GAP_MS = 45_000;
const ENDED_KEPT_MS = 10_000;
/** External: the most fills Hyperliquid answers to one userFillsByTime; a full page may leave newer ones out. */
const FILLS_PAGE = 2_000;
const CHANNEL_OF: Readonly<Record<string, AccountSubscription['type']>> = {
  clearinghouseState: 'clearinghouseState',
  frontendOpenOrders: 'openOrders',
  spotClearinghouseState: 'spotState',
  userFillsByTime: 'userFills',
  activeAssetData: 'activeAssetData',
  twapStates: 'twapStates',
};
/** External: names the orders over time of every list of markets and of coins in one push. Without it only the main list comes. */
const ALL_DEXS = 'ALL_DEXS';
/** External: how the last status of an order ends in Hyperliquid's list, as filled, reduceOnlyCanceled, scheduledCancel and tickRejected. */
const ENDED = /(filled|canceled|scheduledCancel|rejected)$/i;

export const accountKey = ({ type, user, dex, coin }: AccountSubscription): string => `${type}:${user}:${coin ?? dex ?? ''}`;

export function accountSubscriptionKey(s: unknown): string | null {
  if (!isObj(s) || typeof s.type !== 'string' || typeof s.user !== 'string') return null;
  return `${s.type}:${s.user.toLowerCase()}:${typeof s.coin === 'string' ? s.coin : typeof s.dex === 'string' ? s.dex : ''}`;
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const dexOf = (coin: Json | undefined): string => (typeof coin === 'string' && coin.includes(':') ? coin.slice(0, coin.indexOf(':')) : '');
const fillKey = (f: Fields): string => [f.time, f.coin, f.tid, f.oid, f.side].join(':');
const withoutTime = ({ time: _time, ...figures }: Fields): string => JSON.stringify(figures);

export class AccountFeed {
  private readonly held = new Map<string, Held>();
  private readonly fills = new Map<string, HeldFills>();
  private readonly shownMs = new Map<string, number>();
  private readonly readMs = new Map<string, number>();
  private readonly ended = new Map<string, number>();
  private readonly spotFields = new Map<string, readonly string[]>();

  /**
   * `isShared`: several people are told of over one connection. External: an order update names its order and not whose it is, so there a new order
   * says nothing about the lists of the others. Their own next list does, which comes with every change.
   */
  constructor(
    private readonly moved: (move: AccountMove) => void,
    private readonly isShared = false,
  ) {}

  asked(body: Fields): AskedAccount | null {
    const type = typeof body.type === 'string' ? CHANNEL_OF[body.type] : undefined;
    if (type === undefined || typeof body.user !== 'string') return null;
    const user = body.user.toLowerCase();
    if (type === 'activeAssetData') {
      if (typeof body.coin !== 'string') return null;
      const own: AccountSubscription = { type, user, coin: body.coin };
      return { own, needs: [own], startTime: null };
    }
    if (type === 'twapStates') {
      const own: AccountSubscription = { type, user, dex: ALL_DEXS };
      return { own, needs: [own], startTime: null };
    }
    const perDex = type === 'clearinghouseState' || type === 'openOrders';
    if (body.dex !== undefined && (!perDex || typeof body.dex !== 'string')) return null;
    if (type === 'userFills' && (typeof body.startTime !== 'number' || body.endTime !== undefined || body.aggregateByTime === true))
      return null;
    const own: AccountSubscription = perDex ? { type, user, dex: typeof body.dex === 'string' ? body.dex : '' } : { type, user };
    const events: AccountSubscription[] = [
      { type: 'userFills', user },
      { type: 'orderUpdates', user },
    ];
    return {
      own,
      needs: [own, ...events.filter((e) => e.type !== type)],
      startTime: typeof body.startTime === 'number' ? body.startTime : null,
    };
  }

  answer(asked: AskedAccount, now: number): string | undefined {
    const last = this.latest(asked, now);
    return last === undefined || now - last.atMs >= PUSH_FRESH_MS ? undefined : last.text;
  }

  /** The last thing that was pushed, however long ago. `heardMs`: fills are whole up to what the connection said last. */
  latest({ own, startTime }: AskedAccount, heardMs: number): { readonly text: string; readonly atMs: number } | undefined {
    if (own.type === 'userFills') {
      const text = startTime === null ? undefined : this.fillsSince(own.user, startTime);
      return text === undefined ? undefined : { text, atMs: heardMs };
    }
    const key = accountKey(own);
    const held = this.held.get(key);
    if (held === undefined || held.mayLack === true || held.timeMs < (this.shownMs.get(key) ?? 0)) return undefined;
    if (own.type === 'spotState' && this.spotFields.get(own.user)?.every((field) => held.fields.includes(field)) !== true) return undefined;
    return { text: held.text, atMs: held.atMs };
  }

  seed({ own, startTime }: AskedAccount, text: string, readSinceLive: boolean): void {
    const answer = parsed(text);
    if (own.type === 'spotState' && isObj(answer)) this.spotFields.set(own.user, Object.keys(answer));
    if (own.type === 'clearinghouseState' && isObj(answer) && typeof answer.time === 'number') this.showsFrom(accountKey(own), answer.time);
    if (own.type !== 'userFills' || startTime === null || !readSinceLive || !Array.isArray(answer) || answer.length >= FILLS_PAGE) return;
    const fills = this.fillsOf(own.user);
    this.addFills(fills, answer.filter(isObj));
    fills.coveredFromMs = Math.min(fills.coveredFromMs ?? startTime, startTime);
  }

  hear(channel: string, payload: Json | undefined, now: number): void {
    if (channel === 'orderUpdates') return this.hearOrders(Array.isArray(payload) ? payload.filter(isObj) : [], now);
    if (!isObj(payload) || typeof payload.user !== 'string') return;
    const user = payload.user.toLowerCase();
    const dex = typeof payload.dex === 'string' ? payload.dex : '';
    if (channel === 'userFills' && payload.isSnapshot !== true && Array.isArray(payload.fills)) {
      this.hearFills(user, payload.fills.filter(isObj), now);
    } else if (channel === 'clearinghouseState' && isObj(payload.clearinghouseState)) {
      if (typeof payload.clearinghouseState.time !== 'number') return;
      this.keepState({ type: channel, user, dex }, payload.clearinghouseState, now);
    } else if (channel === 'spotState' && isObj(payload.spotState)) {
      this.keepState({ type: channel, user }, payload.spotState, now);
    } else if (channel === 'openOrders' && Array.isArray(payload.orders)) {
      for (const [oid, endedMs] of this.ended) if (now - endedMs >= ENDED_KEPT_MS) this.ended.delete(oid);
      const orders = payload.orders.filter(isObj).filter((o) => !this.ended.has(String(o.oid)));
      this.keepOrders({ type: channel, user, dex }, orders, { now, mayLack: ordersMayLack(payload.orders.length) });
    } else if (channel === 'activeAssetData' && typeof payload.coin === 'string') {
      const key = accountKey({ type: channel, user, coin: payload.coin });
      this.held.set(key, { text: JSON.stringify(payload), figures: '', fields: [], atMs: now, timeMs: 0, orders: [] });
    } else if (channel === 'twapStates' && dex === ALL_DEXS && Array.isArray(payload.states)) {
      const key = accountKey({ type: channel, user, dex });
      this.held.set(key, { text: JSON.stringify(payload.states), figures: '', fields: [], atMs: now, timeMs: 0, orders: [] });
    }
  }

  /** `isSameKind`: only an order goes out, which changes what is in an answer and not what it is made of. */
  forget(user: string, { isSameKind = false }: { readonly isSameKind?: boolean } = {}): void {
    for (const key of this.held.keys()) if (key.split(':')[1] === user) this.held.delete(key);
    if (!isSameKind) this.spotFields.delete(user);
  }

  release(key: string): void {
    this.held.delete(key);
    const [type, user = ''] = key.split(':');
    if (type === 'userFills') this.fills.delete(user);
  }

  drop(): void {
    this.held.clear();
    this.fills.clear();
  }

  private showsFrom(key: string, venueMs: number): void {
    this.shownMs.set(key, Math.max(this.shownMs.get(key) ?? 0, venueMs));
  }

  private due(what: string, now: number, gapMs: number): boolean {
    if (now - (this.readMs.get(what) ?? Number.NEGATIVE_INFINITY) < gapMs) return false;
    this.readMs.set(what, now);
    return true;
  }

  private keepState(subscription: AccountSubscription, state: Fields, now: number): void {
    const key = accountKey(subscription);
    const before = this.held.get(key)?.figures;
    const figures = withoutTime(state);
    const timeMs = typeof state.time === 'number' ? state.time : 0;
    this.held.set(key, { text: JSON.stringify(state), figures, fields: Object.keys(state), atMs: now, timeMs, orders: [] });
    if (before !== figures && timeMs >= (this.shownMs.get(key) ?? 0)) this.moved({ user: subscription.user, what: 'state', outdated: [] });
  }

  private keepOrders(
    subscription: AccountSubscription,
    orders: readonly Fields[],
    { now, mayLack }: { now: number; mayLack: boolean },
  ): void {
    const key = accountKey(subscription);
    const text = JSON.stringify(orders);
    const before = this.held.get(key)?.text;
    this.held.set(key, { text, figures: text, fields: [], atMs: now, timeMs: 0, orders, mayLack });
    if (before === text) return;
    const readsList = mayLack && this.due(`orders:${key}`, now, LIST_READ_GAP_MS);
    this.moved({ user: subscription.user, what: 'orders', outdated: readsList ? ['frontendOpenOrders'] : [] });
  }

  private hearFills(user: string, rows: readonly Fields[], now: number): void {
    if (rows.length === 0) return;
    const fills = this.fillsOf(user);
    this.addFills(fills, rows);
    for (const row of rows) {
      if (typeof row.time === 'number') this.showsFrom(accountKey({ type: 'clearinghouseState', user, dex: dexOf(row.coin) }), row.time);
    }
    this.held.delete(accountKey({ type: 'spotState', user }));
    const uncovered = fills.coveredFromMs === null && this.due(`fills:${user}`, now, LIST_READ_GAP_MS);
    this.moved({ user, what: 'fills', outdated: uncovered ? ['userFillsByTime'] : [] });
    if (this.due(`state:${user}`, now, STATE_READ_GAP_MS))
      this.moved({ user, what: 'state', outdated: ['clearinghouseState', 'spotClearinghouseState'] });
  }

  private hearOrders(updates: readonly Fields[], now: number): void {
    const remaining = new Map<string, Json>();
    const placed = new Map<string, string>();
    const filled = new Set<string>();
    for (const { order, status } of updates) {
      if (!isObj(order) || typeof status !== 'string') continue;
      const oid = String(order.oid);
      if (status === 'filled') filled.add(oid);
      if (ENDED.test(status)) this.ended.set(oid, now);
      else {
        placed.set(oid, dexOf(order.coin));
        if (order.sz !== undefined) remaining.set(oid, order.sz);
      }
    }
    const moves: AccountMove[] = [];
    for (const [key, held] of this.held) {
      const [type, user = '', dex = ''] = key.split(':');
      if (type !== 'openOrders') continue;
      const known = new Set(held.orders.map((o) => String(o.oid)));
      const unknown = !this.isShared && [...placed].some(([oid, on]) => on === dex && !known.has(oid) && !this.ended.has(oid));
      const orders = held.orders
        .filter((o) => !this.ended.has(String(o.oid)))
        .map((o) => ({ ...o, sz: remaining.get(String(o.oid)) ?? o.sz ?? null }));
      const text = JSON.stringify(orders);
      if (text === held.text && !unknown) continue;
      const readsList = (unknown || held.mayLack === true) && this.due(`orders:${key}`, now, LIST_READ_GAP_MS);
      if (readsList) this.held.delete(key);
      else this.held.set(key, { ...held, text, figures: text, orders });
      const fired = held.orders.some((o) => o.isTrigger === true && filled.has(String(o.oid)));
      const history = this.due(`history:${user}`, now, HISTORY_READ_GAP_MS) || fired;
      moves.push({
        user,
        what: 'orders',
        outdated: [...(readsList ? ['frontendOpenOrders'] : []), ...(history ? ['historicalOrders'] : [])],
      });
    }
    for (const move of moves) this.moved(move);
  }

  private fillsOf(user: string): HeldFills {
    const kept = this.fills.get(user) ?? { rows: new Map<string, Fields>(), texts: new Map<number, string>(), coveredFromMs: null };
    this.fills.set(user, kept);
    return kept;
  }

  private addFills(fills: HeldFills, rows: readonly Fields[]): void {
    for (const row of rows) fills.rows.set(fillKey(row), row);
    fills.texts.clear();
  }

  private fillsSince(user: string, startTime: number): string | undefined {
    const fills = this.fills.get(user);
    if (fills === undefined || fills.coveredFromMs === null || startTime < fills.coveredFromMs) return undefined;
    const known = fills.texts.get(startTime);
    if (known !== undefined) return known;
    const rows = [...fills.rows.values()].filter((f) => Number(f.time) >= startTime).sort((a, b) => Number(a.time) - Number(b.time));
    const text = JSON.stringify(rows);
    fills.texts.set(startTime, text);
    return text;
  }
}
