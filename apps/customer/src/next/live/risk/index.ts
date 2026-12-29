/** "What can hurt me?" and what stays when the last page closes, for the person's own account. Nothing here sends anything. */
import { add, dec, str, sub, type Scaled } from '../../../data/decimal';
import type { Bill, Danger, Dec, Draft, DraftImpact, Known, Live, MarketId, Preview } from '../../plug';
import type { WorstDayMove } from '../../plug/lines';
import type { Gap, Place } from '../../plug/money';
import type { Leaving } from '../../plug/waits';
import { account, leaveBps, orNull, ownListing, positions, readFills, risked, summary, whose, withdrawable } from '../account';
import type { HurtAccount } from '../../../features/trade/risk/hurt';
import type { After } from '../act';
import type { Have } from '../money/have';
import { depth, markets, quote } from '../market';
import { cell } from '../cell';
import { derive, has, live, map, type Get, type Pace } from '../store';
import { billDangersOf, dangersAfter, dangersOf, leavingOf, type Around } from './dangers';
import { mostOf } from './most';

type ImpactBundle = {
  readonly adapter: typeof import('./impact-adapter');
  readonly suppose: typeof import('./suppose');
};
let impactBundle: ImpactBundle | null = null;
let impactPromise: Promise<ImpactBundle> | null = null;
const impactReady = cell<number>({ is: 'known', value: 0, at: 0 });
function ensureImpact(): ImpactBundle | null {
  if (impactBundle) return impactBundle;
  impactPromise ??= Promise.all([import('./impact-adapter'), import('./suppose')]).then(
    ([adapter, suppose]) => {
      impactBundle = { adapter, suppose };
      impactReady.set({ is: 'known', value: Date.now(), at: Date.now() });
      return impactBundle;
    },
    (e: unknown) => {
      impactPromise = null;
      throw e;
    },
  );
  void impactPromise.catch(() => undefined);
  return null;
}

type WalkAwayModule = typeof import('./walk-away');

/** Shared lazy loader for `./walk-away` so `walkAway` and `sharedStops` load the module at most once. */
function createWalkLoader() {
  const loaded = cell<WalkAwayModule>();
  let started = false;
  let failed = false;
  const start = (retry: boolean) => {
    if (started || (failed && !retry)) return;
    started = true;
    failed = false;
    if (retry) loaded.set({ is: 'loading' });
    void import('./walk-away').then(
      (mod) => loaded.set({ is: 'known', value: mod, at: Date.now() }),
      () => {
        started = false;
        failed = true;
        loaded.set({ is: 'unknown', why: 'The walk-away check could not load. Try again.' });
      },
    );
  };
  return {
    loaded,
    /** Explicit watch-time load (retries after a prior failure). */
    load: () => start(true),
    /** Safe kick-off from inside a derive without synchronous `.set()` re-entrancy. */
    ensureLoaded: () => start(false),
  };
}

// Cache the check itself even if the question closes while it downloads. Only an open question reads the full account.
function walkCheck(
  leaving: Live<Leaving>,
  around: (get: Get, own: Around['account']) => Around,
  loader: ReturnType<typeof createWalkLoader>,
  worstDay?: Live<Readonly<Record<MarketId, WorstDayMove>>>,
): Live<Leaving> {
  const listeners = new Set<() => void>();
  /** What was offered last, and to whom. It stays the offer while it does what it was for. */
  let offered: { readonly to: string; readonly fix: Draft | null } | null = null;
  const checked = derive<Known<Leaving>>((get) => {
    const mod = get(loader.loaded);
    if (mod.is === 'unknown') return mod;
    const summary = get(leaving);
    if (mod.is !== 'known' || !('value' in summary)) return summary;
    const own = get(risked);
    if (!has(own)) return summary;
    const wd = worstDay ? valueOf(get(worstDay)) : null;
    const to = whose(get);
    const walk = mod.value.check(get, around(get, own.value), wd, offered?.to === to ? offered.fix : null);
    if (walk) offered = { to, fix: walk.fix };
    return walk ? { ...summary, value: { ...summary.value, walk } } : summary;
  });
  return {
    read: () => (listeners.size ? checked.read() : leaving.read()),
    watch(tell) {
      loader.load();
      const off = checked.watch(tell);
      listeners.add(off);
      return () => {
        listeners.delete(off);
        off();
      };
    },
  };
}

/** Who it is, what they have without what a price moves (their trades, stops and orders), and whether that is of now. */
const heldNow = derive((get): readonly unknown[] => {
  const own = get(risked);
  if (!has(own)) return [whose(get), own.missing];
  const { mode, positions: trades, orders, protections } = own.value;
  return [
    whose(get),
    own.late,
    mode,
    orders,
    protections,
    trades.map((one) => [one.symbol, one.side, one.size, one.marginMode, one.leverageBps].join(' ')).join(),
  ];
});

const sameRecord = (a: Readonly<Record<MarketId, Dec>>, b: Readonly<Record<MarketId, Dec>>): boolean => {
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  return keysA.every((k) => a[k] === b[k]);
};

