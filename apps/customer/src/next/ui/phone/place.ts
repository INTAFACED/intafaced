/** Where something is traded, said only when that is a question: the same name stands in more than one place, as Anthropic does. */
import type { MarketId, Plug } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import { known } from '../columns/trail.ts';

const names = new WeakMap<readonly Asset[], ReadonlySet<string>>();
function twice(all: readonly Asset[]): ReadonlySet<string> {
  let x = names.get(all);
  if (!x) {
    const seen = new Set<string>(),
      out = new Set<string>();
    for (const { name } of all) if (name) (seen.has(name) ? out : seen).add(name);
    names.set(all, (x = out));
  }
  return x;
}
const on = (market: MarketId): string => (market.includes(':') ? `on ${market.split(':')[0]}` : '');
/** In a list: "on xyz" when another line has the same name, else nothing. */
export const apart = (plug: Plug, a: Asset): string =>
  a.name && twice(known(plug.daily?.assets.read() ?? { is: 'loading' }) ?? []).has(a.name) ? on(a.main) : '';
/** Of a trade: the same, and also when this very thing trades in more than one place. */
export const placeOf = (plug: Plug, a: Asset | null, market: MarketId): string =>
  !a ? '' : a.markets.filter((x) => x.endsWith('-PERP')).length > 1 ? on(market) : apart(plug, a);
