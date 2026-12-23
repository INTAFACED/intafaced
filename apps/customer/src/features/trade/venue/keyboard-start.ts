import { createContext, useContext, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { useEventListener, useTimeout, useWhenSet } from '../../../shared/outside';
import { REVIEW_SETTLE_MS } from './use-send-review';

/** True inside a review that Enter on a typed line opened. */
export const TypedLine = createContext(false);

export const aHeldKeyPressesNothing = (e: KeyboardEvent) => {
  if (e.repeat) e.preventDefault();
};

/** What the keyboard rests on: a review's own words, where Enter does nothing. */
const RESTS = { tabIndex: -1, 'data-autofocus': '' };

/** For a window that stands where the review is about to come. */
export const useKeyboardRest = (): Partial<typeof RESTS> => (useContext(TypedLine) ? RESTS : {});

/** Whether a review has been on the screen long enough that a press means it, and not what was there before. */
export function useStood(byKey: boolean): boolean {
  const [stood, setStood] = useState(false);
  useTimeout(() => setStood(true), byKey && !stood ? REVIEW_SETTLE_MS : null);
  return stood;
}

/** Whether somebody is typing words, which were meant for something else: a review has no use for them. */
function useTyping(on: boolean, send: RefObject<HTMLElement | null>): boolean {
  const [last, setLast] = useState(0);
  useEventListener<globalThis.KeyboardEvent>(
    on ? window : null,
    'keydown',
    ({ key, repeat, ctrlKey, metaKey, altKey }) => {
      const presses = key === ' ' && document.activeElement === send.current;
      if (key.length === 1 && !repeat && !ctrlKey && !metaKey && !altKey && !presses) setLast((before) => before + 1);
    },
    true,
  );
  useTimeout(() => setLast(0), last === 0 ? null : REVIEW_SETTLE_MS, last);
  return last !== 0;
}

/**
 * The keyboard in a review that Enter on a typed line opened. It rests on the review's words, goes to the send button once that may be
 * pressed, and goes back when something has to be read first, or while somebody types. A person who moved it stays where they are.
 */
export function useKeyboardStart(byKey: boolean, may: boolean) {
  const review = useRef<HTMLElement>(null);
  const send = useRef<HTMLButtonElement>(null);
  const ready = !useTyping(byKey, send) && may;
  useWhenSet(byKey ? ready : null, () => {
    const [from, to] = ready ? [review.current, send.current] : [send.current, review.current];
    const at = document.activeElement;
    if (at === null || at === document.body || at === from) to?.focus();
  });
  return byKey ? { review: { ...RESTS, ref: review }, send: { ref: send, onKeyDown: aHeldKeyPressesNothing } } : { review: {}, send: {} };
}
