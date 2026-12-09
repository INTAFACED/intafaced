import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
// A review dialog is closed until it is clicked, and there is no browser here. Draw the review body in place so the
// test sees what the merchant would see inside the dialog. `PortalReview` is the real one: it supplies the exact scope.
vi.mock('../components', async (original) => {
  const real = await original<typeof import('../components')>();
  return {
    ...real,
    ReviewedAction: ({ review }: { review?: ReactNode }) => <div data-review>{review}</div>,
    // A page on its Volt template confirms through `volt/Review`, which draws its review only while it is open: open it here.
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

// TEST DATA: the amount has six decimals so a compact "12.35" can be told from the exact "12.345678".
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
      <ApprovalDecision portal={portal} approval={approval} me="TEST-checker" role="finance" now={Date.now()} onDone={noop} />,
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
