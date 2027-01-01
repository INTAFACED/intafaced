/**
 * Press and hold until it fills, with a thumb, the mouse or Enter. What counts as held is decided in one place, base/use-hold.ts. The fill keeps the
 * same time, and its letters turn at its edge. Letting go early sends nothing and says so. Once it went out the plate stays lit while the answer comes.
 * Pressed while it can't be held, it says that too (`why`): it reads the same as ever, and whoever held it saw nothing happen and never learned why.
 */
import { useRef, useState, type JSX, type ReactNode } from 'react';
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
  children,
}: {
  off: boolean;
  /** What a press gets to read while it is off. */ why?: string | undefined;
  red?: boolean;
  go(): void;
  /** On the phone: sliding off it lets go, and it doesn't take the focus. */ thumb?: boolean;
  /** Optional longer hold duration in ms (never shorter than `HOLD`). Used when moving safe money into trading. */ duration?: number;
  children: ReactNode;
}): JSX.Element {
  const [out, send] = useState(false),
    [short, tell] = useState(false),
    [asked, ask] = useState(false),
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
  useOn([held], () => {
    if (held) {
      was.current = true;
      send(false);
      tell(false);
      return;
    }
    const early = was.current && !off;
    // It went off under the hand, because it is read again: the hand is still there and hears that nothing goes out.
    if (was.current && off) ask(true);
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
    words = off && asked && why ? why : short && !off ? say('Keep holding until it is full') : children;
  return (
    <button
      ref={el}
      type="button"
      className={`hold hold-it${red ? ' red' : ''}${held ? ' held' : ''}${off && out ? ' out' : ''}`}
      aria-disabled={off || undefined}
      {...on}
      onPointerDown={(e) => {
        if (off) ask(true);
        on.onPointerDown(e);
      }}
      onKeyDown={(e) => {
        if (off && e.key === 'Enter') ask(true);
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
