/** The prices of this moment for the four markets of the welcome, as the app itself writes them in its lists. */
import { dayOf } from '../../base/day.ts';
import { phoneAround, type Told } from '../../base/phone-around.ts';
import type { Plug } from '../../plug.ts';
import { pct, priced } from '../columns/kit.tsx';
import { known } from '../columns/trail.ts';

const FOUR = ['BTC', 'TSLA', 'GOLD', 'CL'];
/** No oftener than an eye reads them. */
const REST_MS = 1_000;

/** Until the welcome is gone, or until what this returns is called. */
export function tellPrices(plug: Plug): () => void {
  const paths = plug.daily?.paths?.('1D');
  let soon: ReturnType<typeof setTimeout> | undefined,
    said = '';
  const tell = (): void => {
    soon = undefined;
    if (!phoneAround.welcomes()) return;
    const assets = known(plug.daily?.assets.read() ?? { is: 'loading' }) ?? [],
      markets = known(plug.markets.read()) ?? [],
      quotes = known(plug.quotes.read()) ?? {},
      ways = known(paths?.read() ?? { is: 'loading' }) ?? {};
    const told: Told = FOUR.flatMap((id) => {
      const a = assets.find((one) => one.id === id),
        m = a && markets.find((one) => one.id === a.main),
        q = a && quotes[a.main],
        { move } = dayOf(q);
      if (!a || !m || !q?.mark || !move) return [];
      const vs = (ways[id] ?? []).map((p) => p.v),
        [lo, hi] = [Math.min(...vs), Math.max(...vs)],
        every = Math.max(1, Math.floor(vs.length / 34));
      return [
        {
          id,
          price: priced(m, q.mark),
          move: pct(move),
          up: !move.startsWith('-'),
          way:
            vs.length > 8 && hi > lo
              ? vs
                  .filter((_, i) => i % every === 0 || i === vs.length - 1)
                  .map((v) => Math.round((1.5 + ((hi - v) / (hi - lo)) * 13) * 10) / 10)
              : null,
        },
      ];
    });
    const now = JSON.stringify(told);
    if (told.length && now !== said) phoneAround.prices(told);
    said = now;
  };
  const later = (): void => void (soon ??= setTimeout(tell, said ? REST_MS : 0));
  const offs = [plug.quotes, plug.daily?.assets, paths].map((one) => one?.watch(later));
  later();
  return () => {
    clearTimeout(soon);
    for (const off of offs) off?.();
  };
}
