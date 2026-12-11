import type { EngineSubmitRequest, EngineSubmitResult } from '../spot/matching-client.js';

const MM_SEED_ORDER_TYPE = 'limit' as const;
const MM_SEED_TIF = 'PO' as const;

export const MM_SEED_ORDER_SEEDED = true as const;

export function mmSeedJobsArmed(enabled: boolean, targetCount: number): boolean {
  return enabled === true && Number.isFinite(targetCount) && targetCount > 0;
}

export type SeedSubmitHonesty =
  { ok: true; kind: 'resting' } | { ok: false; kind: 'rejected' | 'manufactured_cross' | 'no_resting'; reason: string };

export function classifySeedSubmitResult(
  result: Pick<EngineSubmitResult, 'accepted' | 'rejected' | 'fills' | 'resting'>,
): SeedSubmitHonesty {
  if (result.fills.length > 0) {
    return { ok: false, kind: 'manufactured_cross', reason: 'seed_submit_produced_fills' };
  }
  if (!result.accepted || result.rejected) {
    return {
      ok: false,
      kind: 'rejected',
      reason: result.rejected?.code ?? 'not_accepted',
    };
  }
  if (!result.resting) {
    return { ok: false, kind: 'no_resting', reason: 'no_resting' };
  }
  return { ok: true, kind: 'resting' };
}

export function seedSubmitShape(
  partial: Pick<EngineSubmitRequest, 'orderId' | 'accountId' | 'side' | 'qty' | 'price' | 'lifecycleProof'>,
): Pick<EngineSubmitRequest, 'type' | 'tif' | 'orderId' | 'accountId' | 'side' | 'qty' | 'price' | 'lifecycleProof'> {
  return {
    ...partial,
    type: MM_SEED_ORDER_TYPE,
    tif: MM_SEED_TIF,
  };
}
