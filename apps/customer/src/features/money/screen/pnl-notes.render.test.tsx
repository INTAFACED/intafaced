import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import type { LotBook } from './pnl-model';

const reads = vi.hoisted(() => ({ book: {} as unknown, missing: { status: 'loading' } as unknown }));
vi.mock('./pnl-source', async (original) => ({
  ...(await original<typeof import('./pnl-source')>()),
  useLotBook: () => reads.book,
  useMissingBasis: () => reads.missing,
  useBasisOverride: () => ({}),
  useSaveLotChoice: () => async () => ({ ok: true }),
  useVenuePrices: () => new Map(),
  usePnlOverTime: () => ({ status: 'loading' }),
  useValueOverTime: () => ({ status: 'loading' }),
}));
vi.mock('./portfolio-source', async (original) => ({
  ...(await original<typeof import('./portfolio-source')>()),
  useMoneyPortfolio: () => ({ status: 'loading' }),
}));
vi.mock('./deps', async (original) => ({
  ...(await original<typeof import('./deps')>()),
  useTickers: () => ({ status: 'loading' }),
}));
vi.mock('./pnl-history-source', () => ({ useVenueIsTest: () => true, useTradingHistory: () => ({ status: 'none' }) }));
vi.mock('./pnl-perps-source', () => ({ useVenuePerps: () => ({ status: 'none' }) }));

import Pnl from './pnl/Pnl';

const BOOK: LotBook = {
  method: 'FIFO',
  preview: false,
  choices: { status: 'saved', accountMethod: null, assetMethods: [], days: [], picks: [], includeTransfers: null },
  indicator: 'indicator_not_tax_advice',
  assets: [{ assetId: asAssetId('BTC'), openQty: '1', openCostUsd: '200', held: '1', uncountedQty: '0' }],
  sales: [],
  lots: [
    {
      id: 'lot:a:BTC',
      assetId: asAssetId('BTC'),
      acquiredAt: '2026-10-20T10:00:00.000Z',
      source: 'trade',
      qty: '1',
      remaining: '1',
      costUsd: '200',
      remainingCostUsd: '200',
      valuedAt: null,
      daysHeld: 0,
      termClass: null,
      counted: true,
    },
  ],
  realizedUsd: null,
  includeTransfers: true,
  feesUsd: '0',
  termRule: { status: 'unset', code: 'tax.term_rule_unset' },
  residuals: [],
  spaces: { status: 'unavailable', code: 'tax.own_spaces_unavailable' },
  venue: { status: 'unavailable', code: 'tax.venue_unavailable' },
};
const words = (search: string) => renderToString(<Pnl search={search} />).replace(/<[^>]*>/g, '');

describe('the notes on profit and loss are plain words (#13190)', () => {
  it('says the venue account and the spaces could not be read, with no service code', () => {
    reads.book = { status: 'ready', data: BOOK };
    const page = words('?sheet=method') + words('?asset=BTC');
    expect(page).toContain('Your venue account could not be read just now');
    expect(page).toContain('Moves to and from your spaces are not shown here right now');
    expect(page).not.toContain('tax.');
  });

  it('adds nothing to the missing cost note when its refusal has no reference', () => {
    reads.book = { status: 'ready', data: BOOK };
    reads.missing = { status: 'refused', code: 'tax.something_never_seen' };
    expect(words('?asset=BTC')).not.toContain('undefined');
  });
});
