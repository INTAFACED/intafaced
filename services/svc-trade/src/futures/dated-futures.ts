import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { TradeError, type Market } from '../spot/types.js';

export type FuturesContractStyle = 'perpetual' | 'dated';

const DATED_FUTURES_EXPIRY_REQUIRED = 'trade.dated_futures_expiry_required' as const;

const DATED_FUTURES_TERMS_INCOMPLETE = 'trade.dated_futures_terms_incomplete' as const;

export const DATED_FUTURES_FIXING_UNCONFIGURED = 'trade.dated_futures_fixing_unconfigured' as const;

export const DATED_FUTURES_SETTLEMENT_PRICE_UNSET = 'trade.dated_futures_settlement_price_unset' as const;

export const DATED_FUTURES_EXPIRED = 'trade.dated_futures_expired' as const;

const DATED_FUTURES_PAPER_FIXING_STAMP = 'paper' as const;

export interface DatedFuturesListingTerms {
  readonly style: FuturesContractStyle;
  readonly expiryAt: Date | null;
  readonly settlementFixing: string | null;
}

export interface ResolveDatedFuturesListingInput {
  readonly kind: Market['kind'];
  readonly futuresContractStyle?: FuturesContractStyle | null;
  readonly expiryAt?: Date | null;
  readonly settlementFixingConfigured: string;
  readonly paper?: boolean;
}

function hasValidExpiry(value: Date | null | undefined): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

export function resolveDatedFuturesListing(input: ResolveDatedFuturesListingInput): DatedFuturesListingTerms | null {
  const hasExpiry = hasValidExpiry(input.expiryAt);
  const styleIn = input.futuresContractStyle ?? null;
  const hasDatedHint = styleIn === 'dated' || hasExpiry;

  if (input.kind !== 'futures') {
    if (hasDatedHint) {
      throw new TradeError(
        'dated futures terms are only valid when kind is futures — refuse half-shaped listings',
        DATED_FUTURES_TERMS_INCOMPLETE,
      );
    }
    return null;
  }

  if (styleIn != null && styleIn !== 'perpetual' && styleIn !== 'dated') {
    throw new TradeError(
      'futures listing requires futuresContractStyle perpetual|dated — half-listed dated futures are refused',
      DATED_FUTURES_TERMS_INCOMPLETE,
    );
  }

  const style: FuturesContractStyle = styleIn === 'dated' ? 'dated' : 'perpetual';

  if (style === 'perpetual') {
    if (hasExpiry) {
      throw new TradeError(
        'perpetual futures cannot carry an expiry — dated products must set futuresContractStyle=dated; refuse half-shaped listings',
        DATED_FUTURES_TERMS_INCOMPLETE,
      );
    }
    return { style: 'perpetual', expiryAt: null, settlementFixing: null };
  }

  const paper = input.paper === true;
  const fixing = paper
    ? input.settlementFixingConfigured.trim() || DATED_FUTURES_PAPER_FIXING_STAMP
    : input.settlementFixingConfigured.trim();
  if (fixing.length === 0) {
    throw new TradeError(
      'dated futures cannot be listed until settlement fixing is configured (TRADE_FUTURES_SETTLEMENT_FIXING empty) — PX-S07-O03 is owner law; empty means refuse, never invent last trade as settlement',
      DATED_FUTURES_FIXING_UNCONFIGURED,
    );
  }

  if (!hasExpiry) {
    throw new TradeError(
      'dated futures listing requires a valid expiryAt — a contract without expiry must not behave as a perp',
      DATED_FUTURES_EXPIRY_REQUIRED,
    );
  }

  return { style: 'dated', expiryAt: input.expiryAt, settlementFixing: fixing };
}

export function datedFuturesStyleOf(market: Pick<Market, 'kind' | 'futuresContractStyle'>): FuturesContractStyle | null {
  if (market.kind !== 'futures') return null;
  return market.futuresContractStyle === 'dated' ? 'dated' : 'perpetual';
}

export function assertDatedFuturesTradable(
  market: Pick<Market, 'kind' | 'symbol' | 'futuresContractStyle' | 'futuresExpiryAt' | 'futuresSettlementFixing'>,
  options: { readonly now?: Date } = {},
): void {
  const style = datedFuturesStyleOf(market);
  if (style !== 'dated') return;

  if (!hasValidExpiry(market.futuresExpiryAt ?? null)) {
    throw new TradeError(
      `${market.symbol} is a dated futures market without expiry — refuse rather than trade it as a perp`,
      DATED_FUTURES_EXPIRY_REQUIRED,
    );
  }
  const fixing = (market.futuresSettlementFixing ?? '').trim();
  if (fixing.length === 0) {
    throw new TradeError(
      `${market.symbol} is a dated futures market and settlement fixing is unpublished (TRADE_FUTURES_SETTLEMENT_FIXING empty) — refuse rather than invent last trade as settlement`,
      DATED_FUTURES_FIXING_UNCONFIGURED,
    );
  }
  const now = options.now;
  if (now != null && now.getTime() >= market.futuresExpiryAt!.getTime()) {
    throw new TradeError(
      `${market.symbol} dated futures expiry ${market.futuresExpiryAt!.toISOString()} has passed — not a perpetual`,
      DATED_FUTURES_EXPIRED,
    );
  }
}

export type DatedFuturesSettlementResult =
  | { readonly status: 'skipped'; readonly reason: 'not_dated' | 'not_expired' }
  | { readonly status: 'refused'; readonly reason: 'settlement_price_unset'; readonly code: typeof DATED_FUTURES_SETTLEMENT_PRICE_UNSET }
  | { readonly status: 'ready'; readonly settlementPrice: string; readonly source: 'owner_fixing' };

function resolveDatedFuturesSettlement(input: {
  readonly style: FuturesContractStyle | null;
  readonly expiryAt: Date | null;
  readonly now: Date;
  readonly ownerSettlementPrice: string | null | undefined;
  readonly lastTradePrice?: string | null;
  readonly markPrice?: string | null;
}): DatedFuturesSettlementResult {
  void input.lastTradePrice;
  void input.markPrice;
  if (input.style !== 'dated') {
    return { status: 'skipped', reason: 'not_dated' };
  }
  if (!hasValidExpiry(input.expiryAt) || input.now.getTime() < input.expiryAt.getTime()) {
    return { status: 'skipped', reason: 'not_expired' };
  }
  const raw = (input.ownerSettlementPrice ?? '').trim();
  if (raw.length === 0) {
    return { status: 'refused', reason: 'settlement_price_unset', code: DATED_FUTURES_SETTLEMENT_PRICE_UNSET };
  }
  let price: Amount;
  try {
    price = parseAmount(raw);
  } catch {
    return { status: 'refused', reason: 'settlement_price_unset', code: DATED_FUTURES_SETTLEMENT_PRICE_UNSET };
  }
  if (price <= 0n) {
    return { status: 'refused', reason: 'settlement_price_unset', code: DATED_FUTURES_SETTLEMENT_PRICE_UNSET };
  }
  return { status: 'ready', settlementPrice: formatAmount(price), source: 'owner_fixing' };
}

export function runDatedFuturesExpiryTick(input: {
  readonly style: FuturesContractStyle | null;
  readonly expiryAt: Date | null;
  readonly now: Date;
  readonly ownerSettlementPrice: string | null | undefined;
  readonly lastTradePrice?: string | null;
  readonly markPrice?: string | null;
}): DatedFuturesSettlementResult {
  return resolveDatedFuturesSettlement(input);
}
