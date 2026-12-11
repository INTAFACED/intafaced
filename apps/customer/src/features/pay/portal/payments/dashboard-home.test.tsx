import { renderToString } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';
import { LayoutDashboardView } from './DashboardHome';
import { type Snapshot } from '../schemas';
import type { DashboardData } from './Dashboard';
import { withMoneyAccess } from '../access/money-test-kit';
vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
const snapshot: Snapshot = {
  merchantId: 'TEST',
  window: { kind: 'preset', preset: 'rolling_30d' },
  freshness: { asOf: '2026-10-16T00:00:00Z', lagSeconds: 2 },
  balances: [{ assetCode: 'USDT', available: '9007199254740993.123456789123456789', clearing: '1.5' }],
  paymentCount: 0,
  statusMix: [],
  captured: [],
  refunded: [],
  net: [],
  settlements: [],
  averagePayment: [],
  largestPayment: [],
  linkUsage: { linksUsed: 0, paymentsViaLinks: 0 },
  feeRevenue: [],
  conversionVolume: null,
};
const ready = { status: 'ready', data: snapshot } as const;
const data: DashboardData = {
  today: ready,
  rolling_7d: ready,
  rolling_30d: ready,
  series: { status: 'ready', data: { merchantId: 'TEST', freshness: snapshot.freshness, points: [] } },
};
const noop = () => undefined;
const view = (patch: Partial<Parameters<typeof LayoutDashboardView>[0]> = {}, held = true) =>
  renderToString(
    withMoneyAccess(
      <LayoutDashboardView
        frame={{ title: 'TEST overview', description: 'TEST purpose', state: { kind: 'ready' } }}
        merchant={null}
        role="owner"
        data={data}
        retry={noop}
        todayDay="2026-10-16"
        activity={<p>TEST activity</p>}
        {...patch}
      />,
      held,
    ),
  );
describe('portal overview', () => {
  it('names the UTC day beside the Today tiles', () => {
    expect(view()).toContain('Today (UTC): Oct 16, 2026');
  });
  it('renders one selected headline balance and offers an asset selector', () => {
    const multi = { ...snapshot, balances: [...snapshot.balances, { assetCode: 'USD', available: '25', clearing: '0' }] };
    const out = view({ data: { ...data, today: { status: 'ready', data: multi } } });
    expect(out.match(/data-testid="plo-balance-amount"/g)).toHaveLength(1);
    expect(out).toContain('Balance asset');
    expect(out).toContain('9,007,199,254,740,993.12');
    expect(out).not.toContain('123456789123456789');
  });
});

