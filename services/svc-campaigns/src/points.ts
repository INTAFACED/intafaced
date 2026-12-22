import {
  POINTS_CATALOGUE_ITEMS,
  POINTS_EXPIRY_MODES,
  POINTS_LIFECYCLE,
  POINTS_OWNER_QUESTION,
  type PointsProgramme,
} from '@intafaced/contracts/campaigns-catalogue';
import { CampaignsError } from './codes.js';

export function pointsProgramme(): PointsProgramme {
  return {
    blocker: { code: 'owner.decision', question: POINTS_OWNER_QUESTION },
    lifecycle: { stages: [...POINTS_LIFECYCLE], current: null },
    wallet: { available: null, pending: null, expiring: null },
    members: { count: null },
    expiry: { current: null, modes: POINTS_EXPIRY_MODES.map((mode) => ({ mode, horizonSeconds: null })) },
    pending: [],
    catalogue: POINTS_CATALOGUE_ITEMS.map((id) => ({ id, pricePoints: null, stock: null, perPersonLimit: null })),
    conversion: { rate: null, asset: null, minimumPoints: null },
  };
}

export function refusePoints(action: 'convert' | 'redeem'): never {
  throw new CampaignsError(
    'owner.decision',
    `${action === 'convert' ? 'Converting points' : 'Redeeming a catalogue reward'} waits for an owner decision: ${POINTS_OWNER_QUESTION}`,
  );
}
