import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import type { LotBook } from './pnl-model';
import type { PerpRead } from './pnl-perps-source';

const reads = vi.hoisted(() => ({
  book: { status: 'empty' } as unknown,
  value: { status: 'loading' } as unknown,
  perps: { status: 'none' } as unknown,
}));
vi.mock('./pnl-source', async (original) => ({
  ...(await original<typeof import('./pnl-source')>()),
  useLotBook: () => reads.book,
  useMissingBasis: () => ({ status: 'loading' }),
  useBasisOverride: () => ({}),
  useSaveLotChoice: () => async () => ({ ok: true }),
  useVenuePrices: () => new Map(),
  usePnlOverTime: () => ({ status: 'loading' }),
  useValueOverTime: () => reads.value,
}));
vi.mock('./pnl-perps-source', () => ({ useVenuePerps: () => reads.perps }));
vi.mock('./portfolio-source', async (original) => ({
  ...(await original<typeof import('./portfolio-source')>()),
  useMoneyPortfolio: () => ({ status: 'loading' }),
}));
vi.mock('./deps', async (original) => ({
  ...(await original<typeof import('./deps')>()),
  useTickers: () => ({ status: 'loading' }),
}));

import Pnl from './pnl/Pnl';

const BOOK: LotBook = {
  method: 'FIFO',
  preview: false,
  choices: { status: 'saved', accountMethod: null, assetMethods: [], days: [], picks: [], includeTransfers: null },
  indicator: 'indicator_not_tax_advice',
  assets: [{ assetId: asAssetId('BTC'), openQty: '0.005', openCostUsd: '230.13', held: '0.005', uncountedQty: '0' }],
  sales: [],
  lots: [
    {
      id: 'lot:a:BTC',
      assetId: asAssetId('BTC'),
      acquiredAt: '2026-12-09T10:00:00.000Z',
      source: 'trade',
      qty: '0.005',
      remaining: '0.005',
      costUsd: '230.13',
      remainingCostUsd: '230.13',
      valuedAt: null,
      daysHeld: 2,
      termClass: null,
      counted: true,
    },
  ],
  realizedUsd: null,
  includeTransfers: true,
  feesUsd: '0.23',
  termRule: { status: 'unset', code: 'tax.term_rule_unset' },
  residuals: [],
};

const TRADING: PerpRead = {
  status: 'ready',
  asOf: '2026-12-12T03:58:00.000Z',
  data: {
    open: [
      {
        symbol: 'BTC-PERP',
        side: 'long',
        size: '0.15',
        entryPrice: '45210',
        markPrice: '46923',
        costUsd: '6781.5',
        worthUsd: '7038.45',
        unrealisedUsd: '256.95',
        ratio: '0.0378899',
        times: '5',
      },
    ],
    closed: [{ id: 'f1', symbol: 'ETH-PERP', side: 'long', at: '2026-12-05T10:00:00.000Z', realisedUsd: '265' }],
    unrealisedUsd: '256.95',
    realisedUsd: '265',
    feesUsd: '1.2',
  },
};

const page = () => renderToString(<Pnl />);
const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

describe('/money/pnl counts the venue’s perpetuals', () => {
  // Catches: a trading account with an open or closed perpetual seeing "No trades to measure yet" and a result without it; the page reads perps from the venue beside the tax lot book, and no type ties the two.
  it('shows an open perpetual long in the result and Open, and a closed one with its realised result in Closed', () => {
    reads.book = { status: 'empty' };
    reads.perps = TRADING;
    const html = page();
    const text = words(html);
    expect(text).not.toContain('No trades to measure yet');
    expect(text).toContain('BTC-PERP');
    expect(text).toContain('Long 5×');
    expect(html).toMatch(/data-figure="unrealised"[^>]*>(<[^>]*>)*\+\$256\.95/);
    expect(html).toContain('href="/trade/perps?symbol=BTC-PERP"');

    reads.book = { status: 'ready', data: BOOK };
    const withBook = words(page());
    expect(withBook).toContain('ETH-PERP long closed');
    expect(withBook).toMatch(/Closed\s*1\s*Realised \+\$265\.00/);
  });
});
