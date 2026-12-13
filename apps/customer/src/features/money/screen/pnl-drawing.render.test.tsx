import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import type { LotBook } from './pnl-model';
import type { PerpRead } from './pnl-perps-source';

const reads = vi.hoisted(() => ({
  book: { status: 'empty' } as unknown,
  value: { status: 'loading' } as unknown,
  perps: { status: 'none' } as unknown,
  history: { status: 'none' } as unknown,
  overTime: { status: 'loading' } as unknown,
}));
vi.mock('./pnl-source', async (original) => ({
  ...(await original<typeof import('./pnl-source')>()),
  useLotBook: () => reads.book,
  useMissingBasis: () => ({ status: 'loading' }),
  useBasisOverride: () => ({}),
  useSaveLotChoice: () => async () => ({ ok: true }),
  useVenuePrices: () => new Map(),
  usePnlOverTime: () => reads.overTime,
  useValueOverTime: () => reads.value,
}));
vi.mock('./pnl-perps-source', () => ({
  useVenuePerps: () => reads.perps,
  useVenueIsTest: () => true,
  useTradingHistory: () => reads.history,
}));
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
    closed: [
      {
        id: 'f1',
        symbol: 'ETH-PERP',
        side: 'long',
        at: '2026-12-05T10:00:00.000Z',
        realisedUsd: '265',
        proceedsUsd: '3165',
        costUsd: '2900',
      },
    ],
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
    expect(withBook).toMatch(/Closed\s*1, in USDC\s*Realised \+\$265\.00/);
    expect(withBook).toContain('5 Dec · proceeds 3,165.00, cost 2,900.00');
  });

  // Catches: an account holding a long told "No trades to measure yet" because the venue could not be read; a read's failure and an empty account are both "no perps" to the page, and no type parts them.
  it('never says there are no trades when the trading account could not be read', () => {
    reads.book = { status: 'empty' };
    reads.perps = { status: 'failed', retry: () => undefined } satisfies PerpRead;
    const text = words(page());
    expect(text).not.toContain('No trades to measure');
    expect(text).toContain('Couldn’t load your profit and loss');
    expect(text).toContain('Try again');
  });

  // Catches: a customer whose $1,000 deposit is their only money told "No trades to measure yet" with no sign of it; the empty page dropped Change in value, and only the custody-off journey reads it there.
  it('still shows the deposit and the worth in Change in value when there are no trades yet', () => {
    reads.book = { status: 'empty' };
    reads.perps = { status: 'none' } satisfies PerpRead;
    reads.value = {
      status: 'ready',
      data: {
        from: '2026-11-12T00:00:00.000Z',
        to: '2026-12-12T00:00:00.000Z',
        interval: '1d',
        points: [],
        bridge: {
          openingUsd: '0',
          depositsUsd: '1000',
          withdrawalsUsd: '0',
          feesUsd: '0',
          otherFlowsUsd: '0',
          marketMoveUsd: '0',
          closingUsd: '1000',
          missing: [],
        },
      },
    };
    const html = page();
    expect(words(html)).toContain('No trades to measure yet');
    expect(html).toMatch(/data-bridge="value"/);
    expect(html).toMatch(/data-leg="deposits"[^>]*data-usd="1000"|data-usd="1000"[^>]*data-leg="deposits"/);
    expect(html).toMatch(/data-leg="closing"[^>]*data-usd="1000"|data-usd="1000"[^>]*data-leg="closing"/);

    reads.value = { status: 'loading' };
    expect(page()).not.toContain('data-bridge="value"');
  });
});
