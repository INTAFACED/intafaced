import { cmp } from '../../base/dec.ts';
import type { Danger, Draft, Plug } from '../../plug.ts';
import { many } from './kit.tsx';
import { known } from './trail.ts';

/** Name the actual size on the review, including the market's size step. */
export function halfOf(plug: Plug, market: string, symbol: string) {
  const position = known(plug.positions.read())?.find((p) => p.market === market);
  if (!position) return null;
  const draft: Draft = { do: 'close', market, share: '0.5', kind: 'market' };
  const { size } = plug.preview(draft);
  if (!size || cmp(size, '0') <= 0 || cmp(size, position.size) >= 0) return null;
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
