import { describe, expect, it, vi } from 'vitest';

describe('liquidation positionUpdated does not invent D3', () => {
  it('every liquidated publish, through both closer doors and any stored row, carries no D3 number or next funding', async () => {
    const loads: string[] = [];
    vi.resetModules();
    vi.doMock('./ladder-policy.test-harness.js', async (importOriginal) => {
      loads.push('harness');
      return importOriginal();
    });
    try {
      const stores = await import('./tick-stores.js');
      expect(Object.keys(stores).sort()).toEqual([
        'sqlFundingMarginApplier',
        'sqlFundingPeriodStore',
        'sqlLiquidationAttemptStore',
        'sqlLiquidationRungStore',
        'sqlPositionCloser',
        'sqlPositionReducer',
      ]);
      for (const over of [
        {},
        { side: 'short', liq_price: null },
        { margin_mode: 'cross', funding_paid: '-12.5', margin_current: '0' },
        { size: '0.001', entry_price: '123456.789', leverage: '10' },
      ]) {
        for (const door of ['announceLiquidated', 'markLiquidated'] as const) {
          const published: Array<{ type: string; payload: Record<string, unknown> }> = [];
          const row = {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            user_id: '11111111-1111-4111-8111-111111111111',
            market_id: 'm-perp',
            side: 'long',
            size: '2',
            entry_price: '50000',
            leverage: '5',
            margin_initial: '20000',
            margin_current: '150',
            margin_mode: 'isolated',
            funding_paid: '0',
            liq_price: '40000',
            symbol: 'BTC/USDT-PERP',
            ...over,
          };
          const sql = (() => Promise.resolve([row])) as never;
          const bus = { publish: async (type: string, payload: Record<string, unknown>) => void published.push({ type, payload }) };
          await stores.sqlPositionCloser(sql, bus as never)[door]!(row.id, { liquidationId: 'liq-1', reason: 'test' });
          expect(published, `${door} ${JSON.stringify(over)}`).toHaveLength(1);
          const { payload } = published[0]!;
          expect(payload).toMatchObject({ status: 'liquidated', markPrice: null, unrealizedPnl: null });
          expect(JSON.stringify(payload)).not.toMatch(/maintenanceBps|maintenanceMargin|nextFunding|uptoDepthBps/);
        }
      }
      expect(loads).toEqual([]);
    } finally {
      vi.doUnmock('./ladder-policy.test-harness.js');
      vi.resetModules();
    }
  });
});
