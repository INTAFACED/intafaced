import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueMarket, VenuePosition } from '../../venue-api';
import { calculateVenueMargin, type HeldInCalc } from './venue-calculator-logic';
import { openingShare, openingSize, type OpeningOrder } from './margin-short';

export interface TicketSummary {
  readonly value: string;
  readonly leverage: string | null;
  readonly margin: string | null;
  readonly liquidation: string | null;
  readonly liquidationMarginAlone: string | null;
  readonly liquidationOnAccount: string | null;
  readonly liquidationGap: 'leverage' | 'opens-nothing' | 'not-published' | 'unsigned' | 'none' | null;
  readonly fee: string | null;
  readonly feeRole: 'maker' | 'taker' | null;
  readonly venueFee: FeePart | null;
  readonly builderFee: FeePart | null;
}

export interface FeePart {
  readonly bps: string;
  readonly amount: string;
}

const BPS = 10_000n;

function upTo(value: bigint, step: bigint): bigint {
  return value > 0n ? ((value + step - 1n) / step) * step : (value / step) * step;
}

function partOf(notional: string, bps: string): FeePart | null {
  const n = amountOrNull(notional);
  const r = amountOrNull(bps);
  if (n === null || r === null) return null;
  const per = parseAmount('1') * BPS;
  return { bps, amount: formatAmount(upTo(n * r, per) / per) };
}

export function feeDrawn(amount: string): string {
  const [whole = '0', fraction = ''] = formatAmount(upTo(parseAmount(amount), parseAmount('0.0001'))).split('.');
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

export function ratePercent(bps: string): string {
  const [whole = '0', fraction = ''] = formatAmount(parseAmount(bps) / 100n).split('.');
  return `${whole}.${fraction.padEnd(3, '0')}`;
}

export interface BookTop {
  readonly bestBid: string | null;
  readonly bestAsk: string | null;
}

function amountOrNull(value: string): bigint | null {
  try {
    return parseAmount(value);
  } catch {
    return null;
  }
}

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
  crossAvailable?: string | null;
  market: Pick<VenueMarket, 'marginTiers' | 'maintenanceMarginRate' | 'maxLeverageBps' | 'makerFeeBps' | 'takerFeeBps'>;
  side: 'buy' | 'sell';
  type: 'limit' | 'market';
  book: BookTop | null;
  size: string;
  entry: string | null;
  position: Pick<VenuePosition, 'leverageBps' | 'marginMode'> | undefined;
  held: (HeldInCalc & Pick<VenuePosition, 'leverageBps' | 'marginMode'>) | undefined;
  reduceOnly: boolean;
  builderFeeBps: string | null;
}): TicketSummary | null {
  if (!input.entry) return null;
  const leverage = input.position ? String(input.position.leverageBps / 10_000) : null;
  const side = input.side === 'buy' ? 'long' : 'short';
  const feeRole = feeRoleOf(input.type, input.side, input.entry, input.book);
  const rate =
    feeRole === 'maker' ? input.market.makerFeeBps : feeRole === 'taker' ? input.market.takerFeeBps : ({ known: false } as const);
  const figures = (size: string, onAccount: { crossAvailable?: string; held?: HeldInCalc } = {}) =>
    calculateVenueMargin(
      { ...input.market, takerFeeBps: rate },
      { side, size, entryPrice: input.entry!, exitPrice: input.entry!, leverage: leverage ?? '1', ...onAccount },
      input.builderFeeBps,
    );
  const calc = figures(input.size);
  if (!calc) return null;
  const fee = calc.estimatedFees === null ? null : formatAmount(parseAmount(calc.estimatedFees) / 2n);
  const opening: OpeningOrder = { reduceOnly: input.reduceOnly, side: input.side, size: input.size, position: input.held };
  const opens = openingSize(opening);
  const opensWhole = opens !== null && opens === parseAmount(input.size.trim());
  const isolated = input.position?.marginMode === 'isolated';
  const added = input.held && input.held.side === side ? input.held : undefined;
  const unsigned =
    added !== undefined &&
    input.position !== undefined &&
    (isolated || added.marginMode === 'isolated') &&
    (added.marginMode !== input.position.marginMode || added.leverageBps !== input.position.leverageBps);
  const opened =
    !leverage || opens === null || opens === 0n || unsigned
      ? null
      : isolated && added
        ? (figures(input.size, { held: added })?.liquidationPrice ?? null)
        : opensWhole
          ? calc.liquidationPrice
          : (figures(formatAmount(opens))?.liquidationPrice ?? null);
  const neverLiquidated = isolated && opened !== null && parseAmount(opened) === 0n;
  const free = isolated ? null : (input.crossAvailable ?? null);
  const tiers = input.market.marginTiers;
  const accountCounts = tiers?.known === true && tiers.value.some((tier) => tier.maintenanceDeduction !== undefined);
  const onAccount =
    opened === null || opens === null || free === null || !accountCounts
      ? null
      : (figures(input.size, { crossAvailable: free, held: input.held })?.liquidationPrice ?? null);
  const venueFee = rate.known ? partOf(calc.notional, rate.value) : null;
  const builderFee = input.builderFeeBps === null ? null : partOf(calc.notional, input.builderFeeBps);
  return {
    value: calc.notional,
    leverage,
    margin: leverage ? openingShare(calc.initialMargin, opening) : null,
    liquidation: isolated && !neverLiquidated ? opened : null,
    liquidationMarginAlone: isolated ? null : opened,
    liquidationOnAccount: onAccount,
    liquidationGap: !leverage
      ? 'leverage'
      : opens === null || opens === 0n
        ? 'opens-nothing'
        : unsigned
          ? 'unsigned'
          : opened === null
            ? 'not-published'
            : neverLiquidated
              ? 'none'
              : null,
    fee,
    feeRole,
    venueFee,
    builderFee,
  };
}
