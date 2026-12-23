import type { AccountAction } from '@intafaced/contracts/identity-account-status';
import {
  KYC_LADDER_LEVELS,
  type KycGatedScreen,
  type KycLadderLevel,
  type KycLevelsDescribeOutput,
} from '@intafaced/contracts/identity-kyc-levels';
import { isHiddenPath } from '../../../app/feature-registry';
import type { verificationLadderCopy } from '../verification-ladder-copy';

export type Ladder = Pick<KycLevelsDescribeOutput, 'held' | 'levels' | 'screens'>;
type Words = ReturnType<typeof verificationLadderCopy.useCopy>['t'];

export const rank = (level: KycLadderLevel) => KYC_LADDER_LEVELS.indexOf(level);

/** External: What a level allows that the level below it does not, in the ladder's own words; empty when it adds nothing. */
export function newly(ladder: Ladder, level: KycLadderLevel, words: Words) {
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

/** What waits for a verification level: something to do on the account, or a screen. */
export type LevelGate = { needs: string } & ({ action: AccountAction } | { screen: KycGatedScreen });

const LEVEL_GATED = [
  ['trade', 'trade'],
  ['withdraw_to_address', 'withdraw'],
] as const;

const SCREEN_PATH: Record<KycGatedScreen, string> = {
  deposit: '/uc/assets',
  spaces: '/bank/spaces',
  person_to_person: '/p2p',
  value_change: '/money/pnl',
  assistant_orders: '/trade/orders',
};

/** What the held level doesn't open, each with the level it needs. A screen this build doesn't show is left out. */
export function levelGates(ladder: Ladder | null, words: Words): LevelGate[] {
  const rung = ladder?.levels.find((each) => each.level === ladder.held);
  if (!ladder || !rung) return [];
  const actions = LEVEL_GATED.flatMap(([action, feature]) => {
    const now = rung.features.find((each) => each.feature === feature);
    if (!now || now.state === 'allowed') return [];
    const needs =
      now.state === 'needs_level'
        ? now.level
        : ladder.levels.find(
            (each) => rank(each.level) > rank(ladder.held) && each.features.some((f) => f.feature === feature && f.state === 'allowed'),
          )?.level;
    return needs ? [{ action, needs: words(needs) }] : [];
  });
  const screens = (ladder.screens ?? []).flatMap(({ screen, needs }) =>
    needs !== null && rank(needs) > rank(ladder.held) && !isHiddenPath(SCREEN_PATH[screen]) ? [{ screen, needs: words(needs) }] : [],
  );
  return [...actions, ...screens];
}
