import { formatAmount, parseAmount } from '../../../shared/money';
import type { VenueMarket, VenuePosition } from '../../../features/trade/venue-api';
import { calculateVenueMargin } from './venue-calculator-logic';
import { openingShare, openingSize, type OpeningOrder } from './margin-short';

// Desk A's ticket summary: what this order would be, before the venue's own review. Every figure comes from the
// calculator's exact formulas over the venue's published rules; a figure the desk cannot know yet is null, never guessed.

export interface TicketSummary {
  /** Size times the entry, in the quote asset. */
  readonly value: string;
  /** The account's leverage on this market, from its open position there or else the leverage it set; null until the venue reports one. */
  readonly leverage: string | null;
  /** The margin of the part of the order that opens or adds to a position (`openingShare`); zero for one that only closes. */
  readonly margin: string | null;
  /**
   * Isolated margin only: a cross position's liquidation depends on the whole account. That of the position the order
   * opens: none for an order that opens nothing, and for one that turns the position over, that of a new position of
   * the part past it, never one of the whole order.
   */
  readonly liquidation: string | null;
  /**
   * A cross position's liquidation if this order's own margin were all that backed it: the isolated formula over the
   * same figures, shown with that condition beside it, so the ticket never withholds the number. Null where
   * `liquidation` is known, and wherever `liquidationGap` names why there is none.
   */
  readonly liquidationMarginAlone: string | null;
  /**
   * Why no liquidation figure stands: the leverage is not read yet, the order opens no position, or the venue publishes
   * no maintenance rate for it. Null when one does.
   */
  readonly liquidationGap: 'leverage' | 'opens-nothing' | 'not-published' | null;
  /** The opening fee at the venue's rate for the role the order takes, plus our builder fee; null when that rate is not published. */
  readonly fee: string | null;
  /** Maker when the order would rest on the book, taker when it would trade at once; null until the book is read. */
  readonly feeRole: 'maker' | 'taker' | null;
}

/** The best price on each side of the venue's public book; null where that side is empty. */
export interface BookTop {
  readonly bestBid: string | null;
  readonly bestAsk: string | null;
}

/** A price as typed, half-typed ('60000.') or malformed ('1,5') is no price yet. */
function amountOrNull(value: string): bigint | null {
  try {
    return parseAmount(value);
  } catch {
    return null;
  }
}

/**
 * The role the venue charges an order as: a market order, or a limit that reaches the best price on the other side,
 * trades at once (taker); any other limit rests on the book (maker). Unknown until the book is read.
 */
function feeRoleOf(type: 'limit' | 'market', side: 'buy' | 'sell', price: string, book: BookTop | null): 'maker' | 'taker' | null {
  if (type === 'market') return 'taker';
  if (!book) return null;
  const opposite = side === 'buy' ? book.bestAsk : book.bestBid;
  if (opposite === null) return 'maker';
  const p = amountOrNull(price);
  const o = amountOrNull(opposite);
  if (p === null || o === null) return null;
  return (side === 'buy' ? p >= o : p <= o) ? 'taker' : 'maker';
}

export function ticketSummary(input: {
  market: Pick<VenueMarket, 'marginTiers' | 'maintenanceMarginRate' | 'maxLeverageBps' | 'makerFeeBps' | 'takerFeeBps'>;
  side: 'buy' | 'sell';
  type: 'limit' | 'market';
  /** The top of the venue's public book; null before it is read. */
  book: BookTop | null;
  size: string;
  entry: string | null;
  /** The open position on this market, or with none the leverage and margin mode the account set there. */
  position: Pick<VenuePosition, 'leverageBps' | 'marginMode'> | undefined;
  /** The position held on this market, if any: an order against it opens only the part past it. */
  held: Pick<VenuePosition, 'side' | 'size'> | undefined;
  reduceOnly: boolean;
  builderFeeBps: string | null;
}): TicketSummary | null {
  if (!input.entry) return null;
  const leverage = input.position ? String(input.position.leverageBps / 10_000) : null;
  const side = input.side === 'buy' ? 'long' : 'short';
  // Leverage 1 when unknown only to reach the notional; its margin and liquidation are then dropped, not shown.
  const feeRole = feeRoleOf(input.type, input.side, input.entry, input.book);
  const rate =
    feeRole === 'maker' ? input.market.makerFeeBps : feeRole === 'taker' ? input.market.takerFeeBps : ({ known: false } as const);
  const figures = (size: string) =>
    calculateVenueMargin(
      { ...input.market, takerFeeBps: rate },
      { side, size, entryPrice: input.entry!, exitPrice: input.entry!, leverage: leverage ?? '1' },
      input.builderFeeBps,
    );
  const calc = figures(input.size);
  if (!calc) return null;
  // Exit at the entry: the calculator's two fees are the same opening fee twice.
  const fee = calc.estimatedFees === null ? null : formatAmount(parseAmount(calc.estimatedFees) / 2n);
  const opening: OpeningOrder = { reduceOnly: input.reduceOnly, side: input.side, size: input.size, position: input.held };
  const opens = openingSize(opening);
  const opensWhole = opens !== null && opens === parseAmount(input.size.trim());
  const opened =
    !leverage || opens === null || opens === 0n
      ? null
      : opensWhole
        ? calc.liquidationPrice
        : (figures(formatAmount(opens))?.liquidationPrice ?? null);
  // The formula is isolated margin's; a cross position's liquidation rests on the whole account, so for one the figure
  // stands only with its condition: this order's margin alone behind it.
  const isolated = input.position?.marginMode === 'isolated';
  return {
    value: calc.notional,
    leverage,
    margin: leverage ? openingShare(calc.initialMargin, opening) : null,
    liquidation: isolated ? opened : null,
    liquidationMarginAlone: isolated ? null : opened,
    liquidationGap: !leverage ? 'leverage' : opens === null || opens === 0n ? 'opens-nothing' : opened === null ? 'not-published' : null,
    fee,
    feeRole,
  };
}
