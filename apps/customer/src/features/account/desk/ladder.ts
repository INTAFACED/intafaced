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

/**
 * The ladder as the person can use it. Someone cleared for trading only holds no level yet and can already trade, which
 * the ladder itself doesn't know.
 */
export function asCleared<L extends Ladder>(ladder: L, tradingOnly: boolean | undefined): L {
  if (!tradingOnly) return ladder;
  return {
    ...ladder,
    levels: ladder.levels.map((rung) =>
      rung.level === ladder.held
        ? {
            ...rung,
            features: rung.features.map((f) =>
              f.feature === 'trade' && f.state === 'needs_level' ? { feature: f.feature, state: 'allowed', perOffer: false } : f,
            ),
          }
        : rung,
    ),
  };
}
