/**
 * One-click trading on perpetuals: off until the person switches it on, kept for the account that stands here, in this browser. While it is on, one press on
 * the ticket's key, on a row of the order book or on the key beside a price in the chart sends what `base/at-once-asks.ts` allows. Everything of that order
 * comes from the one ticket of its market, and stands beside the key before the press. Only the switch comes with the desk. What sends (`one-click-go.tsx`)
 * is fetched once it is on, and until then every order opens its review.
 */
import { useEffect, useRef, useSyncExternalStore, type ComponentProps, type MouseEvent } from 'react';
import type { Dec, Market } from '../../plug';
import { useAccountScope, useFeed, usePlug, useShelf, val } from './core';
import type { Ticket } from './one-click-go';
import type { Plan } from './parts/plan';

/** What was agreed to, with its largest order. Another meaning needs another yes, so it needs another name. */
export const AGREED = 'limit 10000 ticket book chart';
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
const useIt = () => useSyncExternalStore(watch, read, read);

export function useOneClick() {
  const p = usePlug(),
    scope = useAccountScope(),
    shelf = useShelf<string | null>('one-click', null),
    /** To whoever is signed in: not on somebody else's account, and not in a replay. */
    offered = scope !== null && p.mode !== 'watching' && p.replayAt === undefined && p.replayUntil === undefined;
  return { offered, on: val(useFeed(shelf)) === AGREED && offered, scope, shelf };
}

/** The ticket's own key. Its line keeps what the book and the chart send for its market. */
export function useOnePress(m: Market, t: Plan) {
  const p = usePlug(),
    { on: all } = useOneClick(),
    on = all && m.kind === 'perp',
    has = useIt(),
    it = on ? has : null,
    own = it?.orderOf(p, m, t, null),
    goes = own?.why === null,
    ticket = useRef<Ticket>(null);
  useEffect(() => {
    if (on) void bringOneClick();
  }, [on]);
  return {
    goes,
    label: goes && it!.named(own, m) + ' now',
    line: it && <it.TicketLine own={own!} m={m} t={t} ticket={ticket} />,
    warm: () => it!.warm(p, own!),
    click: (e: MouseEvent<HTMLButtonElement>) => goes && it!.pressKey(p, m, own, ticket.current, e),
  };
}
/** For the book: what a press on a row sends. `take` answers the press, and says no where the row only sets the price. */
export function useOneClickAt(m: Market) {
  const p = usePlug(),
    { on } = useOneClick(),
    it = useIt(),
    desk = on && it ? it.deskOf(p) : null;
  useSyncExternalStore(desk?.watch ?? watch, () => desk?.turn());
  const ticket = desk?.only(m.id);
  return {
    ticket,
    take: (price: Dec, e: { detail: number }) => !!ticket && it!.take(p, m, ticket, price, e),
    warm: (price: Dec) => ticket && it!.warm(p, ticket.at(price)),
  };
}
export type OneClickAt = ReturnType<typeof useOneClickAt>;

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
