import { P2pError } from './p2p-service.js';
import { P2P_COPY, resolveP2pCopy } from './user-copy.js';

export const P2P_INSTRUMENT_KMS_REQUIRED = 'p2p.instrument_kms_required' as const;

export function refuseLiveOffersUntilOwnerKms(): never {
  throw new P2pError(resolveP2pCopy(P2P_COPY.instrumentKmsRequired), P2P_INSTRUMENT_KMS_REQUIRED);
}
