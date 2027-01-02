/**
 * One-click trading on the phone: off until the person switches it on here. While it is on, a small limit order goes at a hold on the order button, without
 * its review. A touch that slips sends nothing, because it has to stay for as long as on the review itself, and the book still only fills a price in.
 * What may go, and how, is the desk's (`one-click-send.ts`).
 */
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type JSX, type ReactNode } from 'react';
import { AT_ONCE_MOST } from '../../base/at-once.ts';
import type { Market } from '../../plug.ts';
import { tellPressed } from '../columns/landed.ts';
import { price as shown, usePlug, useShell } from '../desk/core.tsx';
import { AGREED_PHONE, useOneClick } from '../desk/one-click-on.ts';
import { deskOf, exitsOf, named, orderOf, press, toRead, upTo, warm, whyNot } from '../desk/one-click-send.ts';
import type { Plan } from '../desk/parts/plan.ts';
import { Hold } from '../glass/hold.tsx';
import { tick } from './touch.ts';

interface Holds {
  /** The button to hold, where the one to the review stands. Null: this order opens its review. */
  readonly button: ReactNode;
  /** In the line over the button: the price and the ends that go along, or why its review opens. */
  readonly line: ReactNode;
  /** The finger is down on it. */
  readonly begins: () => void;
}
/** Null: it is off. */
export function useHolds(m: Market, t: Plan): Holds | null {
  const p = usePlug(),
    { review } = useShell(),
    { on, offered, scope, shelf } = useOneClick(true),
    desk = deskOf(p),
    going = useSyncExternalStore(desk.watch, () => !!desk.said());
  if (!on || m.kind !== 'perp') return null;
  const own = orderOf(p, m, t, null, on);
  if (!own) return null;
  const begins = (): void => warm(p, own);
  if (own.why !== null) return { button: null, line: whyNot(own.why, on), begins };
  const d = own.draft,
    ends = exitsOf(own, m),
    hands = {
      review,
      scope,
      sounds: false,
      again: 'Hold again',
      now: () => {
        (shelf as { look?(): unknown }).look?.();
        const is = shelf.read();
        return offered && 'value' in is && is.value === AGREED_PHONE;
      },
      ended: () => tellPressed(null),
    },
    what = named(own, m);
  return {
    begins,
    line: (
      <>
        {own.crosses ? 'Fills now, up to' : 'At'} {shown(d.price, m)}
        {ends ? ` · ${ends}` : ''}
      </>
    ),
    button: (
      <div onPointerDownCapture={begins}>
        <Hold
          key={d.do === 'open' ? d.side : d.do}
          off={going}
          why="The last order is still on its way"
          thumb
          go={() => {
            (document.activeElement as HTMLElement | null)?.blur();
            navigator.vibrate?.(12);
            tellPressed(d);
            if (!press(p, m, own, hands, { detail: 1 })) {
              tellPressed(null);
              review(toRead(d));
            }
          }}
        >
          Hold to {what.charAt(0).toLowerCase() + what.slice(1)}
        </Hold>
      </div>
    ),
  };
}
/** The switch, and what it changes before it does. */
export function HoldSwitch({ m }: { m: Market }): JSX.Element | null {
  const { offered, on, shelf } = useOneClick(true),
    [asks, ask] = useState(false),
    card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (asks) card.current?.scrollIntoView?.({ block: 'nearest' });
  }, [asks]);
  if (!offered || m.kind !== 'perp') return null;
  return (
    <div className="p-once" ref={card}>
      <button
        type="button"
        role="switch"
        className="p-switch"
        aria-checked={!!on}
        onClick={() => {
          tick(6);
          if (on) shelf.set(null);
          else ask(!asks);
        }}
      >
        One-click trading
        <i aria-hidden />
      </button>
      {asks && !on ? (
        <>
          <p>
            Hold the order button to send a limit order up to {upTo({ market: false, most: AT_ONCE_MOST })} straight to the exchange,
            without a review. Price, stop loss and take profit show above the button. Every other order still opens a review.
          </p>
          <div>
            <button type="button" className="press" onClick={() => ask(false)}>
              Keep it off
            </button>
            <button
              type="button"
              className="press"
              onClick={() => {
                tick(6);
                shelf.set(AGREED_PHONE);
                ask(false);
              }}
            >
              Turn it on
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
