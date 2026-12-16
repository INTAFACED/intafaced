import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import { setDefaultPoller, type Poller } from '../../../data/poll';
import { TestResourceProvider, type Resource } from '../../../shared/resource';
import { TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import type { LotBook } from './pnl-model';
import type { PerpRead } from './pnl-perps-source';
import Pnl from './pnl/Pnl';

const OWNER = '0x1111111111111111111111111111111111111111';
const LOADING = { status: 'loading' as const };
const reads: { book: unknown; value: unknown; perps: PerpRead } = {
  book: { status: 'empty' },
  value: LOADING,
  perps: { status: 'none' },
};
const testPoller: Poller = {
  source: ((key: string) => ({
    subscribe: () => () => undefined,
    getSnapshot: () => {
      if (key.startsWith('tax-lot-book:')) return reads.book;
      if (key.startsWith('bank-value-over-time:')) return reads.value;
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
const testWallet = {
  status: 'connected' as const,
  address: OWNER,
  chainId: 84532,
  guard: null,
  connected: null,
  wallets: [],
  problem: null,
  connect: async () => undefined,
  disconnect: () => undefined,
  switchNetwork: async () => undefined,
  sign: async () => ({ status: 'rejected' as const }),
};

beforeEach(() => setDefaultPoller(testPoller));
afterEach(() => setDefaultPoller(null));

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

const perpsResource = (): Resource<unknown> => {
  if (reads.perps.status === 'ready') return { status: 'ready', data: { book: reads.perps.data, asOf: reads.perps.asOf } };
  if (reads.perps.status === 'none') return { status: 'ready', data: null };
  if (reads.perps.status === 'failed') return { status: 'failed', failure: { ok: false, reason: 'error', message: reads.perps.message } };
  return LOADING;
};
const page = () =>
  renderToString(
    <TestSessionProvider value={{ userId: 'u-pnl', api: sessionApi }}>
      <TestWalletProvider value={testWallet}>
        <TestResourceProvider
          value={<T,>(_load: unknown, key: string) => ({
            resource: (typeof key === 'string' && key.startsWith('pnl-perps:') ? perpsResource() : LOADING) as Resource<T>,
            reload,
          })}
        >
          <Pnl />
        </TestResourceProvider>
      </TestWalletProvider>
    </TestSessionProvider>,
  );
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

  // Catches: nonnumeric ResultHero clipping inside giant app-hero nowrap text, TipKey shrinking below 44px as quiet key,
  // or P&L scroll tables missing keyboard focus/region semantics; types allow all of these class names.
  it('uses wrapping reason type for nonnumeric ResultHero, info variant for TipKey, and keyboard-focusable table regions', () => {
    reads.perps = { status: 'none' };
    reads.book = {
      status: 'ready',
      data: {
        ...BOOK,
        assets: [{ assetId: asAssetId('BTC'), openQty: '0.005', openCostUsd: null, held: '0.005', uncountedQty: '0' }],
        lots: [{ ...BOOK.lots[0]!, costUsd: null, remainingCostUsd: null }],
        residuals: ['tax.cost_basis_unavailable'],
      },
    };
    const unknownHtml = page();
    expect(unknownHtml).toMatch(/<p[^>]*data-testid="money-total"[^>]*class="app-pnlhero__reason"[^>]*data-figure="view"/);
    expect(unknownHtml).not.toMatch(/class="app-hero app-num"[^>]*data-figure="view"/);
    const tips = unknownHtml.match(/class="app-key app-key--quiet app-key--info"[^>]*data-testid="if-tip"/g) ?? [];
    expect(tips).toHaveLength(2);
    expect(unknownHtml).toContain('class="app-pnl-scroll" role="region" aria-label="Open positions" tabindex="0"');
    expect(unknownHtml).toContain('class="app-pnl-scroll" role="region" aria-label="Lots" tabindex="0"');

    reads.book = { status: 'empty' };
    reads.perps = TRADING;
    const numericHtml = page();
    expect(numericHtml).toMatch(/<p[^>]*data-testid="money-total"[^>]*class="app-hero app-num"[^>]*data-figure="view"/);
  });
});
