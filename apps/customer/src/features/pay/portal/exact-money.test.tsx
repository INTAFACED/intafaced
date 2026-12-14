import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

vi.mock('../components', async (original) => {
  const real = await original<typeof import('../components')>();
  return {
    ...real,
    ReviewedAction: ({ review }: { review?: ReactNode }) => <div data-review>{review}</div>,
    useReviewedAction: () => ({
      opened: true,
      busy: false,
      result: null,
      unknown: false,
      open: () => {},
      close: () => {},
      confirm: async () => {},
    }),
  };
});

import { ApprovalDecision, CancelRequest } from './money/Approvals';
import type { PortalApi } from './api';
import type { Approval } from './schemas';

const AMOUNT = '12.345678';
const approval: Approval = {
  approvalId: 'cc000001-0000-4000-8000-000000000001',
  merchantId: '11111111-1111-4111-8111-111111111111',
  settlementId: 'bb000003-0000-4000-8000-000000000003',
  amount: AMOUNT,
  assetCode: 'USDT',
  payloadHash: `sha256:${'a'.repeat(64)}`,
  status: 'pending',
  makerUserId: 'TEST-maker',
  checkerUserId: null,
  createdAt: '2026-10-15T09:00:00.000Z',
  decidedAt: null,
  expiresAt: '2099-10-16T09:00:00.000Z',
  railId: 'crypto-native',
  destinationKind: 'crypto',
  destinationMasked: '0x7a3f…4421',
};
const portal = {} as PortalApi;
const noop = () => undefined;

describe('money in a review is exact, wherever it was opened from', () => {
  it('shows the exact amount in the approval decision dialog, on a list page', () => {
    const out = renderToString(
      <ApprovalDecision portal={portal} approval={approval} me="TEST-checker" role="finance" now={TEST_NOW_MS} onDone={noop} />,
    );
    expect(out).toContain(AMOUNT);
    expect(out).not.toContain('12.35<');
  });
  it('shows the exact amount in the cancel dialog', () => {
    const out = renderToString(
      <CancelRequest portal={portal} approval={{ ...approval, makerUserId: 'TEST-checker' }} me="TEST-checker" onDone={noop} />,
    );
    expect(out).toContain(AMOUNT);
  });
});
