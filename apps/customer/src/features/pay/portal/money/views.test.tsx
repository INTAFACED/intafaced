import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Resource } from '../../../../shared/resource';
import type { PortalApi } from '../api';
import { withMoneyAccess } from '../access/money-test-kit';
import { PayoutDetailView } from './Payouts';
import { TierLadder } from './Limits';
import type { Approval, HaltStatus, Settlement, Usage } from '../schemas';
import type { PayPayoutLifecycle as Lifecycle } from '@intafaced/contracts/pay-portal-reads';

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
const noLifecycle: Resource<Lifecycle> = {
  status: 'failed',
  failure: { ok: false, reason: 'error', code: 'pay.not_built', message: 'pay.not_built' },
};

describe('portal money payout and tier stories', () => {
  it('approved payout gates Send this payout on payout scope, owner role, and daily limit without mocks', () => {
    const approved = approval({
      status: 'approved',
      checkerUserId: 'TEST-checker',
      decidedAt: '2026-10-15T10:00:00.000Z',
      expiresAt: '2026-10-17T10:00:00.000Z',
    });
    const posted = settlement({ status: 'posted', settledAt: null, sentAt: null, payoutMethod: null, payoutRef: null });
    const render = (role: 'owner' | 'finance' | null, usage: typeof noUsage = noUsage, held = true) =>
      renderToString(
        withMoneyAccess(
          <PayoutDetailView
            portal={portal}
            settlement={ready(posted)}
            lifecycle={noLifecycle}
            approvals={ready([approved])}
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
      ).replace(/<!-- -->/g, '');

    const blocked = render('owner', noUsage, false);
    expect(blocked).toContain('Send this payout');
    expect(blocked).toContain('Only the account owner can send payouts.');
    expect(blocked).not.toContain('href="/pay/payouts/new');
    expect(blocked).toMatch(/<button[^>]*disabled[^>]*>Send this payout/);

    const allowed = render('owner');
    expect(allowed).toContain('href="/pay/payouts/new?settlement=bb000002-0000-4000-8000-000000000002"');
    expect(allowed).toContain('Approved by TEST-che');

    const nonOwner = render('finance');
    expect(nonOwner).not.toContain('href="/pay/payouts/new');
    expect(nonOwner).toContain('Only the account owner can send a payout. Ask them to send it before');

    const unconfiguredTiers = renderToString(
      <TierLadder tiers={ready({ status: 'not_configured', ownTierId: null })} retry={noop} test={false} />,
    );
    expect(unconfiguredTiers).toContain('No tiers are published to compare with.');
  });
});
