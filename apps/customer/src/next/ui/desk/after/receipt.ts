/** The receipt of the last trade. It outlives a reload, for as long as it still is the last trade and nobody has put it away. */
import type { Draft, Outcome, Reviewed, Time } from '../../../plug';
import { cmp } from '../../../base/dec';
import { base, price, units, useAccountScope, useFeed, usePlug, useStored, val } from '../core';

export interface Kept {
  at: Time;
  out: Extract<Outcome, { result: 'accepted' }>;
  sealed: Reviewed;
}
const DAY = 24 * 3_600_000;
const opened = performance.timeOrigin;

/** An order that only rests, a moved line and a cancelled order are no trades: they stand on the chart. */
export const isTrade = (d: Draft, out: Outcome): out is Kept['out'] => {
  if (out.result !== 'accepted') return false;
  if (d.do === 'close all') return !out.parts || out.parts.some((x) => x.state === 'done');
  return ['open', 'close', 'flip'].includes(d.do) && cmp(out.filled, '0') > 0;
};

/** Honest summary of a persisted trade receipt. Partial multi-market closes never claim full closure. */
export function receiptWords(d: Draft, out: Kept['out']): string {
  if (d.do === 'close all') {
    const parts = out.parts;
    if (parts) {
      const done = parts.filter((x) => x.state === 'done');
      const left = parts.length - done.length;
      if (left > 0) {
        if (!done.length) return left + (left === 1 ? ' close' : ' closes') + ' to check';
        return 'Closed ' + done.length + ' of ' + parts.length + ' · ' + left + ' to check';
      }
      if (!parts.length) return '';
    }
    const part = d.share && cmp(d.share, '1') < 0 ? (cmp(d.share, '0.5') === 0 ? 'half of ' : 'part of ') : '';
    const doneMarkets = parts?.filter((x) => x.state === 'done').map((x) => x.market);
    if (part && doneMarkets?.length) return `Reduced ${part}${doneMarkets.map(base).join(', ')}`;
    return d.only
      ? `${part ? 'Reduced' : 'Closed'} ${part}` + d.only.map(base).join(', ')
      : d.except?.length
        ? `${part ? 'Reduced' : 'Closed'} ${part}all except ` + d.except.map(base).join(', ')
        : part
          ? `Reduced ${part}all positions`
          : 'Closed all positions';
  }
  const market = 'market' in d ? d.market : null;
  const size = market ? units(out.filled) + ' ' + base(market) + (out.price ? ' at ' + price(out.price) : '') : '';
  return (d.do === 'open' ? (d.side === 'long' ? 'Bought ' : 'Sold ') : d.do === 'flip' ? 'Reversed ' : 'Closed ') + size;
}

/** The one from before this page was opened. Null while its own window has only just been closed. */
export function useKept(): { kept: Kept | null; words: string; keep(next: Kept | null): void } {
  const p = usePlug(),
    scope = useAccountScope(),
    [kept, keep] = useStored<Kept | null>('receipt', null);
  const fills = val(useFeed(p.fills)),
    positions = useFeed(p.positions);
  if (!scope || !kept || kept.at >= opened || Date.now() - kept.at > DAY) return { kept: null, words: '', keep };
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
  const words = receiptWords(d, kept.out);
  if (!words) return { kept: null, words: '', keep };
  return { kept, keep, words };
}
