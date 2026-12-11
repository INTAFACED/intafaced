import { presentAlgoCapabilityNote, type AlgoCapabilityNote } from './algo-capability.js';

export const ALGO_PRODUCT_KIND = 'twap' as const;

export const ALGO_IMMATURE_KINDS = ['vwap', 'pov'] as const;

export const ALGO_CANCEL_INCOMPLETE_HALT = 'cancel_incomplete' as const;

export const ALGO_CANCEL_INCOMPLETE_CODE = 'trade.algo_cancel_incomplete' as const;

export const ALGO_VOLUME_IMMATURE_CODE = 'trade.algo_volume_immature' as const;

export type AlgoPolicySummary = {
  readonly productKind: typeof ALGO_PRODUCT_KIND;
  readonly capability: AlgoCapabilityNote;
  readonly parentHoldsNoBalance: true;
  readonly progressFromChildFillsOnly: true;
  readonly cancelIncompleteHalt: typeof ALGO_CANCEL_INCOMPLETE_HALT;
  readonly cancelIncompleteCode: typeof ALGO_CANCEL_INCOMPLETE_CODE;
  readonly resumeRefusedOnCancelIncomplete: true;
  readonly vwapPovImmatureRefused: true;
  readonly volumeImmatureCode: typeof ALGO_VOLUME_IMMATURE_CODE;
  readonly immatureKinds: typeof ALGO_IMMATURE_KINDS;
  readonly inventsParentFill: false;
  readonly inventsVwapCurve: false;
  readonly inventsPovVolume: false;
  readonly moneyViaLedgerClientOnly: true;
};

export function describeAlgoPolicy(input?: { readonly createEnabled?: boolean; readonly jobsEnabled?: boolean }): AlgoPolicySummary {
  return {
    productKind: ALGO_PRODUCT_KIND,
    capability: presentAlgoCapabilityNote(input ?? {}),
    parentHoldsNoBalance: true,
    progressFromChildFillsOnly: true,
    cancelIncompleteHalt: ALGO_CANCEL_INCOMPLETE_HALT,
    cancelIncompleteCode: ALGO_CANCEL_INCOMPLETE_CODE,
    resumeRefusedOnCancelIncomplete: true,
    vwapPovImmatureRefused: true,
    volumeImmatureCode: ALGO_VOLUME_IMMATURE_CODE,
    immatureKinds: ALGO_IMMATURE_KINDS,
    inventsParentFill: false,
    inventsVwapCurve: false,
    inventsPovVolume: false,
    moneyViaLedgerClientOnly: true,
  };
}
