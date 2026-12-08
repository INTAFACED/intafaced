import { useCallback, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { holdInView } from '../../../shared/hold-in-view';
import type { VenueMarket } from '../../../features/trade/venue-api';
import type { TicketFill, TicketHandle } from './VenueTicket';
import type { FlattenHoldHandle } from './VenueFlatten';
import type { DeskKeys } from './desk-parts';

/**
 * The keys that bring the order ticket up on `market`'s desk: on a side, with a fill, on another market (moving the desk to
 * it first with `choose`), or to its first field; and the trading keys (DeskKeys), which only fill the ticket and open its
 * review, put focus on its size, or start and let go of the flatten hold. With `ordersWait` no ticket takes an order, so each key
 * that brings one up says why instead, in the ticket's own words: it brings the waiting ticket up and puts focus on its line
 * (`waitsWhy`).
 */
export function useTicketKeys(market: VenueMarket, choose: (symbol: string) => void, ordersWait = false) {
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const ticketRef = useRef<HTMLDivElement | null>(null);
  const openTicket = useRef<(() => void) | null>(null);
  const needTicket = () => flushSync(() => openTicket.current?.());
  const holdTicket = () => {
    if (ticketRef.current && !ticketRef.current.closest('[data-trading-keys]')) holdInView(ticketRef.current);
  };
  const waitsWhy = useRef<HTMLParagraphElement | null>(null);
  const sayTicketWaits = () => {
    needTicket();
    holdTicket();
    waitsWhy.current?.focus({ preventScroll: true });
  };
  const ticketHandle = useRef<TicketHandle | null>(null);
  const pendingTicket = useRef<((h: TicketHandle) => void) | null>(null);
  const takeTicket = useCallback((h: TicketHandle | null) => {
    ticketHandle.current = h;
    const pending = pendingTicket.current;
    if (!h || !pending) return;
    pendingTicket.current = null;
    pending(h);
  }, []);
  const toTicket = (s: 'buy' | 'sell', fill?: TicketFill) => {
    if (ordersWait) return sayTicketWaits();
    needTicket();
    setSide(s);
    if (fill) ticketHandle.current?.fill(s, fill);
    holdTicket();
  };
  const flattenHold = useRef<FlattenHoldHandle | null>(null);
  const keys: DeskKeys = {
    trade: (s, type, on) => {
      if (ordersWait) return sayTicketWaits();
      needTicket();
      setSide(s);
      if (on && on.symbol !== market.symbol) {
        pendingTicket.current = (h) => h.key(s, type);
        choose(on.symbol);
        holdTicket();
        return;
      }
      holdTicket();
      ticketHandle.current?.key(s, type);
    },
    focusSize: () => {
      if (ordersWait) return sayTicketWaits();
      needTicket();
      holdTicket();
      ticketHandle.current?.focusSize();
    },
    holdFlatten: (only) => flattenHold.current?.start(only ?? market.symbol),
    letGoFlatten: () => flattenHold.current?.stop(),
  };
  const toTicketOn = (shown: VenueMarket) => (s: 'buy' | 'sell', fill?: TicketFill) => {
    if (ordersWait || shown.symbol === market.symbol) return toTicket(s, fill);
    needTicket();
    pendingTicket.current = fill ? (h) => h.fill(s, fill) : null;
    setSide(s);
    choose(shown.symbol);
    holdTicket();
  };
  const toTicketField = () => {
    if (ordersWait) return sayTicketWaits();
    needTicket();
    holdTicket();
    ticketRef.current?.querySelector<HTMLElement>('input:not([disabled]), button:not([disabled])')?.focus({ preventScroll: true });
  };
  return { side, setSide, ticketRef, openTicket, takeTicket, flattenHold, keys, toTicketOn, toTicketField, waitsWhy };
}
