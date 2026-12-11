import { parseAmount, type Amount } from '@intafaced/ledger-client/money';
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

export const VENUE_LISTED = { kind: 'venue', name: 'TEST venue simulator' } as const;
