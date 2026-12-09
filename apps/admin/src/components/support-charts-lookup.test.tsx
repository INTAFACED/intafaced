import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SupportChartsLookup } from '@intafaced/contracts/support-charts-lookup';
import type { SupportChartsLookupView } from '@/lib/support/types';
import { ChartsLookupResult } from './support-charts-lookup';

const T = '22222222-2222-4222-8222-222222222222';
const OP = '33333333-3333-4333-8333-333333333333';
const USER = '11111111-1111-4111-8111-111111111111';
const ALERT = '44444444-4444-4444-8444-444444444444';
const AT = '2026-11-18T10:00:00.000Z';

const full: SupportChartsLookup = {
  ticketId: T,
  audit: { sequence: 4, agentId: OP, customerId: USER, at: AT },
  alerts: {
    status: 'read',
    more: false,
    items: [
      {
        id: ALERT,
        marketId: 'BTC-USDT',
        kind: 'price',
        condition: 'greater_than',
        targetPrice: '50000',
        status: 'fired',
        name: 'TEST breakout',
        source: 'mark',
        frequency: 'once',
        fireCount: 0,
        createdAt: AT,
        firedAt: AT,
        lastFiredAt: null,
        expiresAt: null,
      },
    ],
    history: {
      status: 'read',
      retentionDays: 7,
      more: false,
      items: [
        { alertId: ALERT, seq: 1, marketId: 'BTC-USDT', condition: 'greater_than', targetPrice: '50000', markPrice: '50010', firedAt: AT },
      ],
    },
  },
  layouts: {
    status: 'read',
    active: 'scalp',
    items: [
      {
        id: 'scalp',
        name: 'TEST scalp',
        symbol: 'BTC/USDT',
        interval: '1m',
        desk: { v: 1, preset: 'classic', order: ['markets', 'chart', 'book', 'trades'], widths: {} },
        savedAt: AT,
      },
    ],
  },
};
const ok = (lookup: SupportChartsLookup): SupportChartsLookupView => ({ asOf: AT, lookup: { kind: 'ok', data: lookup } });
const html = (v: SupportChartsLookupView | null) => renderToStaticMarkup(<ChartsLookupResult view={v} />);

describe('charts lookup panel (J-charts-desk-19 #1)', () => {
  it('a free-form layout shows its panel count and types, an unknown type included', () => {
    const grid = {
      id: 'grid',
      name: 'TEST grid',
      symbol: 'BTC/USDT',
      interval: '1m' as const,
      desk: {
        v: 2 as const,
        columns: 24 as const,
        panels: [
          { id: 'c', type: 'chart', settings: {}, grid: { x: 0, y: 0, w: 16, h: 10 } },
          { id: 'h', type: 'liquidity-heatmap', settings: {}, grid: { x: 16, y: 0, w: 8, h: 10 } },
        ],
      },
      savedAt: AT,
    };
    const out = html(ok({ ...full, layouts: { status: 'read', active: null, items: [grid] } }));
    expect(out).toContain('2 panels: chart, liquidity-heatmap');
  });
});
