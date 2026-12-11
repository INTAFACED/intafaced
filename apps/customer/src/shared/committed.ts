/**
 * The value of the render React last committed to screen (garden/no-effect-in-product): a handler made in a render
 * compares its own view with this one, so a render React threw away (a same-value state update, a suspended pass) never
 * counts as what the person sees. Written in a layout effect, before the browser paints the committed screen.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react';

export function useCommitted<T>(value: T): RefObject<T> {
  const committed = useRef(value);
  useLayoutEffect(() => {
    committed.current = value;
  });
  return committed;
}
