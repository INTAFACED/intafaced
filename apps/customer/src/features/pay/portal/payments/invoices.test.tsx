import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../ui/PortalReview', async () => {
  const { ExactMoneyScope } = await import('../ui/ExactMoneyScope');
  return {
    PortalReview: ({ review, title }: { review?: ReactNode; title: string }) => (
      <div data-review={title}>
        <ExactMoneyScope>{review}</ExactMoneyScope>
      </div>
    ),
  };
});
vi.mock('../volt/Review', async () => {
  const { ExactMoneyScope } = await import('../ui/ExactMoneyScope');
  return {
    Review: ({ review, title, disabled }: { review?: ReactNode; title: string; disabled?: boolean }) => (
      <div data-review={title} data-disabled={disabled ? '' : undefined}>
        <ExactMoneyScope>{review}</ExactMoneyScope>
      </div>
    ),
  };
});
let allowWrite = true;
vi.mock('../access/MerchantAccess', async (original) => {
  const real = await original<typeof import('../access/MerchantAccess')>();
  return {
    ...real,
    useMerchantAccess: () => ({
      access: { status: 'ready', merchantId: '11111111-1111-4111-8111-111111111111', role: 'owner' },
      can: (need: string) => (need === 'invoices.write' ? allowWrite : true),
    }),
  };
});

import { paymentsCopy } from './copy';
import { blankDraft, blankLine, draftProblems, lineAmount, lineProblem, linesTotal } from './invoice-model';







describe('invoice line items and exact totals', () => {
  const line = (patch: Partial<ReturnType<typeof blankLine>> = {}) => ({ ...blankLine(), description: 'TEST item', ...patch });
  it('an out-of-range line price produces a validation problem', () => {
    const draft = {
      ...blankDraft('USDT'),
      lineItems: [{ ...blankLine(), description: 'TEST service', unitAmount: '100000000000000000000' }],
    };
    expect(draftProblems(draft)).toEqual({ lineItems: 'lines' });
    expect(lineProblem(line({ quantity: '100000000000000000000', unitAmount: '0.000000000000000001' }))).toBe('quantity');
    expect(lineAmount(line({ unitAmount: '100000000000000000000' }))).toBeNull();
  });
  it('a lines total past the largest amount says the total is too large, not that it must be more than zero (#11930)', () => {
    const big = [line({ unitAmount: '99999999999999999999' }), line({ unitAmount: '99999999999999999999' })];
    expect(linesTotal(big)).toBeNull();
    const problem = draftProblems({ ...blankDraft('USDT'), lineItems: big }).lineItems;
    expect(problem).toBe('totalTooLarge');
    expect(problem).not.toBe('total');
    const words = paymentsCopy.t('inv_problem_totalTooLarge');
    expect(words).toBe('The total is too large. Lower a quantity or a price.');
    expect(words).not.toBe(paymentsCopy.t('inv_problem_total'));
  });
});

