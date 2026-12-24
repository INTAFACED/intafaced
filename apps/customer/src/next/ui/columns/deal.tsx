/** What the pages of one trade read, on the Mac and on the phone alike. */
import { useContext, useEffect, useMemo } from 'react';
import { cmp, mul, round, sub } from '../../base/dec.ts';
import type { Dec, Live, Market, MarketId, Position } from '../../plug.ts';
import type { Deal } from '../../plug/deal.ts';
import { askedOf, at as priceAt, saidOf, standsOf, sumOf, type Said } from './deal-words.ts';
import { HouseIs, cash, many, useCol, useKnown, useMarket, usePlug } from './kit.tsx';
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
export function useDeal(market: MarketId, id: string | null): Told {
  const plug = usePlug(),
    house = useContext(HouseIs),
    { lane, at } = useCol(),
    live = plug.deal?.(market, id),
    d = useKnown(live),
    m = useMarket(market),
    b = baseOf(plug, market),
    held = (useKnown(plug.positions) ?? []).find((x) => x.market === market) ?? null,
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
  const covers = p?.stop?.covers,
    bare =
      !p || p.guardsRead === 'unknown' || (p.guardsRead === 'old' && !p.stop)
        ? null
        : !p.stop
          ? p.size
          : covers !== undefined && cmp(covers, '1') < 0
            ? round(sub(p.size, mul(covers, p.size, 'half-up')), 8, 'half-up')
            : null;
  return {
    live,
    d,
    p,
    m,
    b,
    said,
    sum,
    figure: !d
      ? null
      : d.is === 'closed'
        ? { value: d.net, signed: true, counts: 'after every cost' }
        : p
          ? { value: sum.at(-1)!.value, signed: true, counts: 'so far, its costs inside' }
          : null,
    asked: a
      ? [
          ...(typed(d!.id) ? [{ name: 'You typed', value: `“${typed(d!.id)}”` }] : []),
          { name: d!.side === 'short' ? 'Short' : 'Long', value: askedOf(a, b, m) },
          { name: 'Stop', value: a.stop ? priceAt(m, a.stop) : a.partly ? 'not known' : 'none' },
          { name: 'Target', value: a.target ? priceAt(m, a.target) : a.partly ? 'not known' : 'none' },
          ...(a.leverage ? [{ name: 'Leverage', value: `${many(a.leverage)}×` }] : []),
        ]
      : [],
    bare,
  };
}
export const signed = (v: Dec): string => cash(v, true);
export { standsOf };
