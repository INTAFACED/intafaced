import {
  createMarketLifecycleAdmissionProof,
  marketLifecycleAdmissionProofSchema,
  type MarketAction,
  type MarketLifecycleAdmissionProof,
  type MarketStateSnapshot,
} from '@intafaced/exchange-contract';
import type { MarketActionDecision } from './market-lifecycle.js';

export const lifecycleAdmissionProofSchema = marketLifecycleAdmissionProofSchema;
export type LifecycleAdmissionProof = MarketLifecycleAdmissionProof;

export function createLifecycleAdmissionProof(
  snapshot: MarketStateSnapshot,
  decision: MarketActionDecision,
  action: MarketAction,
): LifecycleAdmissionProof {
  if (decision.decision !== 'ELIGIBLE' || decision.action !== action) {
    throw new Error('lifecycle admission proof action/decision mismatch');
  }
  return createMarketLifecycleAdmissionProof(snapshot, action, decision.checkedAt);
}
