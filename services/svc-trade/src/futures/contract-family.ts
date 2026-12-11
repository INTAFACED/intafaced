import { TradeError, type Market } from '../spot/types.js';

export type FuturesFamily = 'linear' | 'inverse';

const INVERSE_FAMILY_UNSUPPORTED = 'trade.inverse_family_unsupported' as const;
const FUTURES_SETTLE_ASSET_MISMATCH = 'trade.futures_settle_asset_mismatch' as const;
const FUTURES_SETTLE_ASSET_UNCONFIGURED = 'trade.futures_settle_asset_unconfigured' as const;
const FUTURES_FAMILY_TERMS_INCOMPLETE = 'trade.futures_family_terms_incomplete' as const;

const USDC_SETTLE_ASSET = 'USDC' as const;

export interface FuturesFamilyTerms {
  readonly family: 'linear';
  readonly settleAsset: string;
}

export interface ResolveFuturesFamilyInput {
  readonly kind: Market['kind'];
  readonly quoteAsset: string;
  readonly family?: FuturesFamily | null;
  readonly settleAsset?: string | null;
  readonly configuredSettleAssets?: readonly string[];
  readonly paper?: boolean;
}

export function parseConfiguredSettleAssets(raw: string | undefined): readonly string[] {
  return (raw ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function resolveFuturesFamily(input: ResolveFuturesFamilyInput): FuturesFamilyTerms | null {
  const familyIn = input.family ?? null;
  if (familyIn === 'inverse') {
    throw new TradeError(
      'the inverse contract family is not supported: no inverse P&L formula is published, so none is invented here',
      INVERSE_FAMILY_UNSUPPORTED,
    );
  }
  if (familyIn !== null && familyIn !== 'linear') {
    throw new TradeError(
      'futures family must be linear (inverse is refused until the owner publishes its formula)',
      FUTURES_FAMILY_TERMS_INCOMPLETE,
    );
  }
  const settleIn = input.settleAsset?.trim() || null;

  if (input.kind !== 'futures') {
    if (familyIn !== null || settleIn !== null) {
      throw new TradeError(
        'family and settle asset are only valid when kind is futures — refuse half-shaped listings',
        FUTURES_FAMILY_TERMS_INCOMPLETE,
      );
    }
    return null;
  }

  const settleAsset = settleIn ?? input.quoteAsset;
  if (settleAsset !== input.quoteAsset) {
    throw new TradeError(
      `a linear contract settles in its quote asset ${input.quoteAsset}; settling in ${settleAsset} needs a conversion rule that is not published`,
      FUTURES_SETTLE_ASSET_MISMATCH,
    );
  }
  if (settleAsset === USDC_SETTLE_ASSET && input.paper !== true) {
    const configured = input.configuredSettleAssets ?? [];
    if (!configured.includes(USDC_SETTLE_ASSET)) {
      throw new TradeError(
        `${USDC_SETTLE_ASSET}-settled linear futures cannot be listed until ${USDC_SETTLE_ASSET} is configured as a settle asset (TRADE_FUTURES_SETTLE_ASSETS empty) — owner switch, never defaulted`,
        FUTURES_SETTLE_ASSET_UNCONFIGURED,
      );
    }
  }
  return { family: 'linear', settleAsset };
}
