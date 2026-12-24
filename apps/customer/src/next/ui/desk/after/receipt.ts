/** The receipt of the last trade. It outlives a reload, for as long as it still is the last trade and nobody has put it away. */
import type { Draft, Outcome, Reviewed, Time } from '../../../plug';
import { cmp } from '../../../base/dec';
import { base, price, units, useFeed, usePlug, useStored, val } from '../core';

export interface Kept {
  at: Time;
  out: Extract<Outcome, { result: 'accepted' }>;
  sealed: Reviewed;
}
const DAY = 24 * 3_600_000;
const opened = Date.now();

/** An order that only rests, a moved line and a cancelled order are no trades: they stand on the chart. */
export const isTrade = (d: Draft, out: Outcome): out is Kept['out'] =>
  out.result === 'accepted' && (d.do === 'close all' || (['open', 'close', 'flip'].includes(d.do) && cmp(out.filled, '0') > 0));

/** The one from before this page was opened. Null while its own window has only just been closed. */
export function useKept(): { kept: Kept | null; words: string; keep(next: Kept | null): void } {
  const p = usePlug(),
    [kept, keep] = useStored<Kept | null>('receipt', null);
  const fills = val(useFeed(p.fills)),
    positions = useFeed(p.positions);
  if (!kept || kept.at >= opened || Date.now() - kept.at > DAY) return { kept: null, words: '', keep };
  const d = kept.sealed.draft,
    market = 'market' in d ? d.market : null;
  // Something happened there since: then this is no longer how it stands.
  const since = fills?.some((f) => f.at > kept.at + 5_000 && (!market || f.market === market));
  const gone =
    positions.is === 'known' &&
    (d.do === 'open' || d.do === 'flip') &&
    kept.sealed.preview.effect !== 'closes' &&
    !positions.value.some((x) => x.market === market);
  if (since || gone) return { kept: null, words: '', keep };
  const size = market ? units(kept.out.filled) + ' ' + base(market) + (kept.out.price ? ' at ' + price(kept.out.price) : '') : '';
  return {
    kept,
    keep,
    words:
      d.do === 'close all'
        ? d.only
          ? 'Closed ' + d.only.map(base).join(', ')
          : d.except?.length
            ? 'Closed all except ' + d.except.map(base).join(', ')
            : 'Closed all positions'
        : (d.do === 'open' ? (d.side === 'long' ? 'Bought ' : 'Sold ') : d.do === 'flip' ? 'Reversed ' : 'Closed ') + size,
  };
}
