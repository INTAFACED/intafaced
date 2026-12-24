import type { Dec, Draft, Plug, Preview } from '../../../plug.ts';
import { abs, add, cmp, mul, sub } from '../../../base/dec.ts';

/** Both sides of the current book for one fixed quantity. The two average
 * prices already include walking the book, so never add slippage again. */
export function inAndOut(p: Pick<Plug, 'preview'>, d: Draft | null, v: Preview | null): Dec | null {
  if (!v || d?.do !== 'open' || d.kind !== 'market' || d.when || !v.size || v.problems.some((i) => i.weight === 'stops')) return null;
  if (v.inAndOut !== undefined) return v.inAndOut?.total ?? null;
  if (v.effect !== 'opens' && v.effect !== 'adds') return null;
  const complete = (q: Preview) =>
    q.size != null &&
    q.price != null &&
    q.value != null &&
    q.fee != null &&
    cmp(q.size, v.size!) === 0 &&
    cmp(q.size, '0') > 0 &&
    cmp(q.price, '0') > 0 &&
    cmp(abs(sub(mul(q.price, q.size, 'half-up'), q.value)), '0.00000001') <= 0 &&
    !q.problems.some((i) => i.weight === 'stops');
  if (!complete(v)) return null;
  const out = p.preview({
    ...d,
    side: d.side === 'long' ? 'short' : 'long',
    size: { in: 'base', amount: v.size },
    stop: 'none',
    target: 'none',
  });
  if (!complete(out)) return null;
  const spread = d.side === 'long' ? sub(v.value!, out.value!) : sub(out.value!, v.value!);
  if (cmp(spread, '0') < 0) return null;
  return add(spread, add(v.fee!, out.fee!));
}
