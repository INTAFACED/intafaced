import { describe, expect, it, vi } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { overBalanceProblem, planRuleLine } from './PlanRule';
import type { AccountTerms } from './contracts';

const terms = (patch: Partial<AccountTerms> = {}): AccountTerms => ({
  tier: 'TEST base tier',
  version: 'local-test-1',
  currency: 'USDT',
  monthlyFee: '0',
  minimumBalance: '0',
  overdraftFee: null,
  included: [],
  overdraftBlocker: null,
  ...patch,
});
const ready = (data: AccountTerms) => ({ status: 'ready' as const, data });

describe('the plan rule for paying more than you hold', () => {
  it('the review of a payment above the balance names the shortfall, then the plan rule in plain words', () => {
    const overdraft = ready(terms({ tier: 'TEST plan', overdraftFee: '1', overdraftBlocker: 'bank.overdraft_switched_off' }));
    const from = { balance: '50', assetId: asAssetId('USDT') };
    expect(overBalanceProblem(overdraft, from, '60')).toBe(
      `This is 10 USDT more than this space holds (50 USDT). ${planRuleLine(overdraft)}`,
    );
    expect(planRuleLine(overdraft)).not.toContain('bank.overdraft_switched_off');
    expect(overBalanceProblem(overdraft, from, '50.000001')).toContain('This is 0.000001 USDT more');
    expect(overBalanceProblem(overdraft, from, '50')).toBeNull();
    expect(overBalanceProblem(overdraft, from, 'lots')).toBeNull();
    const none = overBalanceProblem(ready(terms()), from, '60');
    expect(none).toContain('has no overdraft');
    expect(none).not.toContain('Reference');
    expect(overBalanceProblem({ status: 'loading' }, from, '60')).toBe('This is 10 USDT more than this space holds (50 USDT).');
  });
});
