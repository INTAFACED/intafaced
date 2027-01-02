/** What the pages of one trade read, on the Mac and on the phone alike. */
import { positionsWithExits } from '../../base/held.ts';
import { currentStop } from '../../base/held-now.ts';
import { stopCap } from '../../base/stop-words.ts';
import { useLive } from '../../base/use-live.ts';
import { useContext, useEffect, useMemo } from 'react';
import type { Dec, Live, Market, MarketId, Position } from '../../plug.ts';
import type { Deal } from '../../plug/deal.ts';
import { askedOf, at as priceAt, saidOf, standsOf, sumOf, type Said } from './deal-words.ts';
import { HouseIs, useKnown, useMarket, usePlug } from './kit.tsx';
import { useCol } from './pieces.tsx';
import { cash, many } from './figure.ts';
import { baseOf } from './trail.ts';
import { useTyped } from './typed.ts';

export interface Told {
  live: Live<Deal> | undefined;
  /** Null: it is being read, or nobody can say (`live`). */ d: Deal | null;
  /** What is open of it now, as every other page shows it. */ p: Position | null;
  m: Market | null;
  b: string;
  said: readonly Said[];
  sum: ReturnType<typeof sumOf>;
  /** Its one large figure, and what that counts. */ figure: { value: Dec; signed: boolean; counts: string } | null;
  asked: readonly { name: string; value: string }[];
  /** How much of what is open has no stop. Null: nothing, or nobody can say. */ bare: Dec | null;
}
/** Without its funding it is called what it is, a figure before funding, and never the result. */
function figureOf(d: Deal, value: Dec | null): Told['figure'] {
  if (value === null) return null;
  const counts = d.is === 'closed' ? 'after every cost' : 'so far, its costs inside';
  return { value, signed: true, counts: d.net === null ? 'before funding, which isn’t known' : counts };
}
export function useDeal(market: MarketId, id: string | null): Told {
  const plug = usePlug(),
    house = useContext(HouseIs),
    { lane, at } = useCol(),
    live = plug.deal?.(market, id),
    d = useKnown(live),
    m = useMarket(market),
    b = baseOf(plug, market),
    held = positionsWithExits(useLive(plug.positions))?.find((x) => x.market === market) ?? null,
    p = d?.is === 'open' ? held : null,
    own = d?.side ? d.id : null;
  // Whatever led here, the address becomes the trade's own, so that a link to it and a reload mean this trade and never the next one in that market.
  useEffect(() => {
    if (own && own !== id) house.open(lane, at - 1, '', { k: 'deal', market, id: own });
  }, [own, id, market, house, lane, at]);
  const typed = useTyped(),
    said = useMemo(() => (d ? d.steps.map((s) => saidOf(s, d, b, m)) : []), [d, b, m]).map((s) => ({
      ...s,
      // Of the first order it stands with what was asked for.
      typed: s.id === d?.id ? null : typed(s.id),
    })),
    sum = d ? sumOf(d, p?.profit ?? null) : [],
    a = d?.asked;
  const cover = p ? currentStop(p) : null,
    bare = !p || !cover ? null : cover.is === 'part' ? cover.bare : /late|none|fired/.test(cover.is) ? p.size : null;
  return {
    live,
    d,
    p,
    m,
    b,
    said,
    sum,
    figure: !d ? null : figureOf(d, sum.find((x) => x.whole)?.value ?? null),
    asked: a
      ? [
          ...(typed(d!.id) ? [{ name: 'You typed', value: `“${typed(d!.id)}”` }] : []),
          { name: d!.side === 'short' ? 'Short' : 'Long', value: askedOf(a, b, m) },
          { name: stopCap(d!.side), value: a.stop ? priceAt(m, a.stop) : a.partly ? 'not known' : 'none' },
          { name: 'Take profit', value: a.target ? priceAt(m, a.target) : a.partly ? 'not known' : 'none' },
          ...(a.leverage ? [{ name: 'Leverage', value: `${many(a.leverage)}×` }] : []),
        ]
      : [],
    bare,
  };
}
export const signed = (v: Dec): string => cash(v, true);
export { standsOf };
