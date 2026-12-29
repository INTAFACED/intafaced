import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { Dec, Draft, Known, Plug, UsualKept } from '../plug.ts';
import { abs, cmp, mul, sub } from './dec.ts';
import { NOT_YET } from './known.ts';
import { oneLineOn } from './one-line.ts';
import { keptAfter, largerSent, leftTrading, smallerNext, type Smaller } from './smaller-next.ts';
import { useLive, usePart } from './use-live.ts';

/** `Plug.records` goes no further back, so a move from before that has no order before it to compare with. */
const RECORDS_MS = 7 * 24 * 3_600_000;
/** That long a field stays empty for it. After that it begins as it does for everybody. */
const PATIENCE_MS = 2_000;
/** Open trades move what is there with every price. Up to 2% of it leaves the amount in the field alone. */
const near = (a: Dec, b: Dec): boolean => cmp(mul(abs(sub(a, b)), '50', 'ceil'), a) <= 0;
const loads = (one: Known<unknown>): boolean => one.is === 'loading';
/** Also a list that couldn't be read again just now: what stands in it still happened. */
const said = <T>(one: Known<T>): T | undefined => (one.is === 'known' || one.is === 'old' ? one.value : undefined);

/**
 * Keeps somebody's usual size from the moment money leaves trading, and forgets it once the money is back. Their orders are read only when there is
 * something to keep, or to forget. `kept` undefined: it isn't known, or not whole. `waits`: a size is kept, or may be, and the answer is on its way.
 * `holds`: a size is kept for sure.
 */
export function useUsualKept(
  p: Plug,
  dollar: string,
  wanted = true,
): { readonly kept: UsualKept | null | undefined; readonly waits: boolean; readonly holds: boolean } {
  const switched = useMemo(() => oneLineOn(), []);
  const asks = switched && wanted && !!p.usualSize && p.mode !== 'watching' && p.replayAt === undefined;
  // The orders on a copied account are somebody else's habit.
  const copied = usePart(asks && p.copy ? p.copy.now : NOT_YET, (now) => now.at === 'copied');
  const theirs = asks && (!p.copy || (copied.is === 'known' && !copied.value));
  const store = useLive(theirs && p.usualSize ? p.usualSize : NOT_YET);
  // Until it is known whose account stands here, the time of what was kept is 0.
  const was = store.is === 'known' && store.at > 0 ? store.value : undefined;
  const crossed = useLive(was !== undefined ? (p.money?.crossed ?? NOT_YET) : NOT_YET);
  const moves = said(crossed);
  const left = !!moves && (!!was?.usual || moves.some((one) => leftTrading(one, dollar) && one.startedAt > Date.now() - RECORDS_MS));
  const records = useLive(left ? (p.records ?? NOT_YET) : NOT_YET);
  const orders = said(records);
  const next = useMemo(
    () => (was === undefined || !moves || (left && !orders) ? undefined : left && orders ? keptAfter(was, orders, moves, dollar) : was),
    [was, moves, left, orders, dollar],
  );
  useEffect(() => {
    if (next !== undefined && next !== was) p.usualSize?.set(next);
  }, [p, next, was]);
  const waits =
    asks && (p.copy && !theirs ? loads(copied) : was === undefined || (!!was?.usual && (loads(crossed) || (left && loads(records)))));
  return { kept: next, waits, holds: !!was?.usual };
}

/** For the room in which money leaves: there the size is kept at once, while the exchange still lists every order it is worked out from. */
export function KeepUsual({ plug }: { plug: Plug }): null {
  useUsualKept(plug, 'USDC');
  return null;
}
/** For the page before the form, so that the line stands there when the form opens. It reads nothing for somebody who took nothing out. */
export function WarmUsual({ plug }: { plug: Plug }): null {
  useUsualKept(plug, 'USDC', !!said(useLive(plug.usualSize ?? NOT_YET))?.usual);
  return null;
}
/** After an order went out beside the smaller size: a larger one is a part of an answer. `worth`: what it came to, where it wasn't sized in dollars. */
export function sentBeside(p: Plug, next: Dec, d: Draft, worth: Dec | null): void {
  if (d.do !== 'open') return;
  const sent = d.size.in === 'quote' ? d.size.amount : worth;
  const kept = p.usualSize && said(p.usualSize.read());
  if (kept?.usual && sent && cmp(sent, next) > 0) p.usualSize?.set(largerSent(kept, Date.now()));
}

/**
 * `wanted`: somebody is about to open something. `waits`: for a moment nobody knows yet with which size to begin. Once it began without a smaller one,
 * none takes its place while they look at it: an amount doesn't change by itself. `place`: its line has its room, also while it is still empty, so that
 * nothing below it moves when the answer comes. `equity`: null where the exchange doesn't say what the account is worth, and then there is no smaller size.
 */
export function useSmallerNext(
  p: Plug,
  dollar: string,
  equity: Dec | null | undefined,
  wanted: boolean,
): { readonly smaller: Smaller | null; readonly waits: boolean; readonly place: boolean } {
  const { kept, waits: asks, holds } = useUsualKept(p, dollar, wanted);
  const moves = said(useLive(kept?.usual ? (p.money?.crossed ?? NOT_YET) : NOT_YET));
  const found = equity && kept && moves ? smallerNext(kept, moves, equity, dollar) : null;
  const [held, hold] = useState<Smaller | null>(null);
  const [without, goOn] = useState(false);
  const smaller =
    without || !found ? null : held && held.usual === found.usual && held.less === found.less && near(held.next, found.next) ? held : found;
  useEffect(() => hold(smaller), [smaller]);
  const waits = asks && !without;
  // A form that was hidden comes back with the effects of its last picture, from before the money left. It decides only once it was drawn anew.
  const [here, stand] = useState(false);
  useLayoutEffect(() => {
    stand(true);
    return () => stand(false);
  }, []);
  const begun = here && wanted && equity !== undefined && !waits && !smaller;
  useEffect(() => {
    if (begun) goOn(true);
    if (!waits) return;
    const timer = setTimeout(() => goOn(true), PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [begun, waits]);
  // Whoever goes to another room and comes back begins anew.
  useEffect(() => () => goOn(false), []);
  const [placed, reserve] = useState(false);
  const due = !!smaller || (waits && holds);
  if (due && !placed) reserve(true);
  return { smaller, waits, place: due || (placed && holds) };
}
