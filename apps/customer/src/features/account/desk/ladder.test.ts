import { expect, it } from 'vitest';
import type { KycLadderFeatureState, KycLadderRung } from '@intafaced/contracts/identity-kyc-levels';
import { asCleared, newly, type Ladder } from './ladder';

const needs = (feature: KycLadderFeatureState['feature']): KycLadderFeatureState => ({
  feature,
  state: 'needs_level',
  level: 'basic',
  perOffer: false,
});
const allowed = (feature: KycLadderFeatureState['feature']): KycLadderFeatureState => ({ feature, state: 'allowed', perOffer: false });
const rung = (level: KycLadderRung['level'], features: KycLadderFeatureState[]): KycLadderRung => ({
  level,
  current: level === 'none',
  features,
  requirements: { published: false },
  reviewHours: null,
});
const LADDER: Ladder = {
  held: 'none',
  levels: [rung('none', [needs('trade'), needs('withdraw')]), rung('basic', [allowed('trade'), allowed('withdraw')])],
};
const words = ((key: string) => key) as Parameters<typeof newly>[2];

// Catches: a tester cleared for trading is told that trading needs Basic, beside "Trading: active" (beta, 23 Dec 2026).
it('someone cleared for trading only can trade, and Basic adds only what they lack', () => {
  expect(newly(LADDER, 'basic', words)).toBe('trade, withdraw');
  const cleared = asCleared(LADDER, true);
  expect(cleared.levels[0]!.features).toEqual([allowed('trade'), needs('withdraw')]);
  expect(newly(cleared, 'basic', words)).toBe('withdraw');
  expect(asCleared(LADDER, false)).toBe(LADDER);
});
