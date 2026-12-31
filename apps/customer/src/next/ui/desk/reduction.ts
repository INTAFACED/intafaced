/** Apart from `protection.ts`: only the review asks this, and it comes after the desk stands. */
import { cmp, mul } from '../../base/dec.ts';
import type { Position } from '../../plug';

/** A half that would round up to the whole position needs a separate press. Closing all of it takes its stop and target along: that is no surprise. */
export function sameReduction(sealed: import('../../plug').Reviewed, was: Position, now: Position | undefined, share: '1' | '0.5') {
  const { draft: d, preview: v } = sealed;
  if (
    !now ||
    d.do !== 'close' ||
    d.kind !== 'market' ||
    d.market !== was.market ||
    d.share !== share ||
    d.orders ||
    d.stopTo ||
    d.targetTo ||
    d.price ||
    d.slip
  )
    return false;
  if (
    now.market !== was.market ||
    now.side !== was.side ||
    // It is unread for a moment after every fill, and that is no other trade.
    (now.openedAt !== was.openedAt && now.openedAt !== null && was.openedAt !== null) ||
    now.size !== was.size ||
    now.entry !== was.entry
  )
    return false;
  if (
    sealed.changed?.length ||
    v.problems.length ||
    (share !== '1' && v.removes?.length) ||
    !v.size ||
    cmp(v.size, '0') <= 0 ||
    !v.worst ||
    !v.price ||
    v.fee == null
  )
    return false;
  return share === '1'
    ? v.effect === 'closes' && cmp(v.size, was.size) === 0
    : v.effect === 'shrinks' && cmp(v.size, mul(was.size, '0.5', 'floor')) <= 0;
}
