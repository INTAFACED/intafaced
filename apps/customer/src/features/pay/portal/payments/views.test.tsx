import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
// Server rendering has no external store snapshot for the language preference; read it directly.
vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
// `null` is "no business frame" (the service's own canRespond decides); otherwise the role's answer to `disputes.respond`.
let respondRole: boolean | null = null;
vi.mock('../access/MerchantAccess', async (original) => {
  const real = await original<typeof import('../access/MerchantAccess')>();
  return {
    ...real,
    useOptionalMerchantAccess: () =>
      respondRole === null ? null : { can: (need: string) => (need === 'disputes.respond' ? respondRole : true) },
  };
});
import type { ReactElement } from 'react';
import type { Resource } from '../../../../shared/resource';
import { CustomerDetailView, CustomersView } from './Customers';
import type { ListState } from '../hooks';
import * as p from '../schemas';
const html = (node: ReactElement) => renderToString(node);
const ready = <T,>(data: T): Resource<T> => ({ status: 'ready', data });
const noop = () => undefined;
const fresh = { asOf: '2026-10-15T10:00:00.000Z', lagSeconds: 4 };
const series: p.Series = {
  merchantId: 'm',
  freshness: fresh,
  points: [
    { day: '2026-10-14', assetCode: 'USDT', volume: '300', feeRevenue: '3' },
    { day: '2026-10-15', assetCode: 'USDT', volume: '1200.25', feeRevenue: '12.0025' },
  ],
};
describe('customers', () => {
  const customer = (patch: Partial<p.Customer> = {}): p.Customer => ({
    customerRef: 'cust-42',
    paymentCount: 3,
    subscriptionCount: 1,
    mandateCount: 0,
    firstSeenAt: '2026-09-01T09:30:00.000Z',
    lastSeenAt: '2026-10-14T10:05:00.000Z',
    totals: [{ assetId: 'USDT', capturedAmount: '300.5', refundedAmount: '0', paymentCount: 3 }],
    ...patch,
  });
  const sum = ready({ customerCount: 10, activeSinceCount: 4, repeatCustomerCount: 3, activeSince: '2026-09-15T00:00:00.000Z' });
  const render = (l: ListState<p.Customer>, search = '') =>
    html(<CustomersView summary={sum} list={l} search={search} setSearch={noop} loadMore={noop} retry={noop} />);
  it('shows a detail page with lifetime tiles and recent payments', () => {
    const detail: p.CustomerDetail = {
      ...customer(),
      recentPayments: [
        {
          paymentId: '99999999-aaaa-bbbb-cccc-dddddddddddd',
          status: 'captured',
          assetId: 'USDT',
          amount: '100',
          createdAt: '2026-10-14T10:05:00.000Z',
        },
      ],
    };
    const series = ready({
      customerRef: 'TEST-cust-001',
      bucket: 'day',
      from: '2026-09-18',
      to: '2026-10-18',
      items: [
        { period: '2026-10-17', assetCode: 'USDT', count: 2, volume: '50.25' },
        { period: '2026-10-12', assetCode: 'USDT', count: 1, volume: '10' },
        { period: '2026-09-25', assetCode: 'USDT', count: 1, volume: '7.5' },
      ],
      nextCursor: null,
    });
    const out = html(<CustomerDetailView customer={ready(detail)} series={series} today="2026-10-17" reload={noop} />);
    expect(out).toContain('Lifetime totals');
    expect(out).toContain('300.5');
    expect(out).toContain('Recent payments');
    expect(out).toContain('Paid');
    expect(out).toContain('Daily volume and payment count');
    expect(out).toContain('60.25');
    expect(out).toContain('67.75');
    // The daily table counts whole days, so it shows a date and never a made-up hour.
    expect(out).toMatch(/<time dateTime="2026-10-17T00:00:00.000Z"[^>]*lang="en"[^>]*>Oct 17, 2026<\/time>/);
    expect(out).not.toMatch(/12:00\s?AM/);
    expect(out).toContain('href="/pay/payments/99999999-aaaa-bbbb-cccc-dddddddddddd"');
  });
});
