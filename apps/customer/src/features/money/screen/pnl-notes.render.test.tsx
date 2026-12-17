import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import { setDefaultPoller, type Poller } from '../../../data/poll';
import { TestResourceProvider, type Resource } from '../../../shared/resource';
import { TestSessionProvider } from '../../session';
import type { LotBook } from './pnl-model';
import Pnl from './pnl/Pnl';

const LOADING = { status: 'loading' as const };
const reads = { book: LOADING as unknown, missing: LOADING as unknown };
const testPoller: Poller = {
  source: ((key: string) => ({
    subscribe: () => () => undefined,
    getSnapshot: () => {
      if (key.startsWith('tax-lot-book:')) return reads.book;
      if (key.startsWith('tax-missing-basis:')) return reads.missing;
      return LOADING;
    },
  })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
const reload = () => undefined;
const sessionApi = { rest: () => new Promise(() => undefined), call: () => new Promise(() => undefined) };

beforeEach(() => setDefaultPoller(testPoller));
afterEach(() => setDefaultPoller(null));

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
const words = () =>
  renderToString(
    <TestSessionProvider value={{ userId: 'u-pnl', api: sessionApi }}>
      <TestResourceProvider value={<T,>() => ({ resource: LOADING as Resource<T>, reload })}>
        <Pnl />
      </TestResourceProvider>
    </TestSessionProvider>,
  ).replace(/<[^>]*>/g, '');

describe('the notes on profit and loss are plain words (#13190)', () => {
  it('says the venue account and the spaces could not be read, with no service code', () => {
    reads.book = { status: 'ready', data: BOOK };
    const page = words();
    expect(page).toContain('Your venue account could not be read just now');
    expect(page).toContain('Moves to and from your spaces are not shown here right now');
    expect(page).not.toContain('tax.');
  });

  it('adds nothing to the missing cost note when its refusal has no reference', () => {
    reads.book = { status: 'ready', data: BOOK };
    reads.missing = { status: 'refused', code: 'tax.something_never_seen' };
    expect(words()).not.toContain('undefined');
  });
});
