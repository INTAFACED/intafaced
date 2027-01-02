import { useState } from 'react';
import { closedSummary, marketNames, spanName } from '../../base/closed-summary.ts';
import type { Selection } from '../../base/period.ts';
import { counted } from '../../base/results-said.ts';
import { NOT_YET } from '../../base/known.ts';
import { useLive } from '../../base/use-live.ts';
import { day, hour, usePlug } from './kit.tsx';
import type { Page } from './trail.ts';

/** Read again as the current person. Neither history nor an address holds a trade or a balance. */
export function useClosedList(selection: Selection) {
  const plug = usePlug(),
    who = useLive(plug.who),
    own = plug.mode !== 'watching' && who.is === 'known' && who.value.as === 'person',
    trades = useLive(own ? (plug.money?.trades ?? plug.trades ?? NOT_YET) : NOT_YET),
    left = useLive(own ? (plug.money?.untold ?? NOT_YET) : NOT_YET),
    cut = useLive(own ? (plug.money?.cut ?? NOT_YET) : NOT_YET),
    [most, more] = useState(40),
    of = closedSummary(selection, Date.now(), trades, plug.money?.untold && left, plug.money?.cut && cut, !!plug.money?.trades),
    market = marketNames(trades),
    subtitle = [spanName(selection.span), selection.market && market(selection.market), selection.side && `${selection.side}s only`]
      .filter(Boolean)
      .join(' · ');
  if (!own || of.why !== undefined) return { why: own || who.is === 'loading' ? of.why : 'Sign in to view closed trades', subtitle };
  const { r, costs, shown, markets, sides, gap } = of;
  return {
    subtitle,
    gap,
    count: counted(r.count, 'trade'),
    total: r.count ? r.total : null,
    rows: shown.slice(0, most).map((t) => ({
      id: t.id,
      name: `${market(t.market)} ${t.side}`,
      more: `${day(t.closedAt)}, ${hour(t.closedAt)}`,
      amount: t.result,
      ...(plug.deal ? { to: { k: 'deal', market: t.market, id: t.id } as Page } : {}),
    })),
    facts: r.count
      ? [
          ...sides.map(({ name, results }) => ({ name, more: counted(results.count, 'trade'), amount: results.total })),
          { name: 'Fees', amount: costs?.fees, more: 'In net PnL' },
          { name: 'Funding', amount: costs?.funding, more: 'In net PnL' },
          ...markets.map(({ name, results }) => ({ name: market(name), more: counted(results.count, 'trade'), amount: results.total })),
        ]
      : [],
    older: shown.length > most ? () => more(most + 40) : null,
  };
}
