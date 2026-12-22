import { sumDecimals, type VenueBalance, type VenueMarket, type VenuePosition } from '../../venue-api';
import { formatAmount, parseAmount } from '../../../../shared/money';
import { valuedAt } from '../desk/venue-desk';
import { priceStepOf } from '../perps/price-step';
import { openingSize } from './margin-short';
import { sizeFromRisk, type RiskFees, type RiskSize } from './risk-strip';
import type { ExitEntry } from './ticket-draft';
import { exitPriceOf, type ExitBasis } from './ticket-exits';
import { largestSize } from './ticket-size';
import { openingFeeBps, ticketSummary, type TicketSummary } from './ticket-summary';
import { sizeFromValue, sizingPrice, type ValueSize } from './value-size';
import { takenAssets } from './venue-risk-logic';

export interface Quotes {
  readonly bid: string | null;
  readonly ask: string | null;
}

interface Placed {
  readonly on: 'buy' | 'sell';
  readonly type: 'limit' | 'market';
  readonly at: string | null;
  readonly book?: Quotes | null;
}

export interface TicketWorld {
  readonly market: VenueMarket;
  readonly quotes: Quotes | null;
  readonly builderFeeBps: string | null;
  readonly feeUnread: boolean;
  readonly held: VenuePosition | undefined;
  readonly inUse: Pick<VenuePosition, 'leverageBps' | 'marginMode'> | undefined;
  readonly crossAvailable: string | null;
  readonly free: string | null;
  readonly reduceOnly: boolean;
}

export type TicketFigures = ReturnType<typeof ticketFigures>;

export function fillEstimate(side: 'buy' | 'sell', price: string | null, book: Quotes | null): string | null {
  if (price === null) return null;
  return side === 'buy' ? valuedAt('buy', price, book?.ask ?? null) : sizingPrice('market', 'sell', price, book?.bid ?? null);
}

function riskFees(market: VenueMarket, builderBps: string | null): RiskFees {
  const maker = market.makerFeeBps.known ? market.makerFeeBps.value : null;
  const taker = market.takerFeeBps.known ? market.takerFeeBps.value : null;
  const higher = maker === null || taker === null ? null : parseAmount(maker) > parseAmount(taker) ? maker : taker;
  return { venueInBps: higher, venueOutBps: taker, builderBps };
}

export function freeFor(market: VenueMarket, balances: readonly VenueBalance[] | null, asset = market.quoteAsset): string | null {
  const backing = asset === market.quoteAsset ? (market.marginBalance ?? null) : asset;
  if (balances === null || backing === null || !(takenAssets(market) ?? [market.quoteAsset]).includes(asset)) return null;
  const nothingHeld = !balances.some((row) => /[1-9]/.test(row.total));
  return balances.find((row) => row.asset === backing)?.free ?? (nothingHeld ? '0' : null);
}

export const openingCost = (figures: Pick<TicketSummary, 'margin' | 'fee'> | null): string | null =>
  figures?.margin != null && figures.fee !== null ? sumDecimals([figures.margin, figures.fee]) : null;

export function ticketFigures(world: TicketWorld) {
  const { market, quotes, builderFeeBps, feeUnread, held, inUse } = world;
  const topOf = (book: Quotes | null) => book && { bestBid: book.bid, bestAsk: book.ask };

  function exitBasis({ on, type, at, price, amount }: Placed & { price: string; amount: string }): ExitBasis {
    const opens = openingSize({ reduceOnly: false, side: on, size: amount, position: held });
    const withOurs = (bps: string | null) => (bps === null || feeUnread ? null : sumDecimals([bps, builderFeeBps ?? '0']));
    return {
      side: on,
      entry: at,
      size: opens === null ? '' : formatAmount(opens),
      entryFeeBps:
        at === null || feeUnread ? null : openingFeeBps(market, type, on, type === 'limit' ? price : at, topOf(quotes), builderFeeBps),
      exitFeeBps: withOurs(market.takerFeeBps.known ? market.takerFeeBps.value : null),
      stepAt: (near) => priceStepOf(market, near),
    };
  }

  function riskSized({
    on,
    type,
    at,
    price,
    book = quotes,
    risk,
    stop,
  }: Placed & { price: string; risk: string; stop: ExitEntry }): RiskSize {
    const fillAt = fillEstimate(on, at, book);
    const stopAt = exitPriceOf('stop_loss', stop, exitBasis({ on, type, at: fillAt, price, amount: '' }));
    return sizeFromRisk({
      risk,
      entry: at,
      fillAt,
      stop: stopAt.ok ? stopAt.price : '',
      mark: market.mark.known ? market.mark.value : null,
      lot: market.lotSize,
      stepAt: (near) => priceStepOf(market, near),
      side: on,
      fees: { ...riskFees(market, builderFeeBps), venueUnread: feeUnread },
      minNotional: market.minOrderNotional ?? null,
    });
  }

  const summary = ({ on, type, at, book = quotes, amount }: Placed & { amount: string }): TicketSummary | null =>
    ticketSummary({
      crossAvailable: world.crossAvailable,
      market,
      side: on,
      type,
      book: topOf(book),
      size: amount,
      entry: at,
      fillAt: fillEstimate(on, at, book),
      position: inUse,
      held,
      reduceOnly: world.reduceOnly,
      builderFeeBps,
    });

  const largest = ({ on, type, at, book = quotes }: Placed): string | null =>
    largestSize({
      free: world.free,
      price: at,
      leverage: inUse ? String(inUse.leverageBps / 10_000) : null,
      feeBps: at === null ? null : openingFeeBps(market, type, on, at, topOf(book), builderFeeBps),
      lot: market.lotSize,
      reduceOnly: world.reduceOnly,
      against: held && (held.side === 'long') !== (on === 'buy') ? held.size : null,
      costOf: (amount) => openingCost(summary({ on, type, at, book, amount })),
    });

  const sizeOfValue = ({ on, at, value, ask }: { on: 'buy' | 'sell'; at: string | null; value: string; ask: string | null }): ValueSize =>
    sizeFromValue({
      value,
      price: at,
      lot: market.lotSize,
      minNotional: world.reduceOnly ? null : (market.minOrderNotional ?? null),
      worthAt: valuedAt(on, at, ask),
    });

  return { exitBasis, riskSized, summary, largest, sizeOfValue };
}
