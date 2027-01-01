import { parseAmount } from '@intafaced/ledger-client';
import type { Principal } from '@intafaced/auth';
import { decideMarketAction, type MarketLifecyclePort } from '../market-lifecycle.js';
import type { Market } from './types.js';
import type { MarketStateSnapshot } from '@intafaced/exchange-contract';

export const READY_MARKET_LIFECYCLE: MarketLifecyclePort = {
  snapshot(market): MarketStateSnapshot {
    const observedAt = '2026-08-24T16:00:00.000Z';
    return {
      marketId: market.id,
      ruleVersion: 'test.rules.v1',
      instrumentId: market.id,
      instrumentVersion: 'test.instrument.v1',
      state: 'OPEN',
      reasonCategory: 'NORMAL',
      reasonCode: 'trade.lifecycle.ready',
      effectiveAt: observedAt,
      observedAt,
      lastGoodState: 'OPEN',
      allowedActions: ['PLACE', 'PLACE_POST_ONLY', 'AMEND', 'CANCEL', 'REDUCE', 'CLOSE', 'TRIGGER', 'QUOTE', 'RFQ'],
      transitionId: `test.transition:${market.id}`,
      evidenceRefs: [`test.evidence:${market.id}`],
    };
  },
  admit(snapshot, action) {
    return decideMarketAction(snapshot, action);
  },
};

export function readyMarket(marketId: string, overrides: Partial<Market> = {}): Market {
  return {
    id: marketId,
    symbol: overrides.symbol ?? 'BTC/USDT',
    baseAsset: overrides.baseAsset ?? 'BTC',
    quoteAsset: overrides.quoteAsset ?? 'USDT',
    kind: overrides.kind ?? 'spot',
    tickSize: overrides.tickSize ?? parseAmount('0.01'),
    lotSize: overrides.lotSize ?? parseAmount('0.0001'),
    minQty: overrides.minQty ?? parseAmount('0.0001'),
    maxQty: overrides.maxQty ?? parseAmount('1000'),
    minNotional: overrides.minNotional ?? parseAmount('1'),
    status: overrides.status ?? 'active',
    makerBps: overrides.makerBps ?? 10,
    takerBps: overrides.takerBps ?? 20,
    listedAt: overrides.listedAt ?? null,
    assetClass: overrides.assetClass ?? 'crypto',
    schedule: overrides.schedule ?? 'crypto-24x7',
    paper: overrides.paper ?? false,
  };
}

export function principalFor(userId: string, scopes: readonly string[] = ['trade:write']): Principal {
  return {
    sub: userId,
    userId,
    scopes: [...scopes],
    tier: 'basic',
    mfa: false,
    sid: '99999999-9999-4999-8999-999999999999',
    expiresAt: new Date(Date.now() + 3_600_000),
  };
}
