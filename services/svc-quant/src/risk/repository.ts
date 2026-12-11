import type { QuantEquityStopPolicy, QuantRiskCaps } from '@intafaced/contracts';

export interface StoredRisk {
  readonly caps: QuantRiskCaps;
  readonly floorPolicy: QuantEquityStopPolicy | null;
  readonly tradingVersion: number | null;
  readonly updatedAt: string;
}

export interface RiskRepository {
  get(input: { readonly accountId: string; readonly strategyId: string }): Promise<StoredRisk | null>;
  saveCaps(input: {
    readonly accountId: string;
    readonly strategyId: string;
    readonly caps: QuantRiskCaps;
    readonly floorPolicy: QuantEquityStopPolicy | null;
  }): Promise<StoredRisk>;
  setTrading(input: { readonly accountId: string; readonly strategyId: string; readonly version: number | null }): Promise<StoredRisk>;
}

export const BLANK_CAPS: QuantRiskCaps = { depositPercent: null, maxPositionNotional: null, maxDailyLoss: null, equityFloor: null };
