import { formatAmount, parseAmount } from '../../../shared/money';
import type { VenueFill } from '../../../features/trade/venue-api';

/** One closed position in History (J-derivatives-01 #11): its realised result and fees, from its own fills on the venue. */
export interface ClosedPosition {
  readonly symbol: string;
  readonly closedAt: string;
  readonly realised: string;
  readonly venueFee: string;
  readonly builderFee: string;
}

interface Open {
  held: bigint;
  realised: bigint;
  venueFee: bigint;
  builderFee: bigint;
  closing: boolean;
  lastAt: string;
}

const flat = (): Open => ({ held: 0n, realised: 0n, venueFee: 0n, builderFee: 0n, closing: false, lastAt: '' });

/**
 * The closed positions the venue's fills record, newest first. Each market's fills are walked oldest first: a position
 * starts from flat and closes when its fills bring it back to flat, so a position still open, and the fees its opening
 * fills paid, never reach a closed row. A fill that turns the position over gives the closed one its closing part's share
 * of the fill's fees and its whole realised result; the rest of its fees open the new side. Closing fills whose opening
 * fell before the fills read form one row of their own, ended by the next opening fill.
 */
export function closedPositionsOf(fills: readonly VenueFill[]): ClosedPosition[] {
  const closed: ClosedPosition[] = [];
  const bySymbol = new Map<string, VenueFill[]>();
  for (const f of fills) bySymbol.set(f.symbol, [...(bySymbol.get(f.symbol) ?? []), f]);
  for (const [symbol, list] of bySymbol) {
    const sorted = [...list].sort((x, y) => Date.parse(x.filledAt) - Date.parse(y.filledAt));
    let open = flat();
    const close = (at: string) => {
      closed.push({
        symbol,
        closedAt: at,
        realised: formatAmount(open.realised),
        venueFee: formatAmount(open.venueFee),
        builderFee: formatAmount(open.builderFee),
      });
      open = flat();
    };
    for (const f of sorted) {
      const amount = parseAmount(f.amount);
      const move = f.side === 'buy' ? amount : -amount;
      const venueFee = parseAmount(f.venueFee);
      const builderFee = parseAmount(f.builderFee);
      const realised = f.realisedPnl === null ? 0n : parseAmount(f.realisedPnl);
      const size = open.held < 0n ? -open.held : open.held;
      const reduces = open.held !== 0n && open.held > 0n !== move > 0n;
      if (!reduces && f.realisedPnl !== null) {
        open.realised += realised;
        open.venueFee += venueFee;
        open.builderFee += builderFee;
        open.closing = true;
        open.lastAt = f.filledAt;
        continue;
      }
      if (!reduces) {
        if (open.closing) close(open.lastAt);
        open.held += move;
        open.venueFee += venueFee;
        open.builderFee += builderFee;
        continue;
      }
      open.realised += realised;
      if (amount <= size) {
        open.held += move;
        open.venueFee += venueFee;
        open.builderFee += builderFee;
        if (open.held === 0n) close(f.filledAt);
        continue;
      }
      const venueShare = (venueFee * size) / amount;
      const builderShare = (builderFee * size) / amount;
      open.venueFee += venueShare;
      open.builderFee += builderShare;
      close(f.filledAt);
      open.held = move > 0n ? amount - size : size - amount;
      open.venueFee = venueFee - venueShare;
      open.builderFee = builderFee - builderShare;
    }
    if (open.closing) close(open.lastAt);
  }
  return closed.sort((x, y) => Date.parse(y.closedAt) - Date.parse(x.closedAt));
}
