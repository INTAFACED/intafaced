import type { MarketStateSnapshot } from '@intafaced/exchange-contract';

export function publicMarketLifecycle(snapshot: MarketStateSnapshot | null | undefined): {
  marketId: MarketStateSnapshot['marketId'];
  ruleVersion: MarketStateSnapshot['ruleVersion'];
  instrumentId: MarketStateSnapshot['instrumentId'];
  instrumentVersion: MarketStateSnapshot['instrumentVersion'];
  state: MarketStateSnapshot['state'];
  reasonCategory: MarketStateSnapshot['reasonCategory'];
  reasonCode: MarketStateSnapshot['reasonCode'];
  effectiveAt: MarketStateSnapshot['effectiveAt'];
  observedAt: MarketStateSnapshot['observedAt'];
  lastGoodState: MarketStateSnapshot['lastGoodState'];
  allowedActions: MarketStateSnapshot['allowedActions'];
  transitionId: MarketStateSnapshot['transitionId'];
  evidenceRefs: MarketStateSnapshot['evidenceRefs'];
} | null {
  if (!snapshot) return null;
  return {
    marketId: snapshot.marketId,
    ruleVersion: snapshot.ruleVersion,
    instrumentId: snapshot.instrumentId,
    instrumentVersion: snapshot.instrumentVersion,
    state: snapshot.state,
    reasonCategory: snapshot.reasonCategory,
    reasonCode: snapshot.reasonCode,
    effectiveAt: snapshot.effectiveAt,
    observedAt: snapshot.observedAt,
    lastGoodState: snapshot.lastGoodState,
    allowedActions: [...snapshot.allowedActions],
    transitionId: snapshot.transitionId,
    evidenceRefs: [...snapshot.evidenceRefs],
  };
}
