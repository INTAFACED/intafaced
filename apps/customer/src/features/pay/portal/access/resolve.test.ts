import { describe, expect, it } from 'vitest';
import type { Resource } from '../../../../shared/resource';
import { authorityFromAccess } from './authority';
import { resolveAccess, type AccessInputs } from './resolve';
import type { MerchantRecord } from '../schemas';
import type { Membership, MyAccess } from './schemas';

// TEST DATA: none of these people, businesses or ids is real.
const ME = '22222222-2222-4222-8222-222222222222';
const MERCHANT = '11111111-1111-4111-8111-111111111111';
const record = (patch: Partial<MerchantRecord> = {}): MerchantRecord => ({
  id: MERCHANT,
  userId: ME,
  mode: 'gateway',
  status: 'active',
  kybStatus: 'approved',
  kybRef: null,
  feeBps: null,
  ...patch,
});
const ready = <T>(data: T): Resource<T> => ({ status: 'ready', data });
const failure = (reason: 'not_mounted' | 'forbidden' | 'unreachable', code?: string) =>
  ({ status: 'failed', failure: { ok: false, reason, message: 'x', ...(code ? { code } : {}) } }) as Resource<never>;
const notLive = failure('not_mounted');
const membership = (patch: Partial<Membership> = {}): Membership => ({
  merchantId: MERCHANT,
  role: 'owner',
  status: 'active',
  kybStatus: 'approved',
  verified: true,
  sessionInteractive: true,
  mode: 'gateway',
  displayName: 'TEST Coffee',
  legalName: 'TEST Coffee Ltd',
  capabilities: { 'payments.read': true, 'payout.request': true },
  pricingVisibility: 'full',
  ...patch,
});
const inputs = (patch: Partial<AccessInputs> = {}): AccessInputs => ({
  sessionUserId: ME,
  myAccess: notLive as Resource<MyAccess>,
  merchant: ready<MerchantRecord | null>(null),
  team: failure('forbidden', 'pay.merchant_ops_not_merchant') as AccessInputs['team'],
  ...patch,
});

describe('the authority the older tools need', () => {
  it('is made only for the account owner, with write scopes only when the session can write', () => {
    const owner = resolveAccess(inputs({ merchant: ready(record()) }));
    // Identity gives an owner session pay:read, pay:write and pay:onboard only: no refund and no payout.
    expect(authorityFromAccess(owner, ME, new Set(['pay:read', 'pay:write', 'pay:onboard']))).toMatchObject({
      merchantId: MERCHANT,
      userId: ME,
      scopes: ['pay:read', 'pay:write'],
    });
    // The same owner, in a session that does carry them, holds them. The role alone never does.
    expect(authorityFromAccess(owner, ME, new Set(['pay:read', 'pay:write', 'pay:refund', 'pay:payout']))?.scopes).toEqual([
      'pay:read',
      'pay:write',
      'pay:refund',
      'pay:payout',
    ]);
    expect(authorityFromAccess(owner, ME)?.scopes).toEqual(['pay:read', 'pay:write']);
    const readOnly = resolveAccess(inputs({ myAccess: ready({ memberships: [membership({ sessionInteractive: false })] }) }));
    expect(authorityFromAccess(readOnly, ME)?.scopes).toEqual(['pay:read']);
  });
});
