// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import { setDefaultPoller, type Poller } from '../../../data/poll';
import { createApiClient } from '../../../shared/api';
import { TestResourceProvider, type Resource } from '../../../shared/resource';
import { POSITION_REFRESH_MS } from '../../home';
import { TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import type { LotBook } from './pnl-model';
import { perpReader } from './pnl-perps-source';
import Pnl from './pnl/Pnl';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

const position = (unrealisedPnl: string) => ({
  symbol: 'BTC-PERP',
  side: 'long',
  size: '0.001',
  entryPrice: '88150',
  markPrice: '88000',
  unrealisedPnl,
  marginMode: 'cross',
  margin: '8.8',
  leverageBps: 100_000,
  liquidationPrice: { known: false },
  maintenanceMargin: { known: false },
});
const FUNDING = {
  paymentId: 'p1',
  symbol: 'BTC-PERP',
  side: 'long',
  size: '0.001',
  markPrice: null,
  rate: '0.0000125',
  amount: '-0.1482',
  asset: 'USDC',
};
const unsaid = { known: false };
const MARKET = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: [],
  timeInForce: [],
  marginModes: [],
  maxLeverageBps: null,
  tickSize: '1',
  lotSize: '0.001',
  makerFeeBps: unsaid,
  takerFeeBps: unsaid,
  listedBy: unsaid,
  oracleRule: unsaid,
  markRule: unsaid,
  tradingHours: unsaid,
  feed: unsaid,
  contractSize: unsaid,
  mark: unsaid,
  funding: unsaid,
  session: unsaid,
};
const closing = (symbol: string, realisedPnl: string, filledAt: string) => ({
  fillId: 'f1',
  venueClientOrderId: null,
  symbol,
  side: 'sell',
  price: '1700',
  amount: '1',
  role: 'taker',
  venueFee: '0',
  builderFee: '0',
  feeAsset: 'USDC',
  realisedPnl,
  filledAt,
});
const venue = (value: unknown, asOf: string) => Response.json({ venueId: 'test-venue', test: true, asOf, reportedAt: asOf, value });

// Catches: Home showing the positions of the person's saved trading accounts while this page says it has none, whenever no
// wallet is connected in this browser (#16581); each page picks its accounts itself, so no type sees them differ. And the fees
// and results of closed perpetuals dropped unsaid when the venue's list of markets, which tells them from coins, fails.
it('with no wallet connected it counts every trading account the person has saved, as Home does', async () => {
  const [one, two] = ['0x' + '1'.repeat(40), '0x' + '2'.repeat(40)];
  const at = '2026-12-22T15:00:00.000Z';
  const connection = (address: string) => ({ address, chainId: 42161, connectedAt: at, expiresAt: at, status: 'live', holdsKey: false });
  let fills: unknown[] = [];
  const api = createApiClient({
    fetch: async (input) => {
      const url = String(input);
      if (url.includes('venueWallet.status'))
        return Response.json({ result: { data: { connections: [one, two].map(connection), made: { address: one, status: 'live' } } } });
      if (url.includes('/venue/positions')) return venue([position(url.includes(two) ? '-0.05' : '-0.15')], at);
      if (url.includes('/venue/fills')) return venue(fills, at);
      return new Response(null, { status: 503 });
    },
  });
  const read = () => perpReader(api, 'u-pnl', null)(new AbortController().signal);
  expect(await read()).toMatchObject({ ok: true, data: { data: { unrealisedUsd: '-0.2' } } });
  fills = [closing('ETH-PERP', '2', at)];
  expect(await read()).toMatchObject({ ok: false });
});

// Catches: the result of an open position staying as it was when the page opened, while Home and the desk follow the venue
// (#16714); a position closed in another tab leaving Unrealised without arriving in Realised; and a read that fails taking the
// figures away, or giving old ones a new time. Every one of them is a valid page, so no type tells them apart.
it('follows an open position while the page is open, through a failed read and its close', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date('2026-12-23T01:56:57.000Z') });
  reads.book = { status: 'ready', data: { ...BOOK, assets: [], lots: [] } };
  const world = { positions: [position('-0.0512')] as unknown[], fills: [] as unknown[], down: false };
  const api = createApiClient({
    fetch: async (input) => {
      const url = String(input);
      const now = new Date().toISOString();
      if (world.down) return new Response(null, { status: 503 });
      if (url.includes('/venue/positions')) return venue(world.positions, now);
      if (url.includes('/venue/fills')) return venue(world.fills, now);
      if (url.includes('/venue/funding-payments')) return venue([], now);
      if (url.includes('/venue/markets')) return venue([MARKET], now);
      return new Response(null, { status: 503 });
    },
  });
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const text = (selector: string) => document.querySelector(selector)?.textContent ?? '';
  const page = () => ({
    all: text('[data-figure="view"]'),
    unrealised: text('[data-figure="unrealised"]'),
    row: /[+−]\$[\d.]+/.exec(text('[data-perp="BTC-PERP"] td:last-child'))?.[0],
    minute: /\d\d:(\d\d)/.exec(text('[data-perps="read"]'))?.[1],
  });
  try {
    await act(async () =>
      root.render(
        <TestSessionProvider value={{ userId: 'u-pnl', api }}>
          <TestWalletProvider value={{ status: 'connected', address: '0x' + '1'.repeat(40) }}>
            <Pnl />
          </TestWalletProvider>
        </TestSessionProvider>,
      ),
    );
    await pass(100);
    expect(page()).toEqual({ all: '−$0.05', unrealised: '−$0.05', row: '−$0.05', minute: '56' });
    world.positions = [position('1.2345')];
    await pass(POSITION_REFRESH_MS);
    const moved = { all: '+$1.23', unrealised: '+$1.23', row: '+$1.23', minute: '57' };
    expect(page()).toEqual(moved);
    world.down = true;
    await pass(60_000);
    expect(page()).toEqual(moved);
    world.down = false;
    await pass(POSITION_REFRESH_MS);
    expect(page()).toEqual({ ...moved, minute: '58' });
    Object.assign(world, { positions: [], fills: [closing('BTC-PERP', '3', new Date().toISOString())] });
    await pass(POSITION_REFRESH_MS);
    expect(page()).toMatchObject({ all: '+$3.00', row: undefined });
    expect(text('[data-figure="realised"]')).toBe('+$3.00');
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
});

