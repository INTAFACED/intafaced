import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import type { ReactElement } from 'react';
import type { ApiResult } from '../../../../shared/api';
import type { Resource } from '../../../../shared/resource';
import { PaymentDetailView } from './Payments';
import * as p from '../schemas';
import { withMoneyAccess } from '../access/money-test-kit';
const html = (node: ReactElement) => renderToString(node);
const ready = <T,>(data: T): Resource<T> => ({ status: 'ready', data });
type Refusal = Extract<ApiResult<never>, { ok: false }>;
const refusal = (code: string, status: number, reason: Refusal['reason'] = 'forbidden'): Refusal => ({
  ok: false,
  reason,
  message: code,
  code,
  status,
});
const failed = (code: string, status: number, reason: Refusal['reason'] = 'forbidden'): Resource<never> => ({
  status: 'failed',
  failure: refusal(code, status, reason),
});
const down = failed('', 503, 'unreachable');
const noop = () => undefined;
const payment = (patch: Partial<p.Payment> = {}): p.Payment => ({
  id: 'aa000001-0000-4000-8000-000000000001',
  merchantId: '11111111-1111-4111-8111-111111111111',
  profileId: null,
  amount: '125.5',
  assetId: 'USDT',
  method: 'TEST-method',
  railAdapter: 'crypto-native',
  railRef: 'TEST-rail-0001',
  status: 'captured',
  capturedAmount: '125.5',
  refundedAmount: '20',
  createdAt: '2026-10-14T09:00:00.000Z',
  ...patch,
});
describe('payment detail (P07)', () => {
  const ev = (event: string, payload: Record<string, unknown>, ts: string): p.PaymentEvent => ({
    id: 'ee000001-0000-4000-8000-000000000001',
    event,
    payload,
    railEventId: null,
    ts,
  });
  const events = [
    ev(
      'created',
      { amount: '125.5', customerRef: 'TEST-cust-001', instrument: { kind: 'token', token: 'tok_TEST_must_never_show' } },
      '2026-10-14T09:00:00.000Z',
    ),
    ev('rail.authorize', { raw: 'rail internals' }, '2026-10-14T09:00:30.000Z'),
    ev('captured', { amount: '125.5', ledgerTxId: 'TEST-ledger-tx-1' }, '2026-10-14T09:01:00.000Z'),
    ev('refund.posted', { refundId: 'TEST-refund-1', amount: '20' }, '2026-10-14T10:00:00.000Z'),
    ev('refunded', { refundId: 'TEST-refund-1', amount: '20' }, '2026-10-14T10:00:01.000Z'),
    ev('settled', { settlementId: 'bb000002-0000-4000-8000-000000000002' }, '2026-10-14T12:00:00.000Z'),
  ];
  const view = (patch: Partial<Parameters<typeof PaymentDetailView>[0]> = {}, held = true) =>
    html(
      withMoneyAccess(
        <PaymentDetailView
          payment={ready(payment())}
          history={ready(events)}
          refunds={down}
          activity={[]}
          dispute={null}
          retry={noop}
          {...patch}
        />,
        held,
      ),
    );
  it('counts confirmations while an open payment waits for them, with their as-of, and not once it has moved on (J-merchant-05 #4)', () => {
    const confirmations = { seen: 2, required: 6, asOf: '2026-10-14T09:00:40.000Z' };
    const waiting = view({ payment: ready(payment({ status: 'created', confirmations })) });
    expect(waiting).toContain('data-testid="payment-confirmations"');
    expect(waiting).toContain('Waiting for confirmations: 2 of 6,');
    expect(waiting).toContain('as of');
    const moved = view({ payment: ready(payment({ status: 'captured', confirmations })) });
    expect(moved).not.toContain('payment-confirmations');
    expect(view()).not.toContain('payment-confirmations');
  });
  it('says plainly when the fee was not recorded, and offers no Refund once everything is refunded', () => {
    const out = view({ payment: ready(payment({ pricingSnapshot: null, refundedAmount: '125.5', status: 'refunded' })) });
    expect(out).toContain('The fee taken is shown on the settlement.');
    expect(out).not.toContain('/pay/refunds/new');
  });
});
