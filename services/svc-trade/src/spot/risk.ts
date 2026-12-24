import { TradeError } from './types.js';

export interface TradableOptions {
  readonly futuresEnabled?: boolean;
  readonly optionsSettlementLawStamped?: boolean;
  readonly now?: Date;
}

export { assertSettlementRails } from './forex-settlement.js';

export function requireMarketSlippageCapBps(slippageCapBps: number | null | undefined): number {
  if (slippageCapBps == null || !Number.isInteger(slippageCapBps) || slippageCapBps < 1 || slippageCapBps > 5000) {
    throw new TradeError(
      'TRADE_MARKET_SLIPPAGE_CAP_BPS is unset or not an integer 1–5000 — refuse rather than invent a market-buy hold',
      'trade.slippage_cap_unset',
    );
  }
  return slippageCapBps;
}
