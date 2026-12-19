import { describe, expect, it } from 'vitest';
import { refusalFailure } from './preview';

describe('refusal words', () => {
  it('a trading hold is marked so the note adds its stored reason (J-identity-14 #2), and carries no raw code', () => {
    const held = refusalFailure('trade.account_restricted', {});
    expect(held).toMatchObject({ kind: 'refusal', tradingHold: true, copy: { title: 'Trading is on hold on your account' } });
    expect(JSON.stringify(held)).not.toContain('trade.account_restricted');
    expect(refusalFailure('tier.insufficient', {})).not.toHaveProperty('tradingHold');
  });
});
