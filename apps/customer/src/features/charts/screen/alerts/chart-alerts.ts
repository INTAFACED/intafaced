import type { PriceAlert } from '../../../notifications';
import type { AlertMarket } from '../../../notifications';

export const ALERTS_PAGE = '/notifications?view=alerts';

/** A line can be dragged to another price; an order that waits keeps the price its sentence says, so it has no line. */
const isOpenPriceAlert = (alert: Pick<PriceAlert, 'kind' | 'status' | 'wait'>): boolean =>
  alert.kind === 'price' && !alert.wait && (alert.status === 'active' || alert.status === 'stopped');

export const alertsOnVenueMarket = (alerts: readonly PriceAlert[], symbol: string, userId: string): PriceAlert[] =>
  alerts.filter(
    (alert) => alert.userId === userId && isOpenPriceAlert(alert) && alert.market?.kind === 'venue' && alert.market.symbol === symbol,
  );

export function alertsOnMarket(
  alerts: readonly PriceAlert[],
  markets: readonly AlertMarket[],
  symbol: string,
  userId: string | null,
): PriceAlert[] {
  const market = markets.find((row) => row.label === symbol);
  if (!market || !userId) return [];
  return alerts.filter((alert) => alert.userId === userId && isOpenPriceAlert(alert) && alert.marketId === market.id);
}

const HANDLE_HALF_PX = 12;
const HANDLE_CLEAR_PX = 4;

export function alertHandleHeight(y: number, pane: { top: number; height: number }, clearTop: number): number {
  const first = pane.top + clearTop + HANDLE_CLEAR_PX + HANDLE_HALF_PX;
  const last = pane.top + pane.height - HANDLE_HALF_PX;
  return Math.max(first, Math.min(y, last));
}

export interface TakenBox {
  start: number;
  end: number;
  top: number;
  bottom: number;
}

export function alertHandleStarts(
  handles: readonly { top: number; bottom: number; width: number }[],
  taken: readonly TakenBox[],
  first: number,
  gap: number,
): number[] {
  const boxes = [...taken];
  return handles.map((handle) => {
    let start = first;
    for (let moved = true; moved;) {
      moved = false;
      for (const box of boxes) {
        const sameHeight = box.top < handle.bottom && handle.top < box.bottom;
        const sameRun = box.start < start + handle.width && start < box.end;
        if (sameHeight && sameRun) {
          start = box.end + gap;
          moved = true;
        }
      }
    }
    boxes.push({ start, end: start + handle.width, top: handle.top, bottom: handle.bottom });
    return start;
  });
}
