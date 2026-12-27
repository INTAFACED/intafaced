import { useEffect, useMemo, useState } from 'react';
import type { Dec, Plug, UsualKept } from '../plug.ts';
import { abs, cmp, mul, sub } from './dec.ts';
import { NOT_YET } from './known.ts';
import { oneLineOn } from './one-line.ts';
import { keptAfter, largerSent, leftTrading, smallerNext, type Smaller } from './smaller-next.ts';
import { useLive, usePart } from './use-live.ts';

/** `Plug.records` goes no further back, so a move from before that has no order before it to compare with. */
const RECORDS_MS = 7 * 24 * 3_600_000;
/** Open trades move what is there with every price. Up to 2% of it leaves the amount in the field alone. */
const near = (a: Dec, b: Dec): boolean => cmp(mul(abs(sub(a, b)), '50', 'ceil'), a) <= 0;

/**
 * Keeps somebody's usual size from the moment money leaves trading, and forgets it once the money is back. Their orders are read only when there is
 * something to keep, or to forget. Undefined: it isn't known yet, or not whole.
 */
export function useUsualKept(p: Plug, dollar: string, wanted = true): UsualKept | null | undefined {
  const switched = useMemo(() => oneLineOn(), []);
  const asks = switched && wanted && !!p.usualSize && p.mode !== 'watching' && p.replayAt === undefined;
  // The orders on a copied account are somebody else's habit.
  const copied = usePart(asks && p.copy ? p.copy.now : NOT_YET, (now) => now.at === 'copied');
  const theirs = asks && (!p.copy || (copied.is === 'known' && !copied.value));
  // Until it is known whose account stands here, the time of what was kept is 0.
  const kept = useLive(theirs && p.usualSize ? p.usualSize : NOT_YET);
  const was = kept.is === 'known' && kept.at > 0 ? kept.value : undefined;
  const whole = useLive(was !== undefined ? (p.money?.movesWhole ?? NOT_YET) : NOT_YET);
  const moves = useLive(was !== undefined ? (p.money?.moves ?? NOT_YET) : NOT_YET);
  const listed = whole.is === 'known' && whole.value && moves.is === 'known' ? moves : null;
  const left =
    listed !== null && (!!was?.usual || listed.value.some((one) => leftTrading(one, dollar) && one.startedAt > listed.at - RECORDS_MS));
  const orders = useLive(left ? (p.records ?? NOT_YET) : NOT_YET);
  const next = useMemo(
    () =>
      was === undefined || listed === null
        ? undefined
        : !left
          ? was
          : orders.is === 'known'
            ? keptAfter(was, orders.value, listed.value, dollar)
            : undefined,
    [was, listed, left, orders, dollar],
  );
  useEffect(() => {
    if (next !== undefined && next !== was) p.usualSize?.set(next);
  }, [p, next, was]);
  return next;
}

/** For the room in which money leaves: there the size is kept at once, while the exchange still lists every order it is worked out from. */
export function KeepUsual({ plug }: { plug: Plug }): null {
  useUsualKept(plug, 'USDC');
  return null;
}

/** `wanted`: somebody is about to open something. `larger`: they were shown the smaller size and sent a larger one. */
export function useSmallerNext(
  p: Plug,
  dollar: string,
  equity: Dec | undefined,
  wanted: boolean,
): { readonly smaller: Smaller | null; larger(): void } {
  const kept = useUsualKept(p, dollar, wanted);
  const moves = useLive(kept?.usual ? (p.money?.moves ?? NOT_YET) : NOT_YET);
  const found = equity && kept && moves.is === 'known' ? smallerNext(kept, moves.value, equity, dollar) : null;
  const [held, hold] = useState<Smaller | null>(null);
  const smaller = found && held && held.usual === found.usual && held.less === found.less && near(held.next, found.next) ? held : found;
  useEffect(() => hold(smaller), [smaller]);
  const larger = () => {
    if (kept?.usual) p.usualSize?.set(largerSent(kept, Date.now()));
  };
  return { smaller, larger };
}
