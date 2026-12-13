import type { ProtocolApi, RepresentationStatus } from '../api';
import { isRegionBlocked } from '../region';

export type SigningGate =
  | { kind: 'ok' }
  | { kind: 'needed'; address: string; status: RepresentationStatus }
  | { kind: 'refused'; key: 'permitRefused_region' | 'permitRefused_representation_unset' | 'permitRefused_representation_unavailable' };

export async function signingGate(api: ProtocolApi, address: string): Promise<SigningGate> {
  const representation = await api.representationStatus(address);
  if (!representation.ok)
    return {
      kind: 'refused',
      key: isRegionBlocked(representation.code)
        ? 'permitRefused_region'
        : representation.code === 'compliance.representation_unset'
          ? 'permitRefused_representation_unset'
          : 'permitRefused_representation_unavailable',
    };
  return representation.data.accepted ? { kind: 'ok' } : { kind: 'needed', address, status: representation.data };
}
