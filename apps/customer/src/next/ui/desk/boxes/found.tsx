/** Finding a market by what somebody types, in a box's menu and on a selected chart: one order and one row for both. */
import { useMemo } from 'react';
import { dayOf } from '../../../base/day';
import { NyMark } from '../../../base/day-words';
import type { Market, MarketId } from '../../../plug';
import { base, pct, price, tone, useFeed, usePlug, useQuote, val } from '../core';

/** The exact coin first, then what begins like it, then the rest, each by how much is traded. Undefined: the list isn't read yet. */
export function useFound(text: string, most: number): readonly Market[] | undefined {
  const p = usePlug(),
    all = val(useFeed(p.markets)),
    watch = val(useFeed(p.watchlist));
  return useMemo(() => {
    const q = text.trim().toLowerCase(),
      quotes = val(p.quotes.read()),
      size = (m: MarketId) => Number(quotes?.[m]?.volume24h ?? 0);
    const open = all?.filter(
      (m) => m.open && (!q || m.base.toLowerCase().startsWith(q) || m.id.toLowerCase().includes(q) || m.name?.toLowerCase().includes(q)),
    );
    const near = (m: Market) =>
      q && m.base.toLowerCase() === q ? 0 : q && m.base.toLowerCase().startsWith(q) ? 1 : !q && watch?.includes(m.id) ? 1 : 2;
    return open?.sort((a, c) => near(a) - near(c) || size(c.id) - size(a.id)).slice(0, most);
  }, [all, watch, text, p, most]);
}
export function MarketRow({ m, lit, choose }: { m: Market; lit?: boolean; choose: () => void }) {
  const q = val(useQuote(m.id)),
    { move, closed } = dayOf(q);
  return (
    <button type="button" className={'pickRow' + (lit ? ' lit' : '')} onClick={choose}>
      <b>
        {base(m.id)}
        {m.kind === 'spot' && <small> Spot</small>}
      </b>
      <span>{price(q?.mark)}</span>
      <span title={closed === null ? '24h' : undefined} className={tone(move, 'percent')}>
        {pct(move)}
        <NyMark closed={closed} />
      </span>
    </button>
  );
}
