import { cmp } from '../../base/dec.ts';
import type { Danger, Draft, Plug } from '../../plug.ts';
import { many } from './figure.ts';
import { known } from './trail.ts';

/** Name the actual size on the review, including the market's size step. */
export function halfOf(plug: Plug, market: string, symbol: string) {
  const half = halfNow(plug, market, symbol);
  return 'draft' in half ? half : null;
}

/** The same half, or why it can't be closed right now: its size isn't known yet, or there is no smaller part to close. */
export function halfNow(plug: Plug, market: string, symbol: string): { draft: Draft; amount: string } | { not: 'yet' | 'small' } {
  const position = known(plug.positions.read())?.find((p) => p.market === market);
  if (!position) return { not: 'yet' };
  const draft: Draft = { do: 'close', market, share: '0.5', kind: 'market' };
  const { size } = plug.preview(draft);
  if (!size) return { not: 'yet' };
  if (cmp(size, '0') <= 0 || cmp(size, position.size) >= 0) return { not: 'small' };
  return { draft, amount: many(size, 64) + ' ' + symbol };
}

/** Reasons for the same reduction belong together. Only the position's own
 * close control opens that review. Unrelated repairs keep their own action. */
export function groupReasons(all: readonly Danger[], primary: string | undefined) {
  const groups = new Map<string, Danger[]>();
  for (const d of all) {
    const f = d.fix;
    const key = f?.do === 'close' && f.share === '0.5' ? 'half:' + f.market : d.kind + ':' + d.market;
    const group = groups.get(key);
    if (group) group.push(d);
    else groups.set(key, [d]);
  }
  return [...groups].map(([key, reasons]) => ({ key, reasons, fix: key === 'half:' + primary ? null : reasons[0]!.fix }));
}
