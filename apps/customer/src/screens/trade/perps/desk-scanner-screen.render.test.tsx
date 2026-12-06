// @vitest-environment happy-dom
// The desk's Scanner as the one place a person screens markets (intafaced issue 13043): the screener's spot markets beside
// the venue's perpetuals, over one watchlist, with the columns and the change column's timeframe picked, the same rows as
// a table and as charts, exported as a file of the rows, and all of it saved with the screen and kept with the layout.
// Every figure here is TEST.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SavedScreen } from '@intafaced/contracts/watchlists-preferences';
import type { MarketRow, TickerRow } from '../../../data';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { DeskScanner, type ScanKept } from './DeskScanner';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({
  screens: [] as unknown[],
  went: [] as string[],
  reads: [] as string[],
  spotReads: 0,
  // Whose book the spot markets are on: our own (the venue door off) or the venue's.
  source: 'own' as 'own' | 'venue',
}));
vi.mock('../../../app/location', async (original) => ({
  ...(await original<typeof import('../../../app/location')>()),
  navigate: (to: string) => state.went.push(to),
}));
// One session for every render, as the app's is: the candle read keys on it.
const session = vi.hoisted(() => ({
  userId: 'user-1',
  api: {
    // TEST candles: an hour bar two hours back closing at 100 for BTC/USDT, none for ETH/USDT; on our own book's candle
    // route, and as the venue's chart candles (`interval`, `symbol` in the query) when the markets are the venue's.
    rest: async (path: string, _schema: unknown, options?: { query?: Record<string, unknown> }) => {
      const symbol = String(options?.query?.symbol ?? '');
      state.reads.push(path === '/venue/chart-candles' ? `${path}?symbol=${symbol}&interval=${String(options?.query?.interval)}` : path);
      const bar = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 2 * 3_600_000;
      if (path === '/venue/chart-candles') {
        const value = symbol.includes('BTC')
          ? [
              {
                openAt: new Date(bar).toISOString(),
                openPrice: '100',
                highPrice: '100',
                lowPrice: '100',
                closePrice: '100',
                baseVolume: '1',
              },
            ]
          : [];
        return { ok: true, data: { venueId: 'v', asOf: new Date(0).toISOString(), value, test: true, depth: 2 } };
      }
      return { ok: true, data: path.includes('BTC') ? [[bar, '100', '100', '100', '100', '1']] : [] };
    },
  },
}));
vi.mock('../../../features/session/session', () => ({ useSession: () => session }));
vi.mock('../../../features/watchlists', async (original) => ({
  ...(await original<typeof import('../../../features/watchlists')>()),
  useWatchlists: () => ({ status: 'ready', value: [{ id: 'majors', name: 'Majors', sections: [{ symbols: ['BTC/USDT', 'ETH/USDT'] }] }] }),
  useSavedScreens: () => ({
    status: 'ready',
    value: state.screens,
    busy: false,
    reload: vi.fn(),
    commit: async (update: (held: unknown[]) => unknown[]) => {
      state.screens = update(state.screens);
      return { ok: true };
    },
  }),
}));

