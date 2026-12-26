import { useRef, type MouseEvent } from 'react';

/** A button that leads somewhere goes when the hand comes down, not when it leaves. A finger that scrolls doesn't, and what presses without a hand still counts. */
export function usePress(go: () => void): { onMouseDown(e: MouseEvent): void; onClick(e: MouseEvent): void; drop(): void } {
  const took = useRef(false);
  return {
    onMouseDown: (e) => {
      took.current = false;
      if (
        e.button ||
        (e.nativeEvent as MouseEvent['nativeEvent'] & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities
          ?.firesTouchEvents
      )
        return;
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
