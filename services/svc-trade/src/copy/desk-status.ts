import { formatAmount } from '@intafaced/ledger-client';
import type { CopyMinInvestment } from './follow-rules.js';
import { COPY_AUTO_MIRROR_PLACE_SOCKET } from './auto-mirror-place.js';
import { COPY_FEE_SHARE_RESIDUAL, COPY_JURISDICTION_RESIDUAL, type CopyDeskBlocker } from './errors.js';
import {
  UNPUBLISHED_COPY_FEE_SHARE_LAW,
  UNPUBLISHED_COPY_JURISDICTION_LAW,
  type CopyFeeShareLaw,
  type CopyJurisdictionLaw,
} from './fee-share-law.js';
import { logRefusalSpec } from '../refusal-spec-log.js';
import { logCopyResidual } from './residual-log.js';

const SOVEREIGN = {
  shape: 'sovereign',
  custody: false,
  feeModel: 'protocol_fee_share',
  pnlFeeForbidden: true,
  rankingForbidden: true,
  killUnfollowReal: true,
} as const;

export type CopyDeskFacts = {
  readonly mounted: boolean;
  readonly fee: CopyFeeShareLaw;
  readonly jurisdiction: CopyJurisdictionLaw;
  readonly placeEnabled: boolean;
  readonly minInvestment?: CopyMinInvestment;
};

export function unmountedCopyDeskFacts(): CopyDeskFacts {
  return {
    mounted: false,
    fee: UNPUBLISHED_COPY_FEE_SHARE_LAW,
    jurisdiction: UNPUBLISHED_COPY_JURISDICTION_LAW,
    placeEnabled: false,
  };
}

function deskBlockers(feeSharePublished: boolean, jurisdictionPublished: boolean, placeEnabled: boolean): CopyDeskBlocker[] {
  const blockers: CopyDeskBlocker[] = [];
  if (!feeSharePublished) {
    logRefusalSpec('trade.copy_fee_share_blank');
    logCopyResidual('trade.copy_fee_share_blank', COPY_FEE_SHARE_RESIDUAL);
    blockers.push({ code: 'trade.copy_fee_share_blank' });
  }
  if (!jurisdictionPublished) {
    logRefusalSpec('trade.copy_jurisdiction_blank');
    logCopyResidual('trade.copy_jurisdiction_blank', COPY_JURISDICTION_RESIDUAL);
    blockers.push({ code: 'trade.copy_jurisdiction_blank' });
  }
  if (!placeEnabled) blockers.push({ code: 'trade.copy_place_disabled' });
  return blockers;
}

export function presentCustomerCopyDesk(facts: CopyDeskFacts) {
  const feeSharePublished = facts.mounted && facts.fee.published === true;
  const jurisdictionPublished = facts.mounted && facts.jurisdiction.published === true;
  const placeEnabled = facts.mounted && facts.placeEnabled;
  const blockers = facts.mounted
    ? deskBlockers(feeSharePublished, jurisdictionPublished, placeEnabled)
    : [{ code: 'trade.copy_unavailable' as const }];
  return {
    sovereign: SOVEREIGN,
    feeSharePublished,
    leaderShareBps: feeSharePublished && facts.fee.published === true ? String(facts.fee.leaderShareBps) : null,
    jurisdictionPublished,
    blockers,
    autoMirrorPlace: { published: placeEnabled, socket: COPY_AUTO_MIRROR_PLACE_SOCKET },
    minInvestment: facts.mounted && facts.minInvestment?.published ? formatAmount(facts.minInvestment.amount) : null,
  };
}
