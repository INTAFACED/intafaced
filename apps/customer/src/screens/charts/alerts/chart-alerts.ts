/**
 * Which alerts the chart draws (J-charts-desk-09 #5): the person's own open price alerts (active or stopped) on the market
 * the chart shows. An alert's market is matched by the listing's own id behind the chart's symbol, never by its spelling.
 */
import type { PriceAlert } from '../../notifications/notify-api';
import type { AlertMarket } from '../../notifications/use-alerts';

export const ALERTS_PAGE = '/notifications?view=alerts';

/** The market an alert watches: the venue's own symbol (`BTC-PERP`), or one of our markets by its id. */
export const alertSymbolOf = (alert: Pick<PriceAlert, 'market' | 'marketId'>): string =>
  alert.market?.kind === 'venue' ? alert.market.symbol : alert.marketId;

/** Set and not yet fired: what a chart draws and the alerts panel lists. */
export const isOpenPriceAlert = (alert: Pick<PriceAlert, 'kind' | 'status'>): boolean =>
  alert.kind === 'price' && (alert.status === 'active' || alert.status === 'stopped');

/** The person's open price alerts on a market the venue lists, named by the venue's symbol. */
export const alertsOnVenueMarket = (alerts: readonly PriceAlert[], symbol: string, userId: string): PriceAlert[] =>
  alerts.filter(
    (alert) => alert.userId === userId && alert.kind === 'price' && alert.status === 'stopped' && alert.market?.kind === 'venue' && alert.market.symbol === symbol,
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

/** A label already on the chart, in pixels from the overlay's inline start and top. */
export interface TakenBox {
  start: number;
  end: number;
  top: number;
  bottom: number;
}

/**
 * Where each alert handle starts along the line, from the overlay's inline start: at `first`, or just past the
 * end of every label it would otherwise cover at its height (an order's handle, the preview, another alert). Handles are
 * placed in order, each taking its room before the next, so two alerts close together sit side by side, never stacked.
 */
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