const market = (symbol: string): MarketRow => {
  const [base = '', quote = ''] = symbol.split('/');
  return { symbol, base, quote, orderable: true, tickSize: '0.01', lotSize: '0.0001', minAmount: null, listedAt: null };
};
const tick = (symbol: string, last: string, changePct24h: string, baseVolume24h: string, high24h: string, low24h: string): TickerRow => ({
  symbol,
  last,
  bid: null,
  ask: null,
  open24h: null,
  high24h,
  low24h,
  change24h: null,
  changePct24h,
  baseVolume24h,
  quoteVolume24h: null,
  windowStart: null,
  source: 'server',
});
const SPOT = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'BTC/EUR'].map(market);
const SPOT_TICKERS = {
  'BTC/USDT': tick('BTC/USDT', '110', '0.06', '30', '112', '99'),
  'ETH/USDT': tick('ETH/USDT', '50', '0.02', '500', '51', '48'),
  'SOL/USDT': tick('SOL/USDT', '20', '0.09', '9000', '21', '18'),
  'BTC/EUR': tick('BTC/EUR', '101', '0.07', '3', '103', '98'),
};
const venueTicker = (symbol: string, changePct: string, quoteVolume: string) => ({
  symbol,
  last: null,
  high: null,
  low: null,
  baseVolume: '1',
  quoteVolume,
  bid: null,
  ask: null,
  spread: null,
  changePct,
});
vi.mock('../../../data', async (original) => ({
  ...(await original<typeof import('../../../data')>()),
  useVenueTickers: () => ({
    status: 'ready',
    asOf: 0,
    data: { value: { 'BTC-PERP': venueTicker('BTC-PERP', '0.02', '9000000'), 'ETH-PERP': venueTicker('ETH-PERP', '-0.03', '5000000') } },
  }),
  useSparklines: (symbols: readonly string[]) => ({
    status: 'ready',
    // Our own book's sparklines: none for a venue market.
    data: Object.fromEntries(symbols.filter((s) => state.source === 'own' && s !== 'ETH/USDT').map((s) => [s, ['1', '2', '3']])),
  }),
  // The venue's own day of hourly closes: only the venue's markets have one (none for ETH/USDT, as its sparkline).
  useVenueDays: (symbols: readonly string[]) => ({
    status: 'ready',
    data: Object.fromEntries(
      symbols.filter((s) => state.source === 'venue' && s !== 'ETH/USDT').map((s) => [s, { closes: ['4', '5', '6'], high: '6', low: '4' }]),
    ),
  }),
  // The one market catalogue, here our own book's spot markets (the venue door off); counted, so a perpetual scan is
  // shown to read none of it.
  useMarketCatalogue: () => {
    state.spotReads += 1;
    return {
      markets: { status: 'ready', data: SPOT, asOf: 0 },
      tickers: { status: 'ready', data: SPOT_TICKERS, asOf: 0 },
      perpetuals: { status: 'empty' },
      source: state.source,
    };
  },
  useVenueMarketStates: () => ({ status: 'refused', code: 'trade.user_venue_off' }),
}));

const perp = (base: string) =>
  ({
    symbol: `${base}-PERP`,
    kind: 'perpetual',
    baseAsset: base,
    quoteAsset: 'USDC',
    tickSize: '0.1',
    lotSize: '0.01',
    mark: { known: true, value: '100' },
    funding: { known: false },
  }) as VenueMarket;
const PERPS = [perp('BTC'), perp('ETH')];
const STATUS = { venue: { displayName: 'TEST Venue' }, test: true } as VenueUp;

let host: HTMLDivElement;
let root: Root;
let chosen: string[];
let settings: Record<string, unknown>;
function Kept() {
  const [held, setHeld] = useState(() => settings.scanner);
  const keep = (scan: ScanKept) => {
    settings.scanner = JSON.parse(JSON.stringify(scan));
    setHeld(settings.scanner);
  };
  return <DeskScanner status={STATUS} perps={PERPS} market={PERPS[0]!} choose={(s) => chosen.push(s)} kept={held} keep={keep} />;
}
const mount = () => {
  root = createRoot(host);
  act(() => root.render(<Kept />));
};
const remount = () => {
  act(() => root.unmount());
  mount();
};
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  state.screens = [];
  state.went = [];
  state.reads = [];
  state.spotReads = 0;
  state.source = 'own';
  chosen = [];
  settings = {};
  mount();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
});

