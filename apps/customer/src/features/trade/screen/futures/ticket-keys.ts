import { useCallback, useRef } from 'react';
import { flushSync } from 'react-dom';
import { askDesk } from '../../../../shared/desk-ask';
import { holdInView } from '../../../../shared/hold-in-view';
import type { VenueMarket } from '../../venue-api';
import type { TicketFill, TicketHandle } from './VenueTicket';
import type { FlattenHoldHandle } from './VenueFlatten';
import type { DeskKeys } from './desk-parts';
import { useMarketSides } from './ticket-draft';

export function useTicketKeys(market: VenueMarket, choose: (symbol: string) => void, owner: string | null, ordersWait = false) {
  const [sideOn, setSideOn] = useMarketSides();
  const side = sideOn(market.symbol);
  const setSide = (next: 'buy' | 'sell') => setSideOn(market.symbol, next);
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
  const pendingTicket = useRef<{ symbol: string; run: (h: TicketHandle) => void } | null>(null);
  const shownMarket = useRef(market.symbol);
  shownMarket.current = market.symbol;
  const takeTicket = useCallback((h: TicketHandle | null) => {
    ticketHandle.current = h;
    const pending = pendingTicket.current;
    if (!h || !pending) return;
    pendingTicket.current = null;
    if (pending.symbol === shownMarket.current) pending.run(h);
  }, []);
  const toTicket = (s: 'buy' | 'sell', fill?: TicketFill): boolean => {
    if (ordersWait) {
      sayTicketWaits();
      return false;
    }
    needTicket();
    setSide(s);
    if (fill && ticketHandle.current) ticketHandle.current.fill(s, fill);
    else if (fill) pendingTicket.current = { symbol: market.symbol, run: (h) => h.fill(s, fill) };
    holdTicket();
    return true;
  };
  const flattenHold = useRef<FlattenHoldHandle | null>(null);
  const forOwner =
    (act: (symbol: string) => void) =>
    (only = market.symbol) => {
      if (owner) return act(only);
      if (ordersWait) return sayTicketWaits();
      needTicket();
      holdTicket();
      ticketHandle.current?.sayMissing?.();
    };
  const keys: DeskKeys = {
    trade: (s, type, on) => {
      if (ordersWait) return sayTicketWaits();
      needTicket();
      setSideOn((on ?? market).symbol, s);
      if (on && on.symbol !== market.symbol) {
        pendingTicket.current = { symbol: on.symbol, run: (h) => h.key(s, type) };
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
    sizeKey: (at) => {
      if (ordersWait) return sayTicketWaits();
      needTicket();
      holdTicket();
      ticketHandle.current?.sizeKey(at);
    },
    holdFlatten: forOwner((symbol) => flattenHold.current?.start(symbol)),
    letGoFlatten: () => flattenHold.current?.stop(),
    closePosition: forOwner((symbol) => void askDesk({ kind: 'close', symbol, percent: 100 })),
    cancelOrders: forOwner((symbol) => void askDesk({ kind: 'cancel', symbol })),
  };
  const toTicketOn =
    (shown: VenueMarket) =>
    (s: 'buy' | 'sell', fill?: TicketFill): boolean => {
      if (ordersWait || shown.symbol === market.symbol) return toTicket(s, fill);
      needTicket();
      pendingTicket.current = fill ? { symbol: shown.symbol, run: (h) => h.fill(s, fill) } : null;
      setSideOn(shown.symbol, s);
      choose(shown.symbol);
      holdTicket();
      return true;
    };
  const reviewTicket = () => {
    if (ordersWait) return sayTicketWaits();
    needTicket();
    if (ticketHandle.current) ticketHandle.current.review?.();
    else pendingTicket.current = { symbol: market.symbol, run: (h) => h.review?.() };
    holdTicket();
  };
  const toTicketField = () => {
    if (ordersWait) return sayTicketWaits();
    needTicket();
    holdTicket();
    ticketRef.current?.querySelector<HTMLElement>('input:not([disabled]), button:not([disabled])')?.focus({ preventScroll: true });
  };
  return { side, setSide, ticketRef, openTicket, takeTicket, flattenHold, keys, toTicketOn, reviewTicket, toTicketField, waitsWhy };
}