/** A price moves a stop that holds on the worst day by little, and to judge it takes longer than to count the whole account. */
const STOPS_EVERY_MS = 3_000;
/** At the next price both nearly always say the same. */
const DANGERS_EVERY_MS = 2_000;
/**
 * Judge-verified wide stop prices for Home, desk, and phone using only light already-subscribed feeds.
 * Lazy-loads `./walk-away` only when at least one bare position and readable worst-day history exist.
 */
function stopsCheck(
  leaving: Live<Leaving>,
  around: (get: Get, own: Around['account']) => Around,
  loader: ReturnType<typeof createWalkLoader>,
  holds: RiskDeps['holds'],
  worstDay?: Live<Readonly<Record<MarketId, WorstDayMove>>>,
): Live<Readonly<Record<MarketId, Dec>>> {
  let last: Known<Readonly<Record<MarketId, Dec>>> = { is: 'known', value: {}, at: 0 };
  const empty = (): Known<Readonly<Record<MarketId, Dec>>> => {
    if ('value' in last && Object.keys(last.value).length === 0) return last;
    last = { is: 'known', value: {}, at: 0 };
    return last;
  };
  // a trade, a stop or an order counts at once, and so does what this waits for
  const but = derive((get): readonly unknown[] => [get(loader.loaded), worstDay && get(worstDay), get(holds), get(heldNow)]);
  const check = (get: Get): Known<Readonly<Record<MarketId, Dec>>> => {
    if (!worstDay) return empty();
    const summary = get(leaving);
    if (!('value' in summary) || summary.value.bare.length === 0) return empty();
    const wd = valueOf(get(worstDay));
    if (!wd || Object.keys(wd).length === 0) return empty();
    const mod = get(loader.loaded);
    if (mod.is !== 'known') {
      loader.ensureLoaded();
      return empty();
    }
    const own = get(risked);
    if (!has(own)) return empty();
    const next = mod.value.checkStops(get, around(get, own.value), wd);
    if ('value' in last && sameRecord(last.value, next)) return last;
    last = { is: 'known', value: next, at: Date.now() };
    return last;
  };
  return derive(check, { everyMs: STOPS_EVERY_MS, but });
}
const valueOf = <T>(one: Known<T>): T | null => (one.is === 'known' || one.is === 'old' ? one.value : null);

export interface RiskDeps {
  /** Orders that have no answer yet. While nobody can read them, nothing new is proposed. */
  readonly holds: Live<readonly { readonly market: MarketId }[]>;
  readonly preview: (draft: Draft) => Preview;
  /** The leverage and margin a new trade there would use. Null: not read yet. */
  readonly setting: (market: MarketId, draft: Draft) => { readonly leverageBps: number; readonly marginMode: 'cross' | 'isolated' } | null;
  /** Upcoming bills over the next 45 days for this account. */
  readonly bills?: Live<readonly Bill[]>;
  /** Unified safe-money target when the `one-line` switch is on. */
  readonly safeMoneyTarget?: () => string | null;
  /** True when safe money or upcoming bills could not be read (offline/failed). */
  readonly safeMoneyUnread?: () => boolean;
  /** Full unrounded money snapshot, used to count fresh exact cash-only outside balances without rounding or volatile coins. */
  readonly have?: Live<Have>;
  /** Places where money lies (fallback when `have` is omitted in tests). */
  readonly places?: Live<readonly Place[]>;
  readonly gaps?: Live<readonly Gap[]>;
  /** Platform (builder) fee in bps when known from venue status. */
  readonly platformFeeBps?: () => string | null;
  /** Each open market's worst adverse 24-hour move over the past year, used for joint stop sizing. */
  readonly worstDay?: Live<Readonly<Record<MarketId, WorstDayMove>>>;
}

