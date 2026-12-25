/** "What can hurt me?" and what stays when the last page closes, for the person's own account. Nothing here sends anything. */
import { dec, str, type Scaled } from '../../../data/decimal';
import type { Danger, Draft, Known, Live, MarketId, Preview } from '../../plug';
import type { Leaving } from '../../plug/waits';
import { account, leaveBps, positions, readFills, risked, whose } from '../account';
import type { HurtAccount } from '../../../features/trade/risk/hurt';
import type { After } from '../act';
import { markets, quote } from '../market';
import { cell } from '../cell';
import { derive, has, live, map, type Get } from '../store';
import { dangersAfter, dangersOf, leavingOf, type Around } from './dangers';
import { mostOf } from './most';
import { atPrice, supposed } from './suppose';

/** The last listener can leave before the download finishes. Never start reading an account for a closed question. */
function walkCheck(): Live<typeof import('./walk-away').check> {
  const loaded = cell<typeof import('./walk-away').check>();
  return {
    read: loaded.read,
    watch(tell) {
      const off = loaded.watch(tell);
      let open = true;
      void import('./walk-away').then(
        ({ check }) => {
          if (open) loaded.set({ is: 'known', value: check, at: Date.now() });
        },
        () => {
          if (open) loaded.set({ is: 'unknown', why: 'The walk-away check could not load. Try again.' });
        },
      );
      return () => {
        open = false;
        off();
        loaded.set({ is: 'loading' });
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
  const reading: Get = (one) => one.read();
  const dangers: Live<readonly Danger[]> = live(whose, (get) => map(get(risked), (own) => dangersOf(around(get, own))));
  // Home needs only what stays at the exchange.
  const leaving: Live<Leaving> = live(whose, (get) => map(get(risked), (own) => leavingOf(around(get, own))));
  const checker = walkCheck();
  const walkAway: Live<Leaving> = derive((get) => {
    const check = get(checker);
    if (check.is === 'unknown') return check;
    const summary = get(leaving);
    if (check.is !== 'known' || summary.is !== 'known') return summary;
    const own = get(risked);
    if (!has(own)) return summary;
    const walk = check.value(get, around(get, own.value));
    return walk ? { ...summary, value: { ...summary.value, walk } } : summary;
  });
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
    walkAway,
    after,
    /**
     * A stop that may only fill past the price where the exchange closes the trade by force never fills there. What goes then is all that stands behind the
     * trade, the figure that is also said where it has no stop, and never more than that. An order that waits for its price has made nothing until it goes
     * through, so it counts from there; what a trade that is held already will have made by then nobody knows, and then the figure stays unsaid.
     */
    atMost(draft: Draft, then: Preview): Preview {
      const reach = then.stopReach;
      const own = reach?.forced && 'market' in draft ? risked.read() : null;
      if (!reach || !own || !has(own)) return then;
      let made: HurtAccount | null = own.value;
      const adds = draft.do === 'open' && then.effect === 'adds';
      if (draft.do === 'open') {
        const waits = draft.kind === 'limit' || draft.when !== undefined;
        if (waits && (adds || then.price === null)) return then;
        const from = waits ? atPrice(own.value, draft.market, then.price!) : own.value;
        made = supposed(from, draft, then, setting(draft.market));
      }
      const one = made?.positions.find(({ symbol }) => 'market' in draft && symbol === draft.market);
      const most = made && one ? mostOf(made, one) : null;
      return most === null ? then : { ...then, stopReach: { ...reach, makes: str(-most), ...(adds ? { whole: true as const } : {}) } };
    },
    dangersWith(draft: Draft): readonly Danger[] {
      const own = risked.read();
      if (!has(own)) return [];
      const base = around(reading, own.value);
      const then = after(draft);
      return then && draft.do === 'open' ? dangersAfter(base, then.account, draft.market) : dangersOf(base);
    },
  };
}
