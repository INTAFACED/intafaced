import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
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
    Review: ({ review, title }: { review?: ReactNode; title: string }) => (
      <div data-review={title}>
        <ExactMoneyScope>{review}</ExactMoneyScope>
      </div>
    ),
  };
});

import type { Resource } from '../../../../shared/resource';
import type { PortalApi } from '../api';
import { ApprovalDecision } from './Approvals';
import { TierLadder } from './Limits';
import { TierFeeTable } from './Pricing';
import {
  merchantTierListSchema,
  type MerchantTierList as TierList,
  type MerchantTierSummary as TierSummary,
} from '@intafaced/contracts/merchant-control';
import type { Approval } from '../schemas';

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



describe('approval review', () => {
  const decide = (remaining: string | null) =>
    renderToString(
      <ApprovalDecision
        portal={portal}
        approval={approval({ amount: '965.55' })}
        me="TEST-checker"
        role="finance"
        now={NOW}
        remaining={remaining}
        onDone={noop}
      />,
    );
  it('warns before approving more than is left of today’s payout limit, with the exact amount left', () => {
    const out = decide('200').replace(/<!-- -->/g, '');
    expect(out).toContain('more than you have left of today’s payout limit (<span>200.00 ');
    expect(out).toContain('class="lt-stale"');
  });
});









const tier = (t: Pick<TierSummary, 'id' | 'name' | 'caps'> & Partial<TierSummary>): TierSummary => ({
  archetype: 'standard',
  reserve: null,
  fees: [],
  payoutFee: null,
  version: '1',
  ...t,
});

describe('the tier ladder', () => {
  const caps = [{ kind: 'per_payment' as const, assetCode: 'USDT', limit: '5000' }];
  const list = (patch: Partial<Extract<TierList, { status: 'configured' }>> = {}): Resource<TierList> =>
    ready({
      status: 'configured',
      ownTierId: 'a',
      tiers: [
        tier({ id: 'a', name: 'Standard (test)', caps, reserve: { rollingReserveBps: 500, holdDays: 7 } }),
        tier({ id: 'b', name: 'Growth (test)', caps: [{ kind: 'per_payment', assetCode: 'USDT', limit: '25000' }] }),
      ],
      ...patch,
    });
  it('says nothing is published rather than inventing a tier', () => {
    const out = renderToString(<TierLadder tiers={ready({ status: 'not_configured', ownTierId: null })} retry={noop} test={false} />);
    expect(out).toContain('No tiers are published to compare with.');
  });
});

describe('the tier fee table (M-money-out-06)', () => {
  const caps = [
    { kind: 'per_payment' as const, assetCode: 'USDT', limit: '5000' },
    { kind: 'beneficiaries_per_day' as const, limit: 3 },
  ];
  const fee = {
    assetCode: 'USDT',
    bands: [
      { fromAmount: '0', feeBps: 250, flatFee: null },
      { fromAmount: '10000', feeBps: 150, flatFee: '0.3' },
    ],
    roundingBeneficiary: 'platform' as const,
    minFee: '0.5',
    maxFee: null,
    version: '1',
  };
  const table = (tiers: Extract<TierList, { status: 'configured' }>['tiers'], ownTierId: string | null = 'a') =>
    renderToString(<TierFeeTable tiers={ready({ status: 'configured', ownTierId, tiers })} retry={noop} />).replace(/<!-- -->/g, '');
  const rowOf = (out: string, id: string) => {
    const start = out.indexOf(`data-testid="tier-fee-${id}"`);
    return out.slice(start, out.indexOf('</tr>', start));
  };




  it('a tier with an empty fee list or an unpublished payout fee reads "Not set" and never free', () => {
    const out = table([tier({ id: 'a', name: 'TEST A', caps }), tier({ id: 'c', name: 'TEST C', caps, fees: [fee] })], null);
    expect(rowOf(out, 'a-none').match(/Not set/g)).toHaveLength(2);
    expect(rowOf(out, 'c-USDT').match(/Not set/g)).toHaveLength(1);
    const wire = (t: object) => ({
      status: 'configured',
      ownTierId: null,
      tiers: [{ ...tier({ id: 'test-b', name: 'TEST B', caps }), ...t }],
    });
    expect(merchantTierListSchema.safeParse(wire({ fees: undefined })).success).toBe(false);
    expect(merchantTierListSchema.safeParse(wire({ fees: [fee], payoutFee: { kind: 'charged_later' } })).success).toBe(false);
    expect(merchantTierListSchema.safeParse(wire({ fees: [fee] })).success).toBe(true);
    expect(out).not.toContain('Not charged');
    expect(out).not.toContain('your tier');
    expect(out).not.toMatch(/0\.00%|Free/);
  });


});
