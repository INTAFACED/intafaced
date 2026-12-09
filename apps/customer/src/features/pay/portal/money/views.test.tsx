import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
// A review dialog is closed until clicked and there is no browser here: draw its body in place.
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
// The same for a page on its Volt template, whose review opens in the kit's sheet.
vi.mock('../volt/Review', async () => {
  const { ExactMoneyScope } = await import('../ui/ExactMoneyScope');
  return {
    Review: ({ review, title }: { review?: ReactNode; title: string }) => (
      <div data-review={title}>
        <ExactMoneyScope>{review}</ExactMoneyScope>
      </div>
    ),
  };
});

import type { Resource } from '../../../../shared/resource';
import type { PortalApi } from '../api';
import { withMoneyAccess } from '../access/money-test-kit';
import { PayoutDetailView } from './Payouts';
import { TierLadder } from './Limits';
import type { Approval, HaltStatus, Settlement, Usage } from '../schemas';
import type { PayPayoutLifecycle as Lifecycle } from '@intafaced/contracts/pay-portal-reads';

// Everything below is TEST DATA written for these tests. None of it is a real merchant, customer or amount.
const NOW = Date.parse('2026-10-15T12:00:00.000Z');
const ME = 'TEST-me';
const ready = <T,>(data: T): Resource<T> => ({ status: 'ready', data });
const noop = () => undefined;
const portal = { userId: ME } as PortalApi;
const DEST = { railId: 'crypto-native', destinationKind: 'crypto', destinationMasked: '0x7a3f…4421' };
const approval = (patch: Partial<Approval>): Approval => ({
  approvalId: 'cc000001-0000-4000-8000-000000000001',
  merchantId: '11111111-1111-4111-8111-111111111111',
  settlementId: 'bb000002-0000-4000-8000-000000000002',
  amount: '12.345678',
  assetCode: 'USDT',
  payloadHash: `sha256:${'a'.repeat(64)}`,
  status: 'pending',
  makerUserId: 'TEST-maker',
  checkerUserId: null,
  createdAt: '2026-10-15T09:00:00.000Z',
  decidedAt: null,
  expiresAt: '2026-10-16T09:00:00.000Z',
  ...DEST,
  ...patch,
});
const settlement = (patch: Partial<Settlement> = {}): Settlement => ({
  id: 'bb000002-0000-4000-8000-000000000002',
  merchantId: '11111111-1111-4111-8111-111111111111',
  window: 'TEST-2026-W40',
  assetId: 'USDT',
  gross: '1000',
  fees: '15',
  net: '985',
  payoutMethod: 'crypto-native',
  payoutRef: 'TEST-tx-0xabc',
  status: 'paid_out',
  createdAt: '2026-10-01T09:00:00.000Z',
  sentAt: '2026-10-05T09:00:00.000Z',
  settledAt: '2026-10-05T10:00:00.000Z',
  ...patch,
});
const noHalts = ready<HaltStatus>({ readable: true, states: [] });
const noUsage = ready<Usage>({ merchantId: 'm', tierId: null, asOf: '2026-10-15T11:59:00.000Z', rows: [] });
// The payout lifecycle read is not released, so the page builds its trail from the settlement and every approval attempt.
const noLifecycle: Resource<Lifecycle> = {
  status: 'failed',
  failure: { ok: false, reason: 'error', code: 'pay.not_built', message: 'pay.not_built' },
};

describe('an approved payout is not a dead end', () => {
  const approved = approval({
    status: 'approved',
    checkerUserId: 'TEST-checker',
    decidedAt: '2026-10-15T10:00:00.000Z',
    expiresAt: '2026-10-17T10:00:00.000Z',
  });
  const posted = settlement({ status: 'posted', settledAt: null, sentAt: null, payoutMethod: null, payoutRef: null });
  const render = (role: 'owner' | 'finance' | null, approvals: Approval[] = [approved], usage: typeof noUsage = noUsage, held = true) =>
    renderToString(
      withMoneyAccess(
        <PayoutDetailView
          portal={portal}
          settlement={ready(posted)}
          lifecycle={noLifecycle}
          approvals={ready(approvals)}
          usage={usage}
          halts={noHalts}
          role={role}
          now={NOW}
          names={new Map()}
          readAt={null}
          reload={noop}
        />,
        held,
      ),
    );
  it('switches "Send this payout" off, with the reason, when the person cannot begin a payout', () => {
    const out = render('owner', [approved], noUsage, false).replace(/<!-- -->/g, '');
    expect(out).toContain('Send this payout');
    expect(out).toContain('Only the account owner can send payouts.');
    expect(out).not.toContain('href="/pay/payouts/new');
    expect(out).toMatch(/<button[^>]*disabled[^>]*>Send this payout/);
  });
});

/** One tier as svc-pay sends it: what a test does not name is the service's blank (no reserve, fee or payout fee). */

describe('the tier ladder', () => {
  it('says nothing is published rather than inventing a tier', () => {
    const out = renderToString(<TierLadder tiers={ready({ status: 'not_configured', ownTierId: null })} retry={noop} test={false} />);
    expect(out).toContain('No tiers are published to compare with.');
  });
});
