import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import { setDefaultPoller, type Poller } from '../../../data/poll';
import { savePreferences } from '../../../shared/preferences';
import { TestResourceProvider, type Resource } from '../../../shared/resource';
import { TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import type { LotBook } from './pnl-model';
import type { PerpRead } from './pnl-perps-source';
import type { PnlOverTime } from './pnl-time-model';
import type { BankValueOverTime } from './value-time-model';
import Pnl from './pnl/Pnl';

function expectTableGroup(html: string, label: string) {
  expect(html.split(`<section data-testid="money-card" class="app-panel" aria-label="${label}"`)).toHaveLength(2);
  expect(html).not.toContain(`role="region" aria-label="${label}"`);
  expect(html).toContain(`class="app-pnl-scroll" role="group" aria-label="${label}" tabindex="0"`);
}

const OWNER = '0x1111111111111111111111111111111111111111';
const LOADING = { status: 'loading' as const };
const reads: { book: unknown; pnlTime: unknown; value: unknown; tickers: unknown; perps: PerpRead } = {
  book: { status: 'empty' },
  pnlTime: LOADING,
  value: LOADING,
  tickers: LOADING,
  perps: { status: 'none' },
};
const testPoller: Poller = {
  source: ((key: string) => ({
    subscribe: () => () => undefined,
    getSnapshot: () => {
      if (key.startsWith('tax-lot-book:')) return reads.book;
      if (key.startsWith('tax-pnl-over-time:')) return reads.pnlTime;
      if (key.startsWith('bank-value-over-time:')) return reads.value;
      if (key === 'tickers') return reads.tickers;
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

beforeEach(() => {
  reads.pnlTime = LOADING;
  reads.value = LOADING;
  reads.tickers = LOADING;
  savePreferences({ hideBalances: false });
  setDefaultPoller(testPoller);
});
afterEach(() => {
  savePreferences({ hideBalances: false });
  setDefaultPoller(null);
});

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
  // or a duplicate region inside a P&L panel making its controls ambiguous to keyboard and screen-reader users.
  it('uses wrapping reason type for nonnumeric ResultHero, info variant for TipKey, and one region per panel with a focusable table group', () => {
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
    expectTableGroup(unknownHtml, 'Open positions');
    expectTableGroup(unknownHtml, 'Lots');

    reads.book = { status: 'empty' };
    reads.perps = TRADING;
    const numericHtml = page();
    expect(numericHtml).toMatch(/<p[^>]*data-testid="money-total"[^>]*class="app-hero app-num"[^>]*data-figure="view"/);
  });

  // Catches: masked /money/pnl leaking direction via .app-gain/.app-down classes, leaking .app-scale charts,
  // private SVGs/sliders/tables, data-usd/data-realized/data-unrealized attributes, or unmasked quantities/shares
  // while hideBalances is on — for both positive and negative P&L — or failing to restore both charts and signs on unmask.
  it('discloses neither values nor direction while hideBalances is on for both positive and negative P&L, and restores both after unmask', () => {
    const mixedBook: LotBook = {
      ...BOOK,
      assets: [
        { assetId: asAssetId('BTC'), openQty: '0.5', openCostUsd: '20000', held: '0.6', uncountedQty: '0.03' },
        { assetId: asAssetId('ETH'), openQty: '2', openCostUsd: '7000', held: '2', uncountedQty: '0' },
      ],
      sales: [
        {
          txId: 'sale-gain',
          assetId: asAssetId('BTC'),
          disposedAt: '2026-12-10T10:00:00.000Z',
          kind: 'sale',
          qty: '0.25',
          proceedsUsd: '12500',
          costUsd: '10000',
          realizedUsd: '2500',
          unmatchedQty: '0',
          method: 'FIFO',
          methodSource: 'default',
          pickedLotId: null,
          counted: 'all',
          matches: [],
        },
        {
          txId: 'sale-loss',
          assetId: asAssetId('ETH'),
          disposedAt: '2026-12-11T10:00:00.000Z',
          kind: 'sale',
          qty: '1.5',
          proceedsUsd: '4100',
          costUsd: '5000',
          realizedUsd: '-900',
          unmatchedQty: '0',
          method: 'FIFO',
          methodSource: 'default',
          pickedLotId: null,
          counted: 'all',
          matches: [],
        },
      ],
      lots: [
        {
          ...BOOK.lots[0]!,
          id: 'lot:btc:1',
          assetId: asAssetId('BTC'),
          qty: '0.75',
          remaining: '0.5',
          costUsd: '30000',
          remainingCostUsd: '20000',
        },
        {
          ...BOOK.lots[0]!,
          id: 'lot:eth:1',
          assetId: asAssetId('ETH'),
          qty: '3.5',
          remaining: '2',
          costUsd: '12000',
          remainingCostUsd: '7000',
        },
      ],
      realizedUsd: '1600',
    };
    const gainPerps: PerpRead = {
      status: 'ready',
      asOf: '2026-12-12T03:58:00.000Z',
      data: {
        open: [
          TRADING.data.open[0]!,
          {
            symbol: 'SOL-PERP',
            side: 'short',
            size: '12',
            entryPrice: '150',
            markPrice: '162',
            costUsd: '1800',
            worthUsd: '1944',
            unrealisedUsd: '-144.25',
            ratio: '-0.0801388',
            times: '3',
          },
        ],
        closed: [
          { id: 'f1', symbol: 'ETH-PERP', side: 'long', at: '2026-12-05T10:00:00.000Z', realisedUsd: '265' },
          { id: 'f2', symbol: 'SOL-PERP', side: 'short', at: '2026-12-06T10:00:00.000Z', realisedUsd: '-88.4' },
        ],
        unrealisedUsd: '112.7',
        realisedUsd: '176.6',
        feesUsd: '1.2',
      },
    };
    const lossPerps: PerpRead = {
      status: 'ready',
      asOf: '2026-12-12T03:58:00.000Z',
      data: {
        open: [gainPerps.data.open[1]!],
        closed: [gainPerps.data.closed[1]!],
        unrealisedUsd: '-144.25',
        realisedUsd: '-88.4',
        feesUsd: '1.2',
      },
    };
    const makePnlTime = (endTotal: string): PnlOverTime => ({
      indicator: 'indicator_not_tax_advice',
      includeTransfers: true,
      residuals: [],
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-12T00:00:00.000Z',
      interval: '1d',
      utcOffsetMinutes: 0,
      periodUsd: endTotal,
      feesUsd: '1.43',
      points: [
        { at: '2026-12-01T00:00:00.000Z', realizedUsd: '0', unrealizedUsd: '0', totalUsd: '0', missing: [] },
        { at: '2026-12-12T00:00:00.000Z', realizedUsd: endTotal, unrealizedUsd: endTotal, totalUsd: endTotal, missing: [] },
      ],
      byAsset: [{ key: 'BTC', usd: endTotal }],
      byMarket: [{ key: 'BTC-USD', usd: endTotal }],
      byDay: [{ key: '2026-12-12', usd: endTotal }],
    });
    const valueTime: BankValueOverTime = {
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-12T00:00:00.000Z',
      interval: '1d',
      points: [
        { at: '2026-12-01T00:00:00.000Z', valueUsd: '32000', missing: [] },
        { at: '2026-12-12T00:00:00.000Z', valueUsd: '34567.89', missing: [] },
      ],
      bridge: {
        openingUsd: '32000',
        depositsUsd: '1000',
        withdrawalsUsd: '250',
        feesUsd: '1.43',
        otherFlowsUsd: '0',
        marketMoveUsd: '1819.32',
        closingUsd: '34567.89',
        missing: [],
      },
    };

    reads.tickers = {
      status: 'ready',
      data: [
        { symbol: 'BTC-USDC', bid: '50000', ask: '50010', last: '50005', change24h: '2.5', volume24h: '1000' },
        { symbol: 'ETH-USDC', bid: '3000', ask: '3005', last: '3002', change24h: '-4.2', volume24h: '1000' },
      ],
    };
    reads.value = { status: 'ready', data: valueTime };

    reads.book = { status: 'ready', data: mixedBook };
    reads.perps = gainPerps;
    reads.pnlTime = { status: 'ready', data: makePnlTime('1776.6') };
    savePreferences({ hideBalances: true });
    const maskedGainHtml = page();
    expectTableGroup(maskedGainHtml, 'Sales');

    expect(maskedGainHtml).toMatch(/<figure[^>]*class="app-pnl-plot"[^>]*data-hidden="true"/);
    expect(maskedGainHtml).not.toContain('app-gain');
    expect(maskedGainHtml).not.toContain('app-down');
    expect(maskedGainHtml).not.toContain('app-scale');
    expect(maskedGainHtml).not.toContain('role="slider"');
    expect(maskedGainHtml).not.toContain('data-chart="pnl-cumulative"');
    expect(maskedGainHtml).not.toContain('data-chart="value-over-time"');
    expect(maskedGainHtml).not.toContain('<polyline');
    expect(maskedGainHtml).not.toContain('data-point=');
    expect(maskedGainHtml).not.toContain('data-value-point=');
    expect(maskedGainHtml).not.toContain('app-pnl-points');
    expect(maskedGainHtml).not.toContain('data-usd=');
    expect(maskedGainHtml).not.toContain('data-realized=');
    expect(maskedGainHtml).not.toContain('data-unrealized=');
    expect(maskedGainHtml).not.toContain('256.95');
    expect(maskedGainHtml).not.toContain('144.25');
    expect(maskedGainHtml).not.toContain('2,500');
    expect(maskedGainHtml).not.toContain('900');
    expect(maskedGainHtml).not.toContain('3.79%');
    expect(maskedGainHtml).not.toContain('8.01%');
    expect(maskedGainHtml).not.toContain('34,567.89');
    expect(maskedGainHtml).not.toContain('1,776.60');
    expect(maskedGainHtml).not.toContain('0.03 BTC');
    expect(maskedGainHtml).not.toContain('0.1 BTC');
    expect(maskedGainHtml).not.toContain('0.75 ·');

    reads.book = { status: 'empty' };
    reads.perps = lossPerps;
    reads.pnlTime = { status: 'ready', data: makePnlTime('-232.65') };
    const maskedLossHtml = page();

    expect(maskedLossHtml).toMatch(/<figure[^>]*class="app-pnl-plot"[^>]*data-hidden="true"/);
    expect(maskedLossHtml).not.toContain('app-gain');
    expect(maskedLossHtml).not.toContain('app-down');
    expect(maskedLossHtml).not.toContain('app-scale');
    expect(maskedLossHtml).not.toContain('role="slider"');
    expect(maskedLossHtml).not.toContain('data-chart="pnl-cumulative"');
    expect(maskedLossHtml).not.toContain('data-chart="value-over-time"');
    expect(maskedLossHtml).not.toContain('<polyline');
    expect(maskedLossHtml).not.toContain('data-point=');
    expect(maskedLossHtml).not.toContain('data-value-point=');
    expect(maskedLossHtml).not.toContain('app-pnl-points');
    expect(maskedLossHtml).not.toContain('data-usd=');
    expect(maskedLossHtml).not.toContain('data-realized=');
    expect(maskedLossHtml).not.toContain('data-unrealized=');
    expect(maskedLossHtml).not.toContain('144.25');
    expect(maskedLossHtml).not.toContain('88.4');
    expect(maskedLossHtml).not.toContain('232.65');

    savePreferences({ hideBalances: false });
    reads.book = { status: 'ready', data: mixedBook };
    reads.perps = gainPerps;
    reads.pnlTime = { status: 'ready', data: makePnlTime('1776.6') };
    const unmaskedGainHtml = page();

    expect(unmaskedGainHtml).toContain('class="app-scale" data-kind="pnl"');
    expect(unmaskedGainHtml).toContain('class="app-scale" data-kind="balance"');
    expect(unmaskedGainHtml).toContain('data-chart="pnl-cumulative"');
    expect(unmaskedGainHtml).toContain('data-chart="value-over-time"');
    expect(unmaskedGainHtml).toContain('role="slider"');
    expect(unmaskedGainHtml).toContain('app-scale__tables');
    expect(unmaskedGainHtml).toContain('class="app-scale__wedge app-gain"');
    expect(unmaskedGainHtml).toContain('class="app-gain"');
    expect(unmaskedGainHtml).toContain('app-down');
    expect(unmaskedGainHtml).toContain('+$1,776.60');
    expect(unmaskedGainHtml).toContain('$34,567.89');
    expect(unmaskedGainHtml).toContain('data-usd="1776.6"');
    expect(unmaskedGainHtml).toContain('data-realized="1776.6"');
    expect(unmaskedGainHtml).toContain('data-unrealized="1776.6"');
    expect(unmaskedGainHtml).toContain('data-usd="34567.89"');
    expect(unmaskedGainHtml).toContain('+$256.95');
    expect(unmaskedGainHtml).toMatch(/[-−]\$144\.25/);

    reads.book = { status: 'empty' };
    reads.perps = lossPerps;
    reads.pnlTime = { status: 'ready', data: makePnlTime('-232.65') };
    const unmaskedLossHtml = page();

    expect(unmaskedLossHtml).toContain('class="app-scale" data-kind="pnl"');
    expect(unmaskedLossHtml).toContain('data-chart="pnl-cumulative"');
    expect(unmaskedLossHtml).toContain('data-chart="value-over-time"');
    expect(unmaskedLossHtml).toContain('class="app-scale__wedge app-down"');
    expect(unmaskedLossHtml).not.toContain('class="app-scale__wedge app-gain"');
    expect(unmaskedLossHtml).toMatch(/[-−]\$232\.65/);
    expect(unmaskedLossHtml).toContain('data-usd="-232.65"');
    expect(unmaskedLossHtml).toContain('data-realized="-232.65"');
    expect(unmaskedLossHtml).toContain('data-unrealized="-232.65"');
    expect(unmaskedLossHtml).toContain('data-usd="34567.89"');
  });
});
