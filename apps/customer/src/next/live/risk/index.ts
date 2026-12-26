/** "What can hurt me?" and what stays when the last page closes, for the person's own account. Nothing here sends anything. */
import { dec, str, type Scaled } from '../../../data/decimal';
import type { Bill, Danger, Draft, DraftImpact, Known, Live, MarketId, Preview } from '../../plug';
import type { Gap, Place } from '../../plug/money';
import type { Leaving } from '../../plug/waits';
import { account, leaveBps, orNull, ownListing, positions, readFills, risked, summary, whose, withdrawable } from '../account';
import type { HurtAccount } from '../../../features/trade/risk/hurt';
import type { After } from '../act';
import type { Have } from '../money/have';
import { depth, markets, quote } from '../market';
import { cell } from '../cell';
import { derive, has, live, map, type Get } from '../store';
import { billDangersOf, dangersAfter, dangersOf, leavingOf, type Around } from './dangers';
import { assessLiveDraft, openOrdersMarginHoldOf, safeOutsideCashFromHave, safeOutsideCashOf } from './impact-adapter';
import { mostOf } from './most';
import { atPrice, supposed } from './suppose';

// Cache the check itself even if the question closes while it downloads. Only an open question reads the full account.
function walkCheck(leaving: Live<Leaving>, around: (get: Get, own: Around['account']) => Around): Live<Leaving> {
  const loaded = cell<typeof import('./walk-away').check>();
  const listeners = new Set<() => void>();
  let started = false;
  const checked = derive<Known<Leaving>>((get) => {
    const check = get(loaded);
    if (check.is === 'unknown') return check;
    const summary = get(leaving);
    if (check.is !== 'known' || !('value' in summary)) return summary;
    const own = get(risked);
    if (!has(own)) return summary;
    const walk = check.value(get, around(get, own.value));
    return walk ? { ...summary, value: { ...summary.value, walk } } : summary;
  });
  return {
    read: () => (listeners.size ? checked.read() : leaving.read()),
    watch(tell) {
      if (!started) {
        started = true;
        loaded.set({ is: 'loading' });
        void import('./walk-away').then(
          ({ check }) => loaded.set({ is: 'known', value: check, at: Date.now() }),
          () => {
            started = false;
            loaded.set({ is: 'unknown', why: 'The walk-away check could not load. Try again.' });
          },
        );
      }
      const off = checked.watch(tell);
      listeners.add(off);
      return () => {
        listeners.delete(off);
        off();
      };
    },
  };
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
  const dangers: Live<readonly Danger[]> = live(whose, (get) => map(get(risked), (own) => dangersOf(around(get, own))));
  // Home needs only what stays at the exchange.
  const leaving: Live<Leaving> = live(whose, (get) => map(get(risked), (own) => leavingOf(around(get, own))));
  const walkAway = walkCheck(leaving, around);
  /** The account once this trade is through. Null: it isn't one, or what it does isn't all known. */
  const after = (draft: Draft | null | undefined): After | null => {
    const own = risked.read();
    if (!has(own) || draft?.do !== 'open') return null;
    const then = preview(draft);
    const made = supposed(own.value, draft, then, setting(draft.market, draft));
    return made && { account: made, sums: then.after };
  };
  const impactFor = (draft: Draft, then: Preview): DraftImpact | undefined => {
    if (draft.do !== 'open') return undefined;
    const own = risked.read();
    if (!has(own)) return undefined;
    const sum = orNull(summary(reading));
    const leaves = sum ? withdrawable(reading, sum) : null;
    const readHave = have ? have.read() : null;
    const outside = have
      ? safeOutsideCashFromHave(readHave)
      : safeOutsideCashOf(places ? valueOf(places.read()) : null, gaps ? valueOf(gaps.read()) : null);
    const aggOrderHold =
      readHave && readHave.is === 'known' && !readHave.value.stands
        ? openOrdersMarginHoldOf(readHave.value.places)
        : openOrdersMarginHoldOf(places ? valueOf(places.read()) : null);
    const billsNow = bills ? bills.read() : null;
    const activeBills = billsNow && billsNow.is === 'known' ? billsNow.value : [];
    const unreadSafe = Boolean((billsNow && billsNow.is !== 'known') || safeMoneyUnread?.());
    const venueMarkets = orNull(ownListing.read());
    return assessLiveDraft(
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
    dangers,
    leaving,
    walkAway,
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
        const waits = draft.kind === 'limit' || draft.when !== undefined;
        if (waits && (adds || then.price === null)) return then;
        const from = waits ? atPrice(own.value, draft.market, then.price!) : own.value;
        made = supposed(from, draft, then, setting(draft.market, draft));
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
      const thenPreview = preview(draft);
      const impact = impactFor(draft, thenPreview);
      const made = supposed(own.value, draft, thenPreview, setting(draft.market, draft));
      return made ? dangersAfter(base, made, draft.market, impact) : [...billDangersOf(impact), ...dangersOf(base)];
    },
  };
}
