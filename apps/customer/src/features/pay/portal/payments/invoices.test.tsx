import { describe, expect, it } from 'vitest';
import { paymentsCopy } from './copy';
import {
  blankDraft,
  blankLine,
  displayStatus,
  draftProblems,
  dueAtOf,
  isOverdue,
  lineAmount,
  lineProblem,
  linesTotal,
} from './invoice-model';
import type { Invoice } from './schemas';

const line = (patch: Partial<ReturnType<typeof blankLine>> = {}) => ({
  ...blankLine(),
  description: 'TEST line',
  quantity: '1',
  unitAmount: '10',
  ...patch,
});

const invoice = (patch: Partial<Invoice> = {}): Invoice => ({
  id: '1a000002-0000-4000-8000-000000000002',
  status: 'sent',
  assetId: 'USDT',
  amount: '100',
  customerRef: 'TEST-cust-001',
  customerEmail: 'b***@e***.test',
  description: 'TEST consulting',
  dueAt: '2026-10-16T12:00:00.000Z',
  lineItems: [],
  paymentLinkId: null,
  paymentId: null,
  sentAt: '2026-10-10T12:00:00.000Z',
  voidedAt: null,
  paidAt: null,
  createdAt: '2026-10-10T12:00:00.000Z',
  updatedAt: '2026-10-10T12:00:00.000Z',
  ...patch,
});

describe('invoice validation and overflow stories', () => {
  it('invoice line items enforce exact bounds and totalTooLarge messaging without mocks (#11930)', () => {
    const outOfRange = {
      ...blankDraft('USDT'),
      lineItems: [{ ...blankLine(), description: 'TEST service', unitAmount: '100000000000000000000' }],
    };
    expect(draftProblems(outOfRange)).toEqual({ lineItems: 'lines' });
    expect(lineProblem(line({ quantity: '100000000000000000000', unitAmount: '0.000000000000000001' }))).toBe('quantity');
    expect(lineAmount(line({ unitAmount: '100000000000000000000' }))).toBeNull();

    const big = [line({ unitAmount: '99999999999999999999' }), line({ unitAmount: '99999999999999999999' })];
    expect(linesTotal(big)).toBeNull();
    const problem = draftProblems({ ...blankDraft('USDT'), lineItems: big }).lineItems;
    expect(problem).toBe('totalTooLarge');
    expect(problem).not.toBe('total');
    const words = paymentsCopy.t('inv_problem_totalTooLarge');
    expect(words).toBe('The total is too large. Lower a quantity or a price.');
    expect(words).not.toBe(paymentsCopy.t('inv_problem_total'));

    const balanced = [line({ unitAmount: '5' }), line({ kind: 'credit', unitAmount: '5' })];
    expect(linesTotal(balanced)).toBe('0');
    expect(draftProblems({ ...blankDraft('USDT'), lineItems: balanced })).toEqual({ lineItems: 'total' });
  });

  it('invoice due dates and overdue status rules', () => {
    const due = dueAtOf('2026-10-20');
    expect(new Date(due).getTime()).toBe(new Date(2026, 9, 20, 23, 59, 59).getTime());
    expect(draftProblems({ ...blankDraft('USDT'), amount: '5', dueDate: '2026-10-16' }, '2026-10-17')).toEqual({ dueDate: 'past' });
    expect(draftProblems({ ...blankDraft('USDT'), amount: '5', dueDate: '2026-10-17' }, '2026-10-17')).toEqual({});
    expect(draftProblems({ ...blankDraft('USDT'), amount: '5', dueDate: '17/10/2026' }, '2026-10-17')).toEqual({ dueDate: 'format' });
    const now = Date.parse('2026-10-17T12:00:00.000Z');
    expect(isOverdue(invoice({ status: 'sent', dueAt: '2026-10-16T12:00:00.000Z' }), now)).toBe(true);
    expect(isOverdue(invoice({ status: 'paid', dueAt: '2026-10-16T12:00:00.000Z' }), now)).toBe(false);
    expect(displayStatus(invoice({ status: 'sent', dueAt: '2026-10-16T12:00:00.000Z' }), now)).toBe('overdue');
  });
});
