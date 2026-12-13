import { parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { SimMarketConfig } from '../simulator.js';

export interface TestInstrument {
  readonly market: SimMarketConfig;
  readonly ladder?: { readonly mid: Amount; readonly step: Amount };
}

export const TEST_SPOT_RULES = {
  minOrderNotional: parseAmount('1'),
  priceBandBps: parseAmount('9500'),
  maxOpenOrders: 1000,
} as const;

const VENUE_LISTED = { kind: 'venue', name: 'TEST venue simulator' } as const;

export const DEFAULT_LADDER = { mid: parseAmount('100'), step: parseAmount('0.1') } as const;

export const USDC_COLLATERAL = [{ asset: 'USDC', haircut: { known: true, value: parseAmount('0') } }] as const;

export const HIP3_FEES = {
  makerFeeBps: { known: true, value: parseAmount('1') },
  takerFeeBps: { known: true, value: parseAmount('3') },
} as const;

export const TEST_FUNDING_SETTLES = {
  rate: ZERO,
  intervalSeconds: 3600,
  settles: {
    interestRate: parseAmount('0.0000125'),
    rateCap: parseAmount('0.04'),
    rule:
      'TEST rule: each hour the rate is the premium, (mark − index) ÷ index, plus the interest component, held within the ' +
      'cap either way; longs pay shorts on a positive rate and shorts pay longs on a negative one, on size × mark × rate.',
  },
} as const;

export const TEST_ISOLATED_LIQUIDATION = {
  feeRate: parseAmount('0.01'),
  priceRule:
    "TEST rule: when the mark price reaches a position's liquidation price, the venue closes half the position at the " +
    'mark, and the rest at the next mark it sets; it takes no order, leverage or margin change on the position in between.',
  feeRule:
    "TEST rule: a liquidation fee of 1% of each part's value at the mark, capped at the margin that part leaves, paid " +
    "into the venue's TEST insurance fund.",
} as const;

export const TEST_CROSS_LIQUIDATION = {
  feeRate: parseAmount('0.01'),
  priceRule:
    'TEST rule: on cross margin the venue judges the whole account, not one position: once the account’s equity falls to ' +
    'half its maintenance requirement, it closes every cross position at its mark.',
  feeRule:
    "TEST rule: a liquidation fee of 1% of each position's value at the mark, capped at what the account has left, paid " +
    "into the venue's TEST insurance fund.",
} as const;

export function spotInstrument(
  baseAsset: string,
  overrides: Partial<SimMarketConfig> & Pick<SimMarketConfig, 'tickSize' | 'lotSize'>,
  ladder?: TestInstrument['ladder'],
): TestInstrument {
  const market: SimMarketConfig = {
    symbol: `${baseAsset}-USDC`,
    kind: 'spot',
    baseAsset,
    quoteAsset: 'USDC',
    orderTypes: ['limit', 'market'],
    timeInForce: ['GTC', 'IOC', 'ALO'],
    marginModes: [],
    maxLeverageBps: null,
    makerFeeBps: { known: true, value: parseAmount('1') },
    takerFeeBps: { known: true, value: parseAmount('3.5') },
    status: 'trading',
    maxOrderQty: parseAmount('1000'),
    maxOrderNotional: parseAmount('100000000'),
    // External: Hyperliquid publishes a 1% builder fee cap on spot.
    builderFeeCapBps: { known: true, value: parseAmount('100') },
    ...TEST_SPOT_RULES,
    ...overrides,
  };
  return ladder ? { market, ladder } : { market };
}

export function perpInstrument(
  baseAsset: string,
  overrides: Partial<SimMarketConfig> = {},
  ladder?: TestInstrument['ladder'],
): TestInstrument {
  const { maintenanceMarginRate, contractSize, oracle, ...rest } = overrides;
  const market: SimMarketConfig = {
    symbol: `${baseAsset}-PERP`,
    kind: 'perpetual',
    baseAsset,
    quoteAsset: 'USDC',
    orderTypes: ['limit', 'market'],
    timeInForce: ['GTC', 'IOC'],
    marginModes: ['isolated'],
    maxLeverageBps: 100_000,
    tickSize: parseAmount('0.01'),
    lotSize: parseAmount('0.1'),
    makerFeeBps: { known: true, value: parseAmount('1.5') },
    takerFeeBps: { known: true, value: parseAmount('4.5') },
    // External: Hyperliquid caps a builder fee at 0.1% on perpetuals.
    builderFeeCapBps: { known: true, value: parseAmount('10') },
    ...(maintenanceMarginRate === undefined && 'maintenanceMarginRate' in overrides
      ? {}
      : { maintenanceMarginRate: maintenanceMarginRate ?? parseAmount('0.02') }),
    markPrice: parseAmount('100'),
    ...(contractSize === undefined && 'contractSize' in overrides ? {} : { contractSize: contractSize ?? parseAmount('1') }),
    status: 'trading',
    maxOrderQty: parseAmount('1000'),
    maxOrderNotional: parseAmount('1000000'),
    listedBy: VENUE_LISTED,
    ...(oracle === undefined && 'oracle' in overrides ? {} : { oracle: oracle ?? {} }),
    ...rest,
  };
  return ladder ? { market, ladder } : { market };
}
