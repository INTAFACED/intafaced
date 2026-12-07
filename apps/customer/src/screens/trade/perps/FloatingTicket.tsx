import { Button } from '@intafaced/ui/lit';
import { useRef, useState } from 'react';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { displayAmount } from '../../../shared/money';
import { perpsCopy } from './copy';
import { CloseKey, OverlayIcon } from './overlay-parts';
import { useLeaving } from './leaving';
import { usePopover } from './popover';

/** Where the ticket floats in the desk's room, from its start and its top, in the window's pixels. */
type Spot = { start: number; top: number };

const MARGIN = 8;

/** The width the desk's panels stack under, as its stylesheets' `room` container has it. */
const STACKED_BELOW = 1024;

const startOf = (room: HTMLElement, box: DOMRect) => {
  const at = room.getBoundingClientRect();
  return getComputedStyle(room).direction === 'rtl' ? at.right - box.right : box.left - at.left;
};

/** Over the chart's start edge, under its head, as the redesign opens it. */
function firstSpot(room: HTMLElement): Spot {
  const chart = room.querySelector('[data-type="chart"]')?.getBoundingClientRect();
  if (!chart) return { start: MARGIN, top: MARGIN };
  return { start: Math.max(MARGIN, startOf(room, chart) - 11), top: Math.max(0, chart.top - room.getBoundingClientRect().top + 71) };
}

const inWindow = (el: Element | null | undefined) => {
  const box = el?.getBoundingClientRect();
  return box !== undefined && box.bottom >= 0 && box.top <= window.innerHeight - 80;
};

/**
 * Whether an order opens the ticket over the desk, and where. It does when the layout has no Order panel or that panel is
 * outside the window; on a phone the stylesheet places it, along the window's foot.
 */
export function useFloatingTicket(room: React.RefObject<HTMLDivElement | null>, panel: string | undefined) {
  const [spot, setSpot] = useState<Spot | null>(null);
  const [open, setOpen] = useState(false);
  const { id, key } = usePopover(open, () => setOpen(false));
  const leave = useLeaving(open || null, focusOnOpen);
  const opener = useRef<HTMLElement | null>(null);
  const show = () => {
    const el = room.current;
    if (open || !el) return;
    if (panel && inWindow(el.querySelector(`[data-panel="${CSS.escape(panel)}"]`))) return;
    const now = document.activeElement;
    key.current = now instanceof HTMLButtonElement ? now : null;
    opener.current = now instanceof HTMLElement && now !== document.body ? now : null;
    setSpot(spot ?? firstSpot(el));
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
  };
  return { id, open, drawn: leave.shown !== null, leave, spot, setSpot, show, close };
}

/**
 * The order ticket over the desk: moved by its top, closed by its key, Escape or a press outside. It holds the panel's own
 * box, so a typed order survives. It shows the order alone, as the redesign's (S13): the wallet, the trading session,
 * margin and leverage and the venue's balances the docked panel shows under the order fold under one key at its foot
 * (issue 14362), drawn only when the box has them (ticket.css).
 */
export function FloatingTicket({
  float,
  room,
  market,
  box,
}: {
  float: ReturnType<typeof useFloatingTicket>;
  room: React.RefObject<HTMLDivElement | null>;
  market: VenueMarket;
  box: HTMLDivElement;
}) {
  const { t } = perpsCopy.useCopy();
  const [held, setHeld] = useState<Spot | null>(null);
  const [more, setMore] = useState(false);
  if (!float.drawn || !float.spot) return null;
  const price = market.mark.known ? displayAmount(market.mark.value) : null;
  return (
    <div
      id={float.id}
      className="lo-panel lo-menu lo-ticket"
      role="dialog"
      aria-label={t('Order ticket', { symbol: market.symbol })}
      data-trading-keys=""
      data-testid="perps-floating-ticket"
      tabIndex={-1}
      data-more={more ? 'open' : undefined}
      ref={float.leave.ref}
      {...float.leave.marks}
      style={{ insetInlineStart: float.spot.start, insetBlockStart: float.spot.top, ['--pdt-top' as string]: `${float.spot.top}px` }}
    >
      <div
        className="lo-ticket-top"
        onPointerDown={(e) => {
          const ticket = e.currentTarget.parentElement;
          if (e.button !== 0 || !ticket || !room.current || (e.target as Element).closest('button')) return;
          if (room.current.clientWidth < STACKED_BELOW) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          const at = ticket.getBoundingClientRect();
          setHeld({ start: e.clientX - at.left, top: e.clientY - at.top });
        }}
        onPointerMove={(e) => {
          const ticket = e.currentTarget.parentElement;
          if (!held || !ticket || !room.current) return;
          const at = ticket.getBoundingClientRect();
          const area = room.current.getBoundingClientRect();
          const left = clamp(e.clientX - held.start, MARGIN, window.innerWidth - at.width - MARGIN);
          const top = clamp(e.clientY - held.top, MARGIN, window.innerHeight - MARGIN - 40);
          float.setSpot({ start: startOf(room.current, new DOMRect(left, top, at.width, at.height)), top: top - area.top });
        }}
        onPointerUp={() => setHeld(null)}
        onPointerCancel={() => setHeld(null)}
      >
        <OverlayIcon name="drag" className="lo-drag" />
        <CloseKey label={t('Close order ticket')} onClick={float.close} />
      </div>
      <h2 className="lo-ticket-title">
        <span className="lo-ticket-sym">{market.symbol}</span>
        {price ? <span className="lt-num">{price}</span> : null}
      </h2>
      <div className="lo-ticket-fields" ref={(el) => void (el && box.parentNode !== el && el.replaceChildren(box))} />
      <Button
        tone="bare"
        className="lo-ticket-more"
        aria-expanded={more}
        onClick={() => setMore(!more)}
        data-testid="perps-floating-ticket-more"
      >
        {t('Ticket more')}
      </Button>
    </div>
  );
}

const clamp = (value: number, least: number, most: number) => Math.max(least, Math.min(value, Math.max(least, most)));

/** The keyboard goes in as it opens, unless a field in it takes it. */
function focusOnOpen(el: HTMLElement | null) {
  el?.focus({ preventScroll: true });
}