/** Lets the candle reads the scan started answer: each is a resolved promise, so a few turns of the queue are enough. */
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  });
const rows = () => [...host.querySelectorAll<HTMLElement>('tbody tr[data-symbol]')].map((row) => row.dataset.symbol);
const headers = () => [...host.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
const cell = (symbol: string, column: string) => host.querySelector(`tr[data-symbol="${symbol}"] td[data-column="${column}"]`);
const button = (name: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name || b.getAttribute('aria-label') === name);
const press = async (name: string) => {
  const key = button(name);
  expect(key, `a ${name} key`).toBeDefined();
  await act(async () => key!.click());
};
const fill = (name: string, value: string) => {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const select = (label: string) => {
  const found = [...document.querySelectorAll('select')].find((el) =>
    [el.getAttribute('aria-label'), el.labels?.[0]?.textContent, el.closest('label')?.textContent].some((text) => text?.includes(label)),
  );
  expect(found, `a ${label} select`).toBeDefined();
  return found!;
};
const pickOption = (label: string, value: string) =>
  act(() => {
    const el = select(label);
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
const findBox = (name: string) =>
  [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(
    (el) => el.closest('label')?.textContent?.trim() === name,
  );
const box = (name: string) => {
  const found = findBox(name);
  expect(found, `a ${name} checkbox`).toBeDefined();
  return found!;
};
const toggle = (name: string) => act(() => box(name).click());

/** Applies the filter form: spot markets, and what else is given. */
async function screenSpot(fields: Record<string, string> = {}, over = 'all') {
  await press('Add filter');
  pickOption('Market kind', 'spot');
  pickOption('Screen over', over);
  for (const [name, value] of Object.entries(fields)) {
    if (name === 'Quote') pickOption('Quote', value);
    else fill(name, value);
  }
  await press('Apply');
  await settle();
}

it('reads nothing of spot until a scan is over spot markets', async () => {
  await press('Biggest gainers');
  expect(rows()).toEqual(['BTC-PERP', 'ETH-PERP']);
  expect(state.spotReads).toBe(0);
});

it('screens the spot markets that take an order: change above 5 percent and quote USDT, with a count, and an empty state naming the filter', async () => {
  await screenSpot({ Quote: 'USDT', 'Change 24h above (%)': '5' });
  expect(rows()).toEqual(['BTC/USDT', 'SOL/USDT']);
  expect(host.querySelector('[data-testid="screener-count"]')?.textContent).toBe('2 markets match');
  expect(host.querySelector('[data-testid="perps-scan-applied"]')?.textContent).toContain('Quote USDT · Change 24h above 5%');
  expect(headers()).toEqual(['Market', 'Last', 'Change 24h', 'Volume 24h']);
  expect(cell('SOL/USDT', 'change')?.textContent).toBe('+9.00%');

  await screenSpot({ Quote: 'USDT', 'Change 24h above (%)': '900' });
  expect(rows()).toEqual([]);
  expect(host.querySelector('[data-testid="screener-count"]')?.textContent).toBe('0 markets match');
  expect(host.textContent).toContain('No market fits this screen. Change 24h above 900% removed every market.');
});

it('a spot market picked opens the spot desk on it; a perpetual sets the panel’s market', async () => {
  await screenSpot();
  act(() => host.querySelector<HTMLElement>('button[aria-label^="SOL/USDT"]')!.click());
  expect(state.went).toEqual(['/trade/spot/SOL-USDT']);
  expect(chosen).toEqual([]);
});

it('picks the columns and the change column’s timeframe; the 1 hour change is the last price against the bar before the open one', async () => {
  await screenSpot({ Quote: 'USDT' });
  await press('Columns');
  await toggle('Volume 24h');
  await toggle('High 24h');
  await toggle('Low 24h');
  expect(headers()).toEqual(['Market', 'Last', 'Change 24h', 'High 24h', 'Low 24h']);
  expect(cell('BTC/USDT', 'high')?.textContent).toBe('112.00');
  expect(host.querySelector('tr[data-symbol="BTC/USDT"] td[data-column="volume"]')).toBeNull();

  pickOption('Change timeframe', '1h');
  await settle();
  expect(headers()).toEqual(['Market', 'Last', 'Change 1h', 'High 24h', 'Low 24h']);
  expect(state.reads.some((path) => path.startsWith('/ohlcv/BTC%2FUSDT'))).toBe(true);
  expect(cell('BTC/USDT', 'change')?.textContent).toBe('+10.00%');
  expect(cell('ETH/USDT', 'change')?.textContent).toBe('no history');
  expect(cell('ETH/USDT', 'change')?.getAttribute('data-state')).toBe('no-history');
});

it('on the venue’s spot markets the 1 hour change reads the venue’s own hour candles, never our own book’s candle route', async () => {
  state.source = 'venue';
  await screenSpot({ Quote: 'USDT' });
  await press('Columns');
  pickOption('Change timeframe', '1h');
  await settle();
  expect(headers()).toEqual(['Market', 'Last', 'Change 1h', 'Volume 24h']);
  expect(state.reads).toContain('/venue/chart-candles?symbol=BTC/USDT&interval=1h');
  expect(state.reads.some((path) => path.startsWith('/ohlcv/'))).toBe(false);
  expect(cell('BTC/USDT', 'change')?.textContent).toBe('+10.00%');
  expect(cell('ETH/USDT', 'change')?.getAttribute('data-state')).toBe('no-history');
});

it('in chart view the venue’s spot markets draw the venue’s own day, which our own book’s sparklines hold none of', async () => {
  state.source = 'venue';
  await screenSpot({ Quote: 'USDT' });
  const chart = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Chart');
  await act(async () => chart!.click());
  const drawn = (symbol: string) => host.querySelector(`li[data-symbol="${symbol}"] [data-chart]`)?.getAttribute('data-chart');
  expect(drawn('BTC/USDT')).toBe('drawn');
  expect(drawn('SOL/USDT')).toBe('drawn');
  expect(drawn('ETH/USDT')).toBe('no-history');
});

it('a perpetual scan offers no timeframe but 24 hours, and no high or low', async () => {
  await press('Top volume');
  await press('Columns');
  expect([...select('Change timeframe').options].map((o) => o.value)).toEqual(['24h']);
  expect(findBox('High 24h')).toBeUndefined();
  await toggle('Funding 1h');
  expect(headers()).toEqual(['Market', 'Mark', '24h', 'Volume']);
});

it('hides the Last or Mark column when its box is cleared, as every other column (the screener room offered it)', async () => {
  await screenSpot({ Quote: 'USDT' });
  await press('Columns');
  await toggle('Last');
  expect(headers()).toEqual(['Market', 'Change 24h', 'Volume 24h']);
  await toggle('Last');
  expect(headers()).toEqual(['Market', 'Last', 'Change 24h', 'Volume 24h']);

  await press('Clear filters');
  await press('Top volume');
  await press('Columns');
  await toggle('Mark');
  expect(headers()).toEqual(['Market', '24h', 'Funding 1h', 'Volume']);
});

it('switches between table and charts; each shows the same markets in the same order', async () => {
  await screenSpot({ Quote: 'USDT' });
  await press('Biggest gainers');
  const inTable = rows();
  expect(inTable).toEqual(['SOL/USDT', 'BTC/USDT', 'ETH/USDT']);
  await press('Chart');
  expect(host.querySelector('table')).toBeNull();
  const cards = [...host.querySelectorAll<HTMLElement>('ul[aria-label="Screener charts"] > li')];
  expect(cards.map((card) => card.dataset.symbol)).toEqual(inTable);
  expect(cards.map((card) => card.querySelector('[data-chart]')?.getAttribute('data-chart'))).toEqual(['drawn', 'drawn', 'no-history']);
  expect(host.querySelector('[data-testid="screener-count"]')?.textContent).toBe('3 markets match');
  await press('Table');
  expect(rows()).toEqual(inTable);
});

it('screens one watchlist only, and exports a file of exactly the rows shown', async () => {
  await screenSpot({}, 'list:majors');
  expect(rows()).toEqual(['BTC/USDT', 'ETH/USDT']);
  expect(host.querySelector('[data-testid="perps-scan-applied"]')?.textContent).toContain('Over Majors');

  let file: Blob | null = null;
  const made = vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    file = blob as Blob;
    return 'blob:test';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  let name = '';
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    name = this.download;
  });
  await press('Export CSV');
  expect(made).toHaveBeenCalledOnce();
  expect(name).toBe('screen-results.csv');
  expect(await file!.text()).toBe('symbol,last,change_pct_24h,volume_24h\nBTC/USDT,110,0.06,30\nETH/USDT,50,0.02,500\n');
  click.mockRestore();
});

it('saves the screen with its kind, columns and timeframe; it reopens with them, and the layout keeps them across a redraw', async () => {
  await screenSpot({ Quote: 'USDT', 'Change 24h above (%)': '-50' });
  await press('Columns');
  await toggle('High 24h');
  await toggle('Volume 24h');
  pickOption('Change timeframe', '1d');
  await settle();
  await press('Chart');
  await press('Untitled scan');
  fill('Screen name', 'Momentum');
  await press('Save screen');
  const [saved] = state.screens as SavedScreen[];
  expect(saved).toMatchObject({
    name: 'Momentum',
    filters: { quote: 'USDT', changeMin: '-50' },
    columns: ['last', 'change', 'high'],
    changeTimeframe: '1d',
  });
  expect(saved!.filters.kind).toBeUndefined();

  remount();
  expect(host.querySelector('ul[aria-label="Screener charts"]')).not.toBeNull();
  await press('Table');
  expect(headers()).toEqual(['Market', 'Last', 'Change 1d', 'High 24h']);

  await press('Clear filters');
  await press('Momentum');
  pickOption('Saved screens', saved!.id);
  await settle();
  expect(headers()).toEqual(['Market', 'Last', 'Change 1d', 'High 24h']);
  expect(rows()).toEqual(['BTC/USDT', 'ETH/USDT', 'SOL/USDT']);
});
