/**
 * One-click trading on perpetuals: off until the person switches it on, kept for the account that stands here, in this browser. While it is on, one press on
 * the ticket's key, on a row of the order book or on the key beside a price in the chart sends what `base/at-once-asks.ts` allows. Everything of that order
 * comes from the one ticket of its market, and stands beside the key before the press. Only the switch comes with the desk. What sends (`one-click-go.tsx`)
 * is fetched once it is on, and until then every order opens its review.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ComponentProps, type MouseEvent } from 'react';
import type { Stored } from '../../base/kept';
import type { Dec, Market } from '../../plug';
import { useAccountScope, usePlug, useShelf, useShell, useStored } from './core';
import { useTicketOptions } from './parts/Preferences';
import type { Plan } from './parts/plan';

/** What was agreed to, with its amount. Other words need another yes, so they need another name. */
export const AGREED = 'sends limit orders up to $10,000 on perpetuals without a review, from the ticket, the book and the chart';
/** The key said "Review" until this long ago: a press that was on its way then was meant for the review. */
const READ_MS = 400;
const AGAIN_MS = 5_000;

export type Go = typeof import('./one-click-go');
let go: Go | null = null,
  coming: Promise<void> | null = null;
const heard = new Set<() => void>(),
  watch = (run: () => void) => (heard.add(run), () => void heard.delete(run)),
  read = () => go;
/** Brings what sends. Files that didn't come are asked for again, and until they are here every order opens its review. */
export const bringOneClick = (): Promise<void> =>
  (coming ??= import('./one-click-go').then(
    (it) => {
      go = it;
      heard.forEach((run) => run());
    },
    () => void setTimeout(() => ((coming = null), void bringOneClick()), AGAIN_MS),
  ));
function useGo(on: boolean): Go | null {
  useEffect(() => {
    if (on) void bringOneClick();
  }, [on]);
  return useSyncExternalStore(watch, read, read);
}

export function useOneClick() {
  const p = usePlug(),
    scope = useAccountScope(),
    { tell } = useShell(),
    shelf = useShelf<string | null>('one-click', null) as Stored<string | null> & { look?(): unknown },
    [kept] = useStored<string | null>('one-click', null),
    offered = scope !== null && p.mode !== 'watching' && p.replayAt === undefined && p.replayUntil === undefined;
  return {
    /** To whoever is signed in: not on somebody else's account, and not in a replay. */
    offered,
    on: offered && kept === AGREED,
    /** As it stands now, also when another tab of this browser has changed it. */
    now: useCallback(() => {
      shelf.look?.();
      const is = shelf.read();
      return offered && 'value' in is && is.value === AGREED;
    }, [shelf, offered]),
    /** It asks first (`OneClickAsk`). */
    agree: () => shelf.set(AGREED),
    off() {
      shelf.set(null);
      tell('One-click trading is off. Every order opens its review.', true);
    },
  };
}
export function useHandsHere() {
  const { review } = useShell(),
    { now } = useOneClick(),
    scope = useAccountScope(),
    [{ sounds }] = useTicketOptions();
  return { review, now, scope, sounds };
}
export type Hands = ReturnType<typeof useHandsHere>;

/** The ticket's own key, and what the book and the chart send for its market. */
export function useOnePress(m: Market, t: Plan) {
  const p = usePlug(),
    { on: all, off } = useOneClick(),
    on = all && m.kind === 'perp',
    has = useGo(on),
    it = on ? has : null,
    hands = useHandsHere(),
    desk = it?.deskOf(p),
    own = it?.orderOf(p, m, t, null) ?? null,
    goes = !!own && own.why === null,
    now = it && { at: (price: Dec | null) => it.orderOf(p, m, t, price), waits: it.waitsFor(t) },
    stands = useRef(now);
  stands.current = now;
  useLayoutEffect(() => desk?.stands(m.id, stands), [desk, m.id]);
  const key = JSON.stringify([own?.draft, own?.why, now?.waits]);
  // The book and the chart say what this ticket would send.
  useEffect(() => desk?.tell(), [desk, key]);
  /** When the key turned to sending by itself, by a price or an answer and not by a hand in the ticket. */
  const byHand = JSON.stringify([t.sizeText, t.unit, t.kind, t.side, t.protect, t.lasts, t.lev, t.mode, !!t.selected]),
    last = useRef({ goes, byHand }),
    turned = useRef(0);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { goes, byHand };
    if (goes && !was.goes) turned.current = was.byHand === byHand ? Date.now() : 0;
  }, [goes, byHand]);
  return {
    goes,
    label: goes ? it!.named(own, m) + ' now' : '',
    line: it && <it.TicketLine own={own} waits={now!.waits} m={m} off={off} />,
    warm: () => void (goes && it!.warm(p, own)),
    /** Only a press on the key itself. Enter in one of the fields clicks this button too, and opens the review as always. */
    click(e: MouseEvent<HTMLButtonElement>) {
      if (!goes || (e.detail === 0 && e.currentTarget.ownerDocument.activeElement !== e.currentTarget)) return;
      if (Date.now() - turned.current < READ_MS) return;
      if (it!.press(p, m, own, hands, e)) e.preventDefault();
    },
  };
}
/** For the book: what a press on a row sends. `take` answers the press, and says no where the row only sets the price. */
export function useOneClickAt(m: Market) {
  const p = usePlug(),
    { on } = useOneClick(),
    hands = useHandsHere(),
    it = useSyncExternalStore(watch, read, read),
    desk = on && it ? it.deskOf(p) : null;
  useSyncExternalStore(desk?.watch ?? watch, () => desk?.turn());
  const one = desk?.only(m.id) ?? null;
  return {
    ticket: one,
    take: (price: Dec, e: { detail: number }): boolean => !!one && it!.take(p, m, one, price, hands, e),
    warm: (price: Dec) => void (one && it!.warm(p, one.at(price))),
  };
}
export type OneClickAt = ReturnType<typeof useOneClickAt>;

const useIt = () => useSyncExternalStore(watch, read, read);
export function OneClickBook(props: ComponentProps<Go['BookLine']>) {
  const it = useIt();
  return it && <it.BookLine {...props} />;
}
export function OneClickHere(props: ComponentProps<Go['ChartKey']>) {
  const it = useIt();
  return it && <it.ChartKey {...props} />;
}
export function OneClickSaid() {
  const it = useIt();
  return it && <it.Said />;
}
