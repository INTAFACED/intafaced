/** "What can hurt me?" and what stays when the last page closes, for the person's own account. Nothing here sends anything. */
import { dec, type Scaled } from '../../../data/decimal';
import { share } from '../../../shared/same-answer';
import type { Danger, Draft, Known, Live, MarketId, Preview } from '../../plug';
import type { Leaving } from '../../plug/waits';
import { account, balances, heldPositions, leaveBps, positions, readFills, risked, summary, whose } from '../account';
import type { After } from '../act';
import { markets, quote } from '../market';
import { has, lingering, map, type Answer, type Get, type Store } from '../store';
import { dangersAfter, dangersOf, leavingOf, type Around } from './dangers';
import { supposed } from './suppose';
import { reading as readingOf } from './own';
import { walkOf } from './walk';

/** Longer than the way from one room to the next takes, also on a slow machine. */
const ON_THE_WAY_MS = 20_000;
/** Quote/mark-only risk recalculations are paced while structural changes (positions/orders/guards/rules) stay immediate. */
const RISK_PACE_MS = 1_800;
const valueOf = <T>(one: Known<T>): T | null => (one.is === 'known' || one.is === 'old' ? one.value : null);

/**
 * Like `live()`, and paces recomputation on high-frequency quote/mark ticks to `everyMs` while running immediately whenever
 * `whoseOf`, `structuralOf`, or any non-fast dependency (books, orders, rules, holds, fills, programs) changes.
 */
function paced<T>(
  whoseOf: (get: Get) => string,
  structuralOf: (get: Get) => string,
  fastOf: (get: Get) => ReadonlySet<Store<unknown>>,
  work: (get: Get) => Answer<T>,
  everyMs: number,
): Live<T> {
  let made: {
    whose: string;
    key: string;
    value: Known<T>;
    last: { whose: string; value: T; at: number } | null;
    at: number;
    from: Map<Store<unknown>, unknown>;
    fast: ReadonlySet<Store<unknown>>;
  } | null = null;
  let owed = false;
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watchers = new Set<() => void>();
  const links = new Map<Store<unknown>, () => void>();
  const peek: Get = (one) => one.read();

  const clearTimer = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const link = (from: ReadonlyMap<Store<unknown>, unknown>) => {
    for (const one of from.keys()) if (!links.has(one)) links.set(one, one.watch(changed));
    for (const [one, unlink] of links)
      if (!from.has(one)) {
        links.delete(one);
        unlink();
      }
  };
  const compute = (): Known<T> => {
    const from = new Map<Store<unknown>, unknown>();
    const get: Get = (one) => {
      if (!from.has(one)) from.set(one, one.read());
      return from.get(one) as ReturnType<typeof one.read>;
    };
    const about = whoseOf(get);
    const key = structuralOf(get);
    const now = work(get);
    const fast = fastOf(peek);
    let last = made?.last ?? null;
    if (last?.whose !== about) last = null;
    let raw: Known<T>;
    if (has(now)) {
      last = { whose: about, value: now.value, at: now.at };
      raw = { is: now.late ? 'old' : 'known', value: now.value, at: now.at };
    } else if (last) {
      raw = { is: 'old', value: last.value, at: last.at };
    } else {
      raw = now.missing === 'loading' ? { is: 'loading' } : { is: 'unknown', why: now.why };
    }
    const next = made ? (share(made.value, raw) as Known<T>) : raw;
    owed ||= made !== null && next !== made.value;
    made = { whose: about, key, value: next, last, at: Date.now(), from, fast };
    dirty = false;
    if (watchers.size > 0) link(from);
    return made.value;
  };
  const urgent = (): boolean => {
    if (!made) return true;
    if (Date.now() - made.at >= everyMs) return true;
    if (whoseOf(peek) !== made.whose) return true;
    if (structuralOf(peek) !== made.key) return true;
    for (const [one, seen] of made.from) if (!made.fast.has(one) && one.read() !== seen) return true;
    return false;
  };
  const notify = () => {
    if (!owed) return;
    owed = false;
    for (const watcher of watchers) watcher();
  };
  const schedule = () => {
    if (timer !== undefined || !made || watchers.size === 0) return;
    const wait = Math.max(0, everyMs - (Date.now() - made.at));
    timer = setTimeout(() => {
      timer = undefined;
      if (watchers.size === 0) return;
      compute();
      notify();
    }, wait);
  };
  const read = (): Known<T> => {
    if (!made) return compute();
    if (watchers.size > 0 && !dirty) return made.value;
    if ([...made.from].every(([one, seen]) => one.read() === seen)) {
      dirty = false;
      return made.value;
    }
    if (!urgent()) return made.value;
    clearTimer();
    const next = compute();
    if (owed && watchers.size > 0) queueMicrotask(notify);
    return next;
  };
  const changed = () => {
    if (watchers.size === 0) return;
    dirty = true;
    if (urgent()) {
      clearTimer();
      compute();
      notify();
      return;
    }
    schedule();
  };

  return {
    read,
    watch(onChange) {
      const own = () => onChange();
      watchers.add(own);
      if (watchers.size === 1) {
        dirty = true;
        read();
        owed = false;
        if (made) link(made.from);
        if (dirty) schedule();
      }
      return () => {
        watchers.delete(own);
        if (watchers.size > 0) return;
        clearTimer();
        dirty = true;
        for (const unlink of links.values()) unlink();
        links.clear();
      };
    },
  };
}

