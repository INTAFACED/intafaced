import { useEffect, useMemo, useState } from 'react';
import type { Dec, Plug } from '../plug.ts';
import { abs, cmp, mul, sub } from './dec.ts';
import { NOT_YET } from './known.ts';
import { oneLineOn } from './one-line.ts';
import { leftTrading, smallerNext, type Smaller } from './smaller-next.ts';
import { useLive, usePart } from './use-live.ts';

/** `Plug.records` goes no further back, so older moves have no order before them to compare with. */
const RECORDS_MS = 7 * 24 * 3_600_000;
/** Open trades move what is there with every price. Up to 2% of it leaves the amount in the field alone. */
const near = (a: Dec, b: Dec): boolean => cmp(mul(abs(sub(a, b)), '50', 'ceil'), a) <= 0;

/** `wanted`: somebody is about to open something and hasn't typed a size. Their orders are read only when money really left. */
export function useSmallerNext(p: Plug, dollar: string, equity: Dec | undefined, wanted: boolean): Smaller | null {
  const switched = useMemo(() => oneLineOn(), []);
  const asks = switched && wanted && p.mode !== 'watching' && p.replayAt === undefined;
  // The orders on a copied account are somebody else's habit.
  const copied = usePart(asks && p.copy ? p.copy.now : NOT_YET, (now) => now.at === 'copied');
  const theirs = asks && (!p.copy || (copied.is === 'known' && !copied.value));
  const moves = useLive(theirs ? (p.money?.moves ?? NOT_YET) : NOT_YET);
  const left = moves.is === 'known' && moves.value.some((one) => leftTrading(one, dollar) && one.startedAt > moves.at - RECORDS_MS);
  const orders = useLive(left ? (p.records ?? NOT_YET) : NOT_YET);
  const found = equity && moves.is === 'known' && orders.is === 'known' ? smallerNext(orders.value, moves.value, equity, dollar) : null;
  const [held, hold] = useState<Smaller | null>(null);
  const shown = found && held && held.usual === found.usual && held.less === found.less && near(held.next, found.next) ? held : found;
  useEffect(() => hold(shown), [shown]);
  return shown;
}
