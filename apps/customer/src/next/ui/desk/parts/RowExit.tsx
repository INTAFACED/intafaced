import { useEffect, useRef, type PointerEvent } from 'react';
import type { Draft, Plug, Position, Refused, Reviewed } from '../../../plug';
import { base, usePlug, useShell, val } from '../core';
import { restingEntries, sameCloseAllOrders, sameOpenPositions } from '../protection';
import { steady } from './steady';

type Row = { kind?: 'close'; position: Position; share: '0.5' | '1' };
type Exit = Row | { kind: 'close all'; positions: readonly Position[] };
type HoldTarget = Row | { kind: 'close all'; positions: readonly Position[]; resting: ReadonlySet<string> };
export type RowHold = HoldTarget & { signal: AbortSignal; cancel: () => void };

function snapshot(p: Plug, target: Exit): HoldTarget | undefined {
  if (target.kind !== 'close all') return target;
  const orders = p.orders.read();
  if (orders.is !== 'known') return;
  return { ...target, resting: restingEntries(target.positions, orders.value) };
}

/** Short-lived read-only review pre-warmed on pointerdown, consumed once when Review opens via click or hold. */
const WARM_MS = 1_000;
const warmByPlug = new WeakMap<Plug, { key: string; at: number; promise: Promise<Reviewed | Refused> }>();
function warmKey(d: Draft): string | null {
  if (d.do === 'close all' && !d.only && !d.except) return 'close all';
  return d.do === 'close' && d.kind === 'market' ? `${d.market}|${d.share}` : null;
}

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
function useExit(target: Exit) {
  const { review } = useShell(),
    p = usePlug(),
    end = useRef<(() => void) | null>(null);
  useEffect(() => () => end.current?.(), []);
  const draft: Draft =
    target.kind === 'close all'
      ? { do: 'close all' }
      : { do: 'close', kind: 'market', market: target.position.market, share: target.share };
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
      pointer = e.pointerId,
      start = snapshot(p, target);
    let x = e.clientX,
      y = e.clientY;
    const inside = (box: DOMRect) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    const controller = new AbortController(),
      signal = controller.signal,
      options = { signal, capture: true };
    // Start the read-only review immediately so both a quick click and a 300 ms hold skip the initial wait. Not where it may answer with what became of an
    // earlier order: that is said only once, and a hand that leaves early wouldn't have seen it.
    const told = draft.do === 'close' && draft.share === '0.5' ? p.told?.read() : undefined,
      tells = !!told && draft.do === 'close' && val(told)?.some((one) => one.reached && one.market === draft.market);
    const key = !tells && warmKey(draft);
    const entry = key ? { key, at: Date.now(), promise: p.review(draft, 'lasts') } : null;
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
        x = evt.clientX;
        y = evt.clientY;
        if (
          evt.pointerId !== pointer ||
          evt.buttons !== 1 ||
          !inside(bounds) ||
          (target.kind === 'close all' && !inside(element.getBoundingClientRect()))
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
    // A row ignores other lists that scroll by themselves. Close all stops on any scroll.
    win.addEventListener(
      'scroll',
      (evt) => {
        if (target.kind === 'close all' || (evt.target instanceof Node && evt.target.contains(element))) abandon();
      },
      options,
    );
    let opened = false,
      armed = !!start;
    const timer = win.setTimeout(() => {
      if (!element.isConnected || doc.hidden || doc.querySelector('dialog[open],:popover-open,[role=menu]')) {
        abandon();
        return;
      }
      opened = true;
      // When the account needs a closer look the press still opens the ordinary review.
      if (!armed || !start) {
        cancel();
        review(draft);
        return;
      }
      review(draft, { ...start, signal, cancel });
    }, 300);
    signal.addEventListener(
      'abort',
      () => {
        win.clearTimeout(timer);
        end.current = null;
      },
      { once: true },
    );
    if (start?.kind === 'close all') {
      // A change that comes and goes before the exchange answers still ends this hold.
      const check = () => {
        const positions = p.positions.read();
        if (
          positions.is === 'known' &&
          sameOpenPositions(start.positions, positions.value) &&
          sameCloseAllOrders(start, p.orders.read(), p.holds.read())
        )
          return;
        armed = false;
        if (opened) abandon();
      };
      // A layout shift can move the button without a pointermove.
      const track = () => {
        if (!inside(element.getBoundingClientRect())) abandon();
        else if (armed) frame = win.requestAnimationFrame(track);
      };
      let frame = win.requestAnimationFrame(track);
      const stopPositions = p.positions.watch(check),
        stopOrders = p.orders.watch(check),
        stopHolds = p.holds.watch(check);
      signal.addEventListener(
        'abort',
        () => {
          win.cancelAnimationFrame(frame);
          stopPositions();
          stopOrders();
          stopHolds();
        },
        { once: true },
      );
      check();
    }
  }
  return { onPointerDown: down, onClick: () => review(draft) };
}

export function RowExit({ position, share }: Row) {
  const half = share === '0.5';
  const handlers = useExit({ position, share });
  return (
    <button
      className={half ? undefined : 'dangerAction'}
      {...handlers}
      title="Click to review · Hold to close"
      aria-label={half ? 'Close half of ' + base(position.market) : undefined}
    >
      {half ? 'Half' : 'Close'}
    </button>
  );
}

// Cancel all always needs a separate confirmation because it can remove stops.
export function CloseAllExit({ positions }: { positions: readonly Position[] }) {
  const handlers = useExit({ kind: 'close all', positions });
  return (
    <button className="dangerAction" {...handlers} title="Click to review · Hold to close all">
      Close all
    </button>
  );
}