export interface RiskDeps {
  /** Orders that have no answer yet. While nobody can read them, nothing new is proposed. */
  readonly holds: Live<readonly { readonly market: MarketId }[]>;
  readonly preview: (draft: Draft) => Preview;
  /** The leverage and margin a new trade there would use. Null: not read yet. */
  readonly setting: (market: MarketId) => { readonly leverageBps: number; readonly marginMode: 'cross' | 'isolated' } | null;
}

export function createRisk({ holds, preview, setting }: RiskDeps) {
  const around = (get: Get, own: Around['account']): Around => {
    const waiting = valueOf(get(holds));
    const all = valueOf(get(markets));
    const rows = valueOf(get(positions)) ?? [];
    const fundingByMarket = new Map(rows.map((row) => [row.market, valueOf(get(quote(row.market)))?.funding ?? null]));
    const made = readFills(get);
    return {
      account: own,
      fills: has(made) ? made.value : null,
      equity: dec(valueOf(get(account))?.equity ?? null),
      atStop: (market): Scaled | null => {
        const row = rows.find((one) => one.market === market);
        const several = (row?.guards ?? []).filter((one) => one.kind === 'stop').length > 1;
        return several ? null : dec(row?.stop?.rest ?? row?.stop?.result ?? null);
      },
      leaveBps: (market) => leaveBps(get, market),
      closed: (market) => {
        const one = all?.find((x) => x.id === market);
        return one ? one.closed : 'We do not know whether this market is open.';
      },
      silent: (market) => waiting === null || waiting.some((one) => one.market === market),
      funding: (market) => fundingByMarket.get(market) ?? valueOf(quote(market).read())?.funding ?? null,
      now: Date.now(),
    };
  };
  const structural = (get: Get): string => {
    const r = get(risked);
    const waiting = valueOf(get(holds));
    const rows = valueOf(get(positions)) ?? [];
    const all = valueOf(get(markets));
    const heldClosed = all ? rows.map((row) => all.find((x) => x.id === row.market)?.closed ?? '').join(',') : 'none';
    const rKey = has(r)
      ? [
          r.late ? '1' : '0',
          r.value.mode ?? '',
          r.value.positions.map((p) => `${p.symbol}:${p.side}:${p.size}:${p.entryPrice}:${p.marginMode}:${p.leverageBps}`).join(','),
          r.value.orders
            ? r.value.orders
                .map(
                  (o) =>
                    `${o.venueClientOrderId ?? o.venueOrderId ?? ''}:${o.symbol}:${o.side}:${o.type}:${o.status}:${o.amount}:${o.filled}:${o.remaining}:${o.price}:${o.trigger?.price ?? ''}:${o.trigger?.role ?? ''}:${o.trigger?.state ?? ''}:${o.reduceOnly ? 1 : 0}:${o.waitsForEntry ? 1 : 0}`,
                )
                .join(',')
            : 'none',
          r.value.protections ? r.value.protections.map((p) => `${p.id}:${p.status}:${p.triggerPrice}:${p.quantity}`).join(',') : 'none',
          r.value.markets ? String(r.value.markets.length) : 'none',
        ].join('|')
      : r.missing === 'loading'
        ? 'loading'
        : `unread:${r.why}`;
    const pKey = rows
      .map(
        (p) =>
          `${p.market}:${p.side}:${p.size}:${p.guardsRead ?? ''}:${p.fired ? 1 : 0}:${p.stop?.trigger ?? ''}:${p.stop?.covers ?? ''}:${p.target?.trigger ?? ''}:${p.target?.covers ?? ''}`,
      )
      .join(',');
    const hKey = waiting === null ? 'none' : waiting.map((w) => w.market).join(',');
    return `${rKey}#${pKey}#${hKey}#${heldClosed}`;
  };
  const fastStores = (get: Get): ReadonlySet<Store<unknown>> => {
    const fast = new Set<Store<unknown>>([account, positions, risked]);
    const capture: Get = (one) => {
      fast.add(one);
      return get(one);
    };
    heldPositions(capture);
    summary(capture);
    balances(capture);
    const rows = valueOf(get(positions)) ?? [];
    for (const row of rows) fast.add(quote(row.market));
    const own = get(risked);
    if (has(own)) for (const one of own.value.positions) fast.add(quote(one.symbol));
    return fast;
  };
  const reading: Get = (one) => one.read();
  const dangers: Live<readonly Danger[]> = paced(
    whose,
    structural,
    fastStores,
    (get) => map(get(risked), (own) => dangersOf(around(get, own))),
    RISK_PACE_MS,
  );
  const leaving: Live<Leaving> = lingering(
    paced(
      whose,
      structural,
      fastStores,
      (get) =>
        map(get(risked), (ownAccount) => {
          const about = around(get, ownAccount);
          const own = readingOf(get, about);
          return { ...leavingOf(about), ...(own ? { walk: walkOf(own) } : {}) };
        }),
      RISK_PACE_MS,
    ),
    ON_THE_WAY_MS,
  );
  /** The account once this trade is through. Null: it isn't one, or what it does isn't all known. */
  const after = (draft: Draft | null | undefined): After | null => {
    const own = risked.read();
    if (!has(own) || draft?.do !== 'open') return null;
    const then = preview(draft);
    const made = supposed(own.value, draft, then, setting(draft.market));
    return made && { account: made, sums: then.after };
  };
  return {
    dangers,
    leaving,
    after,
    dangersWith(draft: Draft): readonly Danger[] {
      const own = risked.read();
      if (!has(own)) return [];
      const base = around(reading, own.value);
      const then = after(draft);
      return then && draft.do === 'open' ? dangersAfter(base, then.account, draft.market) : dangersOf(base);
    },
  };
}
