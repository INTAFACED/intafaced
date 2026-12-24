/** Things that are made, or happen, only when something named becomes another one. Whatever else they read is taken as it is at that moment. */
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';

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
