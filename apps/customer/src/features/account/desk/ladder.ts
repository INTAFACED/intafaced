import { KYC_LADDER_LEVELS, type KycLadderLevel, type KycLadderRung } from '@intafaced/contracts/identity-kyc-levels';
import type { verificationLadderCopy } from '../verification-ladder-copy';

export type Ladder = { held: KycLadderLevel; levels: KycLadderRung[] };

export const rank = (level: KycLadderLevel) => KYC_LADDER_LEVELS.indexOf(level);

/** External: What a level allows that the level below it does not, in the ladder's own words; empty when it adds nothing. */
export function newly(ladder: Ladder, level: KycLadderLevel, words: ReturnType<typeof verificationLadderCopy.useCopy>['t']) {
  const i = rank(level);
  const rung = ladder.levels[i];
  const below = ladder.levels[i - 1];
  if (!rung) return '';
  return rung.features
    .filter((f) => f.state === 'allowed' && !f.perOffer)
    .filter((f) => !below?.features.some((b) => b.feature === f.feature && b.state === 'allowed'))
    .map((f) => words(f.feature))
    .join(', ');
}