// Catches: a total on this page that is a cent away from the parts beside it (#16829), after losses, gains, fees and funding in
// several markets. Every amount is right by itself, so no type and no test of one amount sees that they don't add up.
it('shows totals that are the sum of the parts beside them, to the cent', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date('2026-12-23T01:56:57.000Z') });
  reads.book = { status: 'ready', data: { ...BOOK, assets: [], lots: [] } };
  const at = '2026-12-23T01:00:00.000Z';
  const closed = (fillId: string, symbol: string, realisedPnl: string) => ({
    ...closing(symbol, realisedPnl, at),
    fillId,
    venueFee: '0.0344',
  });
  const positions = [
    { ...position('0.0064'), markPrice: '88156.4' },
    { ...position('-0.0008'), symbol: 'ETH-PERP', markPrice: '88149.2' },
  ];
  const fills = [
    closed('a', 'BTC-PERP', '-0.3749'),
    closed('b', 'BTC-PERP', '-0.1302'),
    closed('c', 'ETH-PERP', '0.2148'),
    closed('d', 'SOL-PERP', '-0.3149'),
    closed('e', 'SOL-PERP', '0.0046'),
  ];
  const markets = ['BTC', 'ETH', 'SOL'].map((coin) => ({ ...MARKET, symbol: `${coin}-PERP`, baseAsset: coin }));
  const api = createApiClient({
    fetch: async (input) => {
      const url = String(input);
      if (url.includes('/venue/positions')) return venue(positions, at);
      if (url.includes('/venue/fills')) return venue(fills, at);
      if (url.includes('/venue/funding-payments')) return venue([{ ...FUNDING, periodAt: at }], at);
      if (url.includes('/venue/markets')) return venue(markets, at);
      return new Response(null, { status: 503 });
    },
  });
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const cents = (text = '') => {
    const amount = /[+−]?(<?)\$([\d,.]+)/.exec(text);
    return amount === null || amount[1] === '<' ? 0 : Number(`${text.includes('−') ? '-' : ''}${amount[2]!.replace(/[,.]/g, '')}`);
  };
  const all = (selector: string) => [...document.querySelectorAll(selector)].map((cell) => cents(cell.textContent ?? ''));
  const one = (selector: string) => all(selector)[0]!;
  const sum = (amounts: readonly number[]) => amounts.reduce((a, b) => a + b, 0);
  try {
    await act(async () =>
      root.render(
        <TestSessionProvider value={{ userId: 'u-pnl', api }}>
          <TestWalletProvider value={{ status: 'connected', address: '0x' + '1'.repeat(40) }}>
            <Pnl />
          </TestWalletProvider>
        </TestSessionProvider>,
      ),
    );
    await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
    const made = {
      all: one('[data-figure="view"]'),
      realised: one('[data-figure="realised"]'),
      unrealised: one('[data-figure="unrealised"]'),
    };
    const totals = all('.pnl-statement tbody tr:not([data-part="result"]) td:last-child');
    const coins = [...document.querySelectorAll('[data-coin]')].map((row) =>
      [...row.querySelectorAll('td[data-num]')].map((cell) => cents(cell.textContent ?? '')),
    );
    const head = (label: string) => one(`[aria-label="${label}"] [data-testid="money-card__head"] .app-num`);
    const closedRows = all('[aria-label="Closed"] li').length;

    expect(made.all).toBe(-92);
    expect(made.realised + made.unrealised).toBe(made.all);
    expect(totals).toHaveLength(4);
    expect(sum(totals)).toBe(made.all);
    expect(one('.pnl-statement [data-part="result"] td')).toBe(made.all);
    expect(coins).toHaveLength(3);
    for (const [realised, unrealised, total] of coins) expect(realised! + unrealised!).toBe(total);
    expect(sum(coins.map((coin) => coin[0]!))).toBe(totals[1]);
    expect(sum(coins.map((coin) => coin[1]!))).toBe(totals[0]);
    expect(sum(all('[data-perp] td:last-child'))).toBe(head('Open positions'));
    const rows = [...document.querySelectorAll('[data-perp]')].map((row) =>
      [...row.querySelectorAll('td')].slice(2).map((cell) => cents(cell.textContent ?? '')),
    );
    expect(rows).toHaveLength(2);
    for (const [cost, worth, result] of rows) expect(worth! - cost!).toBe(result);
    expect(head('Open positions')).toBe(made.unrealised);
    expect(closedRows).toBe(5);
    expect(sum(all('[aria-label="Closed"] li'))).toBe(head('Closed'));
    expect(head('Closed')).toBe(totals[1]);
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
});
