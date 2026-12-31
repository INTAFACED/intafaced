/** Things that are made, or happen, only when something named becomes another one. Whatever else they read is taken as it is at that moment. */
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';

/** Made once and kept until one of `by` is another one: an order of lines has to stand still under a hand, though the prices in it move all the time. */
export function useKept<T>(by: readonly unknown[], make: () => T): T {
  const kept = useRef<{ by: readonly unknown[]; is: T } | null>(null);
  let now = kept.current;
  if (!now || now.by.length !== by.length || by.some((x, i) => !Object.is(x, now?.by[i]))) kept.current = now = { by, is: make() };
  return now.is;
}
type Run = () => void | (() => void);
/** Runs after the draw in which one of `by` became another one. What it gives back is called before the next time, and at the end. */
export function useOn(by: readonly unknown[], run: Run): void {
  const time = useKept(by, () => ({})),
    go = useEffectEvent(run);
  useEffect(() => go(), [time]);
}
/** The same, before the eye sees that draw. */
export function useOnLayout(by: readonly unknown[], run: Run): void {
  const time = useKept(by, () => ({})),
    go = useEffectEvent(run);
  useLayoutEffect(() => go(), [time]);
}

/** What stood there last before it became still, for as long as it is. */
export function useStill<T>(now: T, still: boolean): T {
  const was = useRef(now);
  if (!still) was.current = now;
  return was.current;
}

/** An answer takes less than a second. After this long the person hears that it is the exchange, and that nothing is lost. */
const SLOW_MS = 3000;
/** What a person wants to know first while there is no answer: that nothing has happened. A stop says it by its name. */
export const NOT_SENT = 'Nothing is sent yet.';
/** Whether somebody waits longer than an answer usually takes. `turn`: asked anew, so the wait begins again. */
export function useSlow(waits: boolean, turn = 0): boolean {
  const [slow, set] = useState(false);
  useEffect(() => {
    set(false);
    if (!waits) return;
    const t = setTimeout(() => set(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [waits, turn]);
  return slow;
}
/** What stands in the place of a review for as long as there is none. */
export function waitsWords(slow: boolean, none = NOT_SENT): string {
  return slow ? `This takes longer than usual. ${none}` : 'Reading the price and the rules…';
}
