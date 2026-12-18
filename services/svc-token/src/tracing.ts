import { createMoneySpan } from '@intafaced/telemetry';

export interface MoneySpanAttributes {
  operation: string;
  amount?: string;
  userId?: string;
  tier?: string;
  windowId?: string;
  epoch?: number;
}

export const withMoneySpan = createMoneySpan<MoneySpanAttributes>('svc-token', 'token');
