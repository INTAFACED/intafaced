/**
 * One-click trading on the phone: off until the person switches it on here. While it is on, a small limit order goes at a hold on the order button, without
 * its review. A touch that slips sends nothing, because it has to stay for as long as on the review itself, and the book still only fills a price in.
 * What may go, and how, is the desk's (`one-click-send.ts`).
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type JSX, type ReactNode } from 'react';
import { answersTo } from '../../base/answer-to.ts';
import { AT_ONCE_MOST } from '../../base/at-once.ts';
import { dollars } from '../../base/dollars.ts';
import type { Market, Plug } from '../../plug.ts';
import { plain } from '../columns/kit.tsx';
import { tellPressed } from '../columns/landed.ts';
import { useLeft } from '../columns/left.ts';
import { price as shown, useFeed, usePlug, useShell, val } from '../desk/core.tsx';
import { AGREED_PHONE, useOneClick } from '../desk/one-click-on.ts';
import { deskOf, exitsOf, named, orderOf, press, STAYS_MS, toRead, upTo, warm, whyNot } from '../desk/one-click-send.ts';
import type { Plan } from '../desk/parts/plan.ts';
import { toldOf } from '../desk/told.ts';
import { Hold } from '../glass/hold.tsx';
import { afterLift, useOpens } from './opens.ts';
import { tick } from './touch.ts';

/** Pages of Pro that stand open, by the app they belong to: whoever closed theirs hears the answer on a page of its own. */
const standing = new WeakMap<Plug, number>();
/** For the page as a whole, also while its form turns from long to short. */
export function useStanding(): void {
  const p = usePlug();
  useEffect(() => {
    standing.set(p, (standing.get(p) ?? 0) + 1);
    return () => {
      standing.set(p, standing.get(p)! - 1);
      const desk = deskOf(p);
      if (desk.said()?.is !== 'going') desk.say(null);
    };
  }, [p]);
}

interface Holds {
  /** The button to hold, where the one to the review stands. Null: this order opens its review. */
  readonly button: ReactNode;
  /** In the line over the button: the price and the ends that go along, or why its review opens. */
  readonly line: ReactNode;
  /** The finger is down on it. */
  readonly begins: () => void;
}
/** Null: it is off. */
export function useHolds(m: Market, t: Plan, at: number): Holds | null {
  const p = usePlug(),
    open = useOpens(),
    { review } = useShell(),
    { on, offered, scope, shelf } = useOneClick(true),
    desk = deskOf(p),
    going = useSyncExternalStore(desk.watch, () => desk.said()?.is === 'going');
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
      ended: (out: Parameters<NonNullable<Parameters<typeof press>[3]['ended']>>[0], words: string) => {
        tellPressed(null);
        if (!out || standing.get(p)) return;
        desk.say(null);
        afterLift(() => open({ k: 'done', draft: d, out, words }, at));
      },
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
/** What the last hold did, right over the button, and one press to take it back. */
export function HoldSaid(): JSX.Element | null {
  const p = usePlug(),
    desk = deskOf(p),
    { scope } = useOneClick(true),
    said = useSyncExternalStore(desk.watch, desk.said),
    told = val(useFeed(toldOf(p))),
    { hear } = useLeft(p),
    /** The answer that came after all: it stands here until it was read, and then the coin's page needn't tell it again. */
    answers = said?.scope === scope ? answersTo(said.waits, told) : undefined;
  useEffect(() => {
    if (!said || said.is === 'going' || said.is === 'no') return;
    const t = setTimeout(() => desk.said() === said && desk.say(null), said.is === 'placed' ? STAYS_MS : 5_000);
    return () => clearTimeout(t);
  }, [desk, said]);
  if (!said || said.scope !== scope) return null;
  return (
    <div className="p-said" role={said.is === 'no' ? 'alert' : 'status'} data-is={said.is}>
      <span>{answers ? plain(answers.map((one) => one.words).join(' ')) : dollars(said.words)}</span>
      {said.back ? (
        <button type="button" className="f-cut" onClick={said.back}>
          {said.is === 'no' ? 'Try again' : 'Take it back'}
        </button>
      ) : null}
      {said.is === 'going' ? null : (
        <button
          type="button"
          className="p-x"
          aria-label="Dismiss notification"
          onClick={() => {
            if (answers) hear(answers);
            desk.say(null);
          }}
        >
          ×
        </button>
      )}
    </div>
  );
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
