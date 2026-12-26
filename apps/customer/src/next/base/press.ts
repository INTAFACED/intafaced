import { useRef, type MouseEvent, type PointerEvent } from 'react';

const byFinger = (e: MouseEvent): boolean =>
  (e.nativeEvent as MouseEvent['nativeEvent'] & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities
    ?.firesTouchEvents === true;

/** A button that leads somewhere goes when the hand comes down, not when it leaves. A finger that scrolls doesn't, and what presses without a hand still counts. */
export function usePress(go: () => void): { onMouseDown(e: MouseEvent): void; onClick(e: MouseEvent): void; drop(): void } {
  const took = useRef(false);
  return {
    onMouseDown: (e) => {
      took.current = false;
      if (e.button || byFinger(e)) return;
      e.preventDefault();
      took.current = true;
      go();
    },
    onClick: (e) => {
      if (e.detail === 0 || !took.current) go();
      took.current = false;
    },
    drop: () => {
      took.current = false;
    },
  };
}

let took: EventTarget | null = null;
/** The same for one button of a row, where no hook can stand. It only leads somewhere: what sends or changes something waits for the click. */
export const leadsAtOnce = (
  go: () => void,
): { onMouseDown(e: MouseEvent<HTMLElement>): void; onClick(e: MouseEvent<HTMLElement>): void } => ({
  onMouseDown: (e) => {
    took = null;
    if (e.button || byFinger(e)) return;
    e.preventDefault();
    // Where they are led back to afterwards. The browser would do it only now, and take it from the page that opened.
    e.currentTarget.focus({ preventScroll: true });
    took = e.currentTarget;
    go();
  },
  onClick: (e) => {
    if (e.detail === 0 || took !== e.currentTarget) go();
    took = null;
  },
});

/** So long a hand rests on a button before it means it. */
const RESTS_MS = 80;
/** It stays a while and reads before it presses: once more, so that the answer is of now. */
const ONCE_MORE_MS = 700;
let rests: ReturnType<typeof setTimeout> | undefined;
/** For a row of tabs: `undefined` for one that asks nothing, which also ends what the last one began. */
export function onceItRests(begin: (() => void) | undefined): void {
  clearTimeout(rests);
  if (begin) rests = setTimeout(begin, RESTS_MS);
}
/** What the next page asks for goes out while the hand still rests on its button. For reads only. */
export const whileItRests = (begin: (() => void) | undefined): { onPointerEnter(e: PointerEvent): void; onPointerLeave(): void } => ({
  onPointerEnter: (e) => {
    clearTimeout(rests);
    if (!begin || e.pointerType !== 'mouse') return;
    rests = setTimeout(() => {
      begin();
      rests = setTimeout(begin, ONCE_MORE_MS);
    }, RESTS_MS);
  },
  onPointerLeave: () => clearTimeout(rests),
});
