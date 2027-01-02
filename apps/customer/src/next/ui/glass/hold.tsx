/**
 * Press and hold until it fills, with a thumb, the mouse or Enter. What counts as held is decided in one place, base/use-hold.ts. The fill keeps the
 * same time, and its letters turn at its edge. Letting go early sends nothing and says so. Once it went out the plate stays lit while the answer comes.
 * Pressed while it can't be held, it says that too (`why`): it reads the same as ever, and whoever held it saw nothing happen and never learned why.
 * A review is often back within a blink, still under the thumb. So with `unsent` it goes on saying that nothing was sent, until the next hold.
 */
import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { HOLD, useHold } from '../../base/use-hold.ts';
import { useSpeech } from '../../speech/speech.ts';
import { useOn } from '../columns/kept.ts';

export function Hold({
  off,
  red,
  go,
  thumb,
  duration,
  why,
  unsent,
  children,
}: {
  off: boolean;
  /** What a press gets to read while it is off. */ why?: string | undefined;
  /**
   * That a hold came to nothing. The page keeps it, because this button goes while the answer for a review is missing, and another one comes. Only
   * given while nothing of the review is on its way, and the person has done what it asks: a hold before that is no lost one.
   */
  unsent?: { current: boolean } | undefined;
  red?: boolean;
  go(): void;
  /** On the phone: sliding off it lets go, and it doesn't take the focus. */ thumb?: boolean;
  /** Optional longer hold duration in ms (never shorter than `HOLD`). Used when moving safe money into trading. */ duration?: number;
  children: ReactNode;
}): JSX.Element {
  const [out, send] = useState(false),
    [short, tell] = useState(false),
    [asked, ask] = useState(false),
    [missed, miss] = useState(!!unsent?.current),
    was = useRef(false),
    el = useRef<HTMLButtonElement>(null),
    holdMs = duration !== undefined && Number.isFinite(duration) ? Math.max(HOLD, Math.round(duration)) : HOLD,
    { held, on } = useHold(
      off,
      () => {
        was.current = false;
        send(true);
        go();
      },
      holdMs,
    );
  useOn([], () => {
    if (!thumb) el.current?.focus({ preventScroll: true });
  });
  /** What went out from here is never called unsent, whatever is pressed after it. */
  const lost = (): void => {
    ask(true);
    if (!unsent || out) return;
    miss(true);
    unsent.current = true;
  };
  const gone = useRef(unsent);
  gone.current = unsent;
  // Taken away under the hand.
  useEffect(
    () => () => {
      if (was.current && gone.current) gone.current.current = true;
    },
    [],
  );
  useOn([held], () => {
    if (held) {
      was.current = true;
      send(false);
      tell(false);
      miss(false);
      if (unsent) unsent.current = false;
      return;
    }
    const early = was.current && !off;
    // It went off under the hand, because it is read again: the hand is still there and hears that nothing goes out.
    if (was.current && off) lost();
    was.current = false;
    if (!early) return;
    tell(true);
    const t = setTimeout(() => tell(false), 1600);
    return () => clearTimeout(t);
  });
  useOn([asked], () => {
    if (!asked) return;
    const t = setTimeout(() => ask(false), 2400);
    return () => clearTimeout(t);
  });
  const { say } = useSpeech(),
    again = missed && !!unsent && !off,
    words =
      off && asked && why ? (
        why
      ) : short && !off ? (
        say('Keep holding until it is full')
      ) : again ? (
        <>
          {say('Not sent.')} {children}
        </>
      ) : (
        children
      );
  return (
    <button
      ref={el}
      type="button"
      className={`hold hold-it${red ? ' red' : ''}${held ? ' held' : ''}${off && out ? ' out' : ''}`}
      aria-disabled={off || undefined}
      {...on}
      onPointerDown={(e) => {
        if (off) lost();
        on.onPointerDown(e);
      }}
      onKeyDown={(e) => {
        if (off && e.key === 'Enter') lost();
        on.onKeyDown(e);
      }}
      {...(thumb ? { onPointerLeave: on.onPointerCancel, onTouchEnd: (e: React.TouchEvent) => e.preventDefault() } : {})}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => e.preventDefault()}
    >
      <span>{words}</span>
      <i aria-hidden style={{ transitionDuration: held ? `${holdMs}ms` : '140ms' }}>
        <b>{words}</b>
      </i>
    </button>
  );
}
