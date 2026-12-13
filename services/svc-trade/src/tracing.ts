import { createMoneySpan } from '@intafaced/telemetry';

export interface MoneySpanAttributes {
  operation: string;
  userId?: string;
  orderId?: string;
  marketId?: string;
  symbol?: string;
  side?: string;
  qty?: string;
  amount?: string;
  assetId?: string;
}

export const withMoneySpan = createMoneySpan<MoneySpanAttributes>('svc-trade', 'trade');
