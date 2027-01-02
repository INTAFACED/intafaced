/** A press does what the button said to the person who pressed it. */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type AriaAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type RefCallback,
} from 'react';
import { composing } from '../../base/keys.ts';

/** Composing a character owns Enter. A held key is still the first press. */
export function pressedEnter(e: KeyboardEvent): boolean {
  if (e.key !== 'Enter' || composing(e.nativeEvent) || e.defaultPrevented) return false;
  e.preventDefault();
  return !e.repeat;
}

/** About as long as somebody needs to see that the words are other ones, and to hold back a finger that is on its way. */
export const SEEN = 400;

interface Meant {
  ref: RefCallback<HTMLButtonElement>;
  'aria-disabled': AriaAttributes['aria-disabled'];
  /** It only waits until its new words were seen, so it keeps the look of a button that can be pressed. */
  'data-fresh': '' | undefined;
  onKeyDown(e: KeyboardEvent): void;
  onPointerDown(): void;
  onClick(e: MouseEvent): void;
}
/**
 * For a button that stands still while what it does becomes something else: it says "Review" and, once the page has read what is missing, "Agree
 * to the fee". A finger on its way to the first one asked the wallet for the second (#17797). `does` names what a press does now, and changes
 * only with that. Also key the button by this action. A press can pick its target before pointerdown (#17918).
 * An amount in its words isn't part of it. `fresh`: it has just taken the place of another button. `tries`: hears of a press while it is off.
 */
export function useMeant(does: string, off: boolean, act: () => void, fresh = false, tries?: () => void): Meant {
  const [seen, see] = useState(fresh ? null : does),
    down = useRef<string | null>(null),
    focused = useRef(false),
    waits = seen !== does;
  // Retire the old press target without dropping keyboard focus onto the page's shortcuts.
  const ref = useCallback<RefCallback<HTMLButtonElement>>((button) => {
    if (!button) return;
    if (focused.current && document.activeElement === document.body) button.focus({ preventScroll: true });
    return () => {
      focused.current = document.activeElement === button;
    };
  }, []);
  useEffect(() => {
    if (!waits) return;
    const t = setTimeout(() => see(does), SEEN);
    return () => clearTimeout(t);
  }, [does, waits]);
  return {
    ref,
    'aria-disabled': off || waits || undefined,
    'data-fresh': waits && !off ? '' : undefined,
    onKeyDown(e) {
      if (e.repeat && e.key === 'Enter') e.preventDefault();
    },
    onPointerDown() {
      down.current = does;
    },
    onClick(e) {
      const meant = down.current;
      down.current = null;
      // From the keyboard no finger came down before it.
      if (waits || (e.detail > 0 && meant !== null && meant !== does)) return;
      if (off) tries?.();
      else act();
    },
  };
}