export function createRisk({
  holds,
  preview,
  setting,
  bills,
  safeMoneyTarget,
  safeMoneyUnread,
  have,
  places,
  gaps,
  platformFeeBps,
  worstDay,
}: RiskDeps) {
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
  const reading: Get = (one) => one.read();
  const pace: Pace = { everyMs: DANGERS_EVERY_MS, but: derive((get): readonly unknown[] => [get(holds), get(heldNow)]) };
  const dangers: Live<readonly Danger[]> = live(whose, (get) => map(get(risked), (own) => dangersOf(around(get, own))), pace);
  // Home needs only what stays at the exchange.
  const leaving: Live<Leaving> = live(whose, (get) => map(get(risked), (own) => leavingOf(around(get, own))), pace);
  const loader = createWalkLoader();
  const walkAway = walkCheck(leaving, around, loader, worstDay);
  const sharedStops = stopsCheck(leaving, around, loader, holds, worstDay);
  /** Where the market has money of its own behind it, the review counts that alone. What else there is stays as it is. */
  const sumsOnce = ({ before, after }: Preview): After['sums'] => {
    if (!after.apart) return after;
    const [all, was, is] = [dec(valueOf(account.read())?.together?.equity), dec(before.equity), dec(after.equity)];
    return { ...after, equity: all === null || was === null || is === null ? null : str(sub(add(all, is), was)), free: null };
  };
  /** The account once this trade is through. Null: it isn't one, or what it does isn't all known. */
  const after = (draft: Draft | null | undefined): After | null => {
    const own = risked.read();
    if (!has(own) || draft?.do !== 'open') return null;
    const mod = ensureImpact();
    if (!mod) return null;
    const then = preview(draft);
    const made = mod.suppose.supposed(own.value, draft, then, setting(draft.market, draft));
    return made && { account: made, sums: sumsOnce(then) };
  };
  const impactFor = (draft: Draft, then: Preview): DraftImpact | undefined => {
    if (draft.do !== 'open') return undefined;
    const mod = ensureImpact();
    if (!mod) return undefined;
    const own = risked.read();
    if (!has(own)) return undefined;
    const sum = orNull(summary(reading));
    const leaves = sum ? withdrawable(reading, sum) : null;
    const readHave = have ? have.read() : null;
    const outside = have
      ? mod.adapter.safeOutsideCashFromHave(readHave)
      : mod.adapter.safeOutsideCashOf(places ? valueOf(places.read()) : null, gaps ? valueOf(gaps.read()) : null);
    const aggOrderHold =
      readHave && readHave.is === 'known' && !readHave.value.stands
        ? mod.adapter.openOrdersMarginHoldOf(readHave.value.places)
        : mod.adapter.openOrdersMarginHoldOf(places ? valueOf(places.read()) : null);
    const billsNow = bills ? bills.read() : null;
    const activeBills = billsNow && billsNow.is === 'known' ? billsNow.value : [];
    const unreadSafe = Boolean((billsNow && billsNow.is !== 'known') || safeMoneyUnread?.());
    const venueMarkets = orNull(ownListing.read());
    return mod.adapter.assessLiveDraft(
      {
        account: own.value,
        venueMarkets,
        tradingWithdrawable: leaves,
        openOrdersMarginHold: aggOrderHold,
        safeOutsideCash: outside,
        platformFeeBps: platformFeeBps ? platformFeeBps() : null,
        bills: activeBills,
        safeMoneyTarget: safeMoneyTarget ? safeMoneyTarget() : null,
        safeMoneyUnread: unreadSafe,
        draftBook: depth(draft.market),
        draftMarketId: draft.market,
        now: Date.now(),
      },
      draft,
      then,
      setting(draft.market, draft),
    );
  };
  const withImpact = (draft: Draft, then: Preview): Preview => {
    const impact = impactFor(draft, then);
    return impact ? { ...then, impact } : then;
  };
  return {
    impactReady,
    dangers,
    leaving,
    walkAway,
    sharedStops,
    /** Whether "Can I walk away?" would still pass once that much has left trading. Null: it doesn't now, or nobody has asked it yet. */
    goesWithout(): ((out: Dec) => boolean) | null {
      const [mod, own] = [loader.loaded.read(), risked.read()];
      if (mod.is !== 'known' || !has(own)) return null;
      return mod.value.checkWithout(reading, around(reading, own.value), worstDay ? valueOf(worstDay.read()) : null);
    },
    after,
    withImpact,
    /**
     * A stop that may only fill past the price where the exchange closes the trade by force never fills there. What goes then is all that stands behind the
     * trade, the figure that is also said where it has no stop, and never more than that. An order that waits for its price has made nothing until it goes
     * through, so it counts from there; what a trade that is held already will have made by then nobody knows, and then the figure stays unsaid.
     */
    atMost(draft: Draft, then: Preview): Preview {
      // What several orders that wait would have at risk by then isn't known: the figure stays unsaid.
      if (draft.do === 'ladder') return then;
      const reach = then.stopReach;
      const own = reach?.forced && 'market' in draft ? risked.read() : null;
      if (!reach || !own || !has(own)) return then;
      let made: HurtAccount | null = own.value;
      const adds = draft.do === 'open' && then.effect === 'adds';
      if (draft.do === 'open') {
        const mod = ensureImpact();
        if (!mod) return then;
        const waits = draft.kind === 'limit' || draft.when !== undefined;
        if (waits && (adds || then.price === null)) return then;
        const from = waits ? mod.suppose.atPrice(own.value, draft.market, then.price!) : own.value;
        made = mod.suppose.supposed(from, draft, then, setting(draft.market, draft));
      }
      const one = made?.positions.find(({ symbol }) => 'market' in draft && symbol === draft.market);
      const most = made && one ? mostOf(made, one) : null;
      return most === null ? then : { ...then, stopReach: { ...reach, makes: str(-most), ...(adds ? { whole: true as const } : {}) } };
    },
    dangersWith(draft: Draft): readonly Danger[] {
      const own = risked.read();
      if (!has(own)) return [];
      const base = around(reading, own.value);
      if (draft.do !== 'open') return dangersOf(base);
      const mod = ensureImpact();
      if (!mod) return dangersOf(base);
      const thenPreview = preview(draft);
      const impact = impactFor(draft, thenPreview);
      const made = mod.suppose.supposed(own.value, draft, thenPreview, setting(draft.market, draft));
      return made ? dangersAfter(base, made, draft.market, impact) : [...billDangersOf(impact), ...dangersOf(base)];
    },
  };
}
