import type { Dec, Fill, Time, Trade } from '../plug.ts';

export interface PastPay {
  from: Time | null;
  trades: readonly Pick<Trade, 'market' | 'openedAt' | 'closedAt' | 'result'>[];
  open: readonly { market: string; openedAt: Time | null }[];
  fills: readonly Pick<Fill, 'id' | 'at' | 'size' | 'market' | 'price' | 'side' | 'fee'>[];
  withdrawals: readonly { at: Time; amount: Dec; asset: string }[];
}
