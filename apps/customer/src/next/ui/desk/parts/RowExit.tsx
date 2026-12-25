import { useEffect, useRef, type PointerEvent } from 'react';
import type { Draft, Plug, Position, Refused, Reviewed } from '../../../plug';
import { base, usePlug, useShell, val } from '../core';
import { steady } from './steady';

export type RowHold = { position: Position; share: '0.5' | '1'; signal: AbortSignal; cancel: () => void };

/** Short-lived read-only review pre-warmed on pointerdown, consumed once when Review opens via click or hold. */
const WARM_MS = 1_000;
const warmByPlug = new WeakMap<Plug, { key: string; at: number; promise: Promise<Reviewed | Refused> }>();
const warmKey = (d: Draft): string | null => (d.do === 'close' && d.kind === 'market' ? `${d.market}|${d.share}` : null);

export function takeWarmReview(p: Plug, draft: Draft): Promise<Reviewed | Refused> | null {
  const key = warmKey(draft),
    entry = key ? warmByPlug.get(p) : undefined;
  if (!entry || entry.key !== key || Date.now() - entry.at > WARM_MS) return null;
  warmByPlug.delete(p);
  return entry.promise;
}

/** A tap takes the ordinary route. Holding through the visible review can
 * confirm only that same reduction. Release anywhere disarms the gesture, and
 * time never does: a slow exchange has as long as the hand stays. */
export function RowExit({ position, share }: { position: Position; share: RowHold['share'] }) {
  const { review } = useShell(),
    p = usePlug(),
    end = useRef<(() => void) | null>(null);
  useEffect(() => () => end.current?.(), []);
  const draft = { do: 'close', kind: 'market', market: position.market, share } as const;
  function down(e: PointerEvent<HTMLButtonElement>) {
    if (!e.isPrimary || e.button !== 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || p.mode === 'watching') return;
    end.current?.();
    // The row has just slid under the hand: this is a tap at most, and its review says whose it is.
    if (!steady(e.currentTarget)) return;
    const element = e.currentTarget,
      doc = element.ownerDocument,
      win = doc.defaultView;
    if (!win || win !== window) return;
    if (doc.hidden || doc.querySelector('dialog[open],:popover-open,[role=menu]')) return;
    const bounds = element.getBoundingClientRect(),
      pointer = e.pointerId;
    const controller = new AbortController(),
      signal = controller.signal,
      options = { signal, capture: true };
    // Start the read-only review immediately so both a quick click and a 300 ms hold skip the initial wait. Not where it may answer with what became of an
    // earlier order: that is said only once, and a hand that leaves early wouldn't have seen it.
    const told = share === '1' ? undefined : p.told?.read(),
      tells = !!told && !!val(told)?.some((one) => one.reached && one.market === position.market);
    const entry = tells ? null : { key: `${position.market}|${share}`, at: Date.now(), promise: p.review(draft, 'lasts') };
    void entry?.promise.catch(() => {});
    if (entry) warmByPlug.set(p, entry);
    const dropWarm = () => {
      if (entry && warmByPlug.get(p) === entry) warmByPlug.delete(p);
    };
    const cancel = () => controller.abort();
    const abandon = () => {
      dropWarm();
      cancel();
    };
    end.current = abandon;
    win.addEventListener(
      'pointermove',
      (evt) => {
        if (
          evt.pointerId !== pointer ||
          evt.buttons !== 1 ||
          evt.clientX < bounds.left ||
          evt.clientX > bounds.right ||
          evt.clientY < bounds.top ||
          evt.clientY > bounds.bottom
        )
          abandon();
      },
      options,
    );
    win.addEventListener(
      'pointerout',
      (evt) => {
        if (!evt.relatedTarget) abandon();
      },
      options,
    );
    // Keep the warm review across a normal pointerup so the immediate onClick consumes it; any other interruption drops it.
    win.addEventListener('pointerup', cancel, options);
    for (const action of ['pointerdown', 'pointercancel', 'keydown', 'blur', 'wheel', 'resize', 'contextmenu', 'dragstart', 'offline'])
      win.addEventListener(action, abandon, { signal, capture: action !== 'blur' });
    doc.addEventListener('visibilitychange', abandon, options);
    // Only what carries this row: another list of the desk scrolls by itself when something new comes in.
    win.addEventListener('scroll', (evt) => evt.target instanceof Node && evt.target.contains(element) && abandon(), options);
    const timer = win.setTimeout(() => {
      if (!element.isConnected || doc.hidden || doc.querySelector('dialog[open],:popover-open,[role=menu]')) {
        abandon();
        return;
      }
      review(draft, { position, share, signal, cancel });
    }, 300);
    signal.addEventListener(
      'abort',
      () => {
        win.clearTimeout(timer);
        end.current = null;
      },
      { once: true },
    );
  }
  const half = share === '0.5';
  return (
    <button
      className={half ? undefined : 'dangerAction'}
      onPointerDown={down}
      title="Click to review · Hold to close"
      aria-label={half ? 'Close half of ' + base(position.market) : undefined}
      onClick={() => review(draft)}
    >
      {half ? 'Half' : 'Close'}
    </button>
  );
}
