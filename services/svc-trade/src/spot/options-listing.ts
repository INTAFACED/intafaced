import type { Amount } from '@intafaced/ledger-client';
import { logRefusalSpec } from '../refusal-spec-log.js';
import { TradeError, type MarketKind } from './types.js';
import {
  OPTIONS_FIXING_UNCONFIGURED,
  OPTIONS_SETTLEMENT_LAW_UNSET,
  OPTIONS_TERMS_INCOMPLETE,
  type OptionStyle,
  type OptionType,
} from './options-policy.js';

export { OPTIONS_FIXING_UNCONFIGURED, OPTIONS_SETTLEMENT_LAW_UNSET, type OptionStyle, type OptionType } from './options-policy.js';

export function assertOptionsSettlementAssetLawStamped(settlementAssetLawConfigured: string): string {
  const assetLaw = settlementAssetLawConfigured.trim();
  if (assetLaw.length === 0) {
    logRefusalSpec('trade.options_settlement_law_unset');
    throw new TradeError(
      'Options cannot be listed yet: the settlement asset is not set. A fixing source alone does not turn listing on.',
      OPTIONS_SETTLEMENT_LAW_UNSET,
    );
  }
  return assetLaw;
}

export interface OptionsContractTerms {
  readonly optionType: OptionType;
  readonly optionStyle: OptionStyle;
  readonly strike: Amount;
  readonly expiryAt: Date;
  readonly settlementFixing: string;
}

export const OPTIONS_PAPER_FIXING_STAMP = 'paper' as const;

export interface ResolveOptionsListingInput {
  readonly kind: MarketKind;
  readonly settlementAssetLawConfigured: string;
  readonly settlementFixingConfigured: string;
  readonly optionType?: OptionType | null;
  readonly optionStyle?: OptionStyle | null;
  readonly strike?: Amount | null;
  readonly expiryAt?: Date | null;
  readonly paper?: boolean;
}

export function resolveOptionsListing(input: ResolveOptionsListingInput): OptionsContractTerms | null {
  const hasAnyTerm =
    input.optionType != null ||
    input.optionStyle != null ||
    input.strike != null ||
    (input.expiryAt != null && !Number.isNaN(input.expiryAt.getTime()));

  if (input.kind !== 'options') {
    if (hasAnyTerm) {
      throw new TradeError(
        'option contract terms are only valid when kind is options — refuse half-shaped listings',
        OPTIONS_TERMS_INCOMPLETE,
      );
    }
    return null;
  }

  const paper = input.paper === true;
  if (!paper) {
    assertOptionsSettlementAssetLawStamped(input.settlementAssetLawConfigured);
  }

  const fixing = paper ? input.settlementFixingConfigured.trim() || OPTIONS_PAPER_FIXING_STAMP : input.settlementFixingConfigured.trim();
  if (fixing.length === 0) {
    logRefusalSpec('trade.options_fixing_unconfigured');
    throw new TradeError(
      'Options cannot be listed yet: the settlement fixing source is not set (TRADE_OPTIONS_SETTLEMENT_FIXING is empty).',
      OPTIONS_FIXING_UNCONFIGURED,
    );
  }

  if (input.optionType !== 'call' && input.optionType !== 'put') {
    throw new TradeError('options listing requires optionType call|put — half-listed options are refused', OPTIONS_TERMS_INCOMPLETE);
  }

  const optionStyle: OptionStyle = input.optionStyle ?? 'european';
  if (optionStyle !== 'european') {
    throw new TradeError('v1 options are european only — half-listed or unsupported style is refused', OPTIONS_TERMS_INCOMPLETE);
  }

  if (input.strike == null || input.strike <= 0n) {
    throw new TradeError('options listing requires strike > 0 — half-listed options are refused', OPTIONS_TERMS_INCOMPLETE);
  }

  if (!(input.expiryAt instanceof Date) || Number.isNaN(input.expiryAt.getTime())) {
    throw new TradeError('options listing requires a valid expiryAt — half-listed options are refused', OPTIONS_TERMS_INCOMPLETE);
  }

  return {
    optionType: input.optionType,
    optionStyle,
    strike: input.strike,
    expiryAt: input.expiryAt,
    settlementFixing: fixing,
  };
}
