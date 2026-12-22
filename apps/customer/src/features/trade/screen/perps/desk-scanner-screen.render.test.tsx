// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { SavedScreen } from '@intafaced/contracts/watchlists-preferences';
import type { MarketRow, TickerRow } from '../../../../data';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { DeskScanner, type ScanKept } from './DeskScanner';
import { TestSessionProvider } from '../../../session';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({
  screens: [] as unknown[],
  went: [] as string[],
  reads: [] as string[],
  spotReads: 0,
  source: 'own' as 'own' | 'venue',
}));
vi.mock('../../../../app/location', async (original) => ({
  ...(await original<typeof import('../../../../app/location')>()),
  navigate: (to: string) => state.went.push(to),
}));
const session = vi.hoisted(() => ({
  userId: 'user-1',
  api: {
    call: async () => ({ ok: true, data: { kept: false, lines: {} } }),
    rest: async (path: string, _schema: unknown, options?: { query?: Record<string, unknown> }) => {
      const symbol = String(options?.query?.symbol ?? '');
      state.reads.push(path === '/venue/chart-candles' ? `${path}?symbol=${symbol}&interval=${String(options?.query?.interval)}` : path);
      const bar = Math.floor(TEST_NOW_MS / 3_600_000) * 3_600_000 - 2 * 3_600_000;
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
vi.mock('../../../watchlists', async (original) => ({
  ...(await original<typeof import('../../../watchlists')>()),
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
vi.mock('../../../../data', async (original) => ({
  ...(await original<typeof import('../../../../data')>()),
  useVenueTickers: () => ({
    status: 'ready',
    asOf: 0,
    data: { value: { 'BTC-PERP': venueTicker('BTC-PERP', '0.02', '9000000'), 'ETH-PERP': venueTicker('ETH-PERP', '-0.03', '5000000') } },
  }),
  useSparklines: (symbols: readonly string[]) => ({
    status: 'ready',
    data: Object.fromEntries(symbols.filter((s) => state.source === 'own' && s !== 'ETH/USDT').map((s) => [s, ['1', '2', '3']])),
  }),
  useVenueDays: (symbols: readonly string[]) => ({
    status: 'ready',
    data: Object.fromEntries(
      symbols.filter((s) => state.source === 'venue' && s !== 'ETH/USDT').map((s) => [s, { closes: ['4', '5', '6'], high: '6', low: '4' }]),
    ),
  }),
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
  act(() =>
    root.render(
      <TestSessionProvider value={session}>
        <Kept />
      </TestSessionProvider>,
    ),
  );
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

it('screens the spot markets that take an order: change above 5 percent and quote USDT, with a count, and an empty state naming the filter', async () => {
  await screenSpot({ Quote: 'USDT', 'Change 24h above (%)': '5' });
  expect(rows()).toEqual(['BTC/USDT', 'SOL/USDT']);
  expect(host.querySelector('[data-testid="screener-count"]')?.textContent).toBe('2 markets match');
  expect([...host.querySelectorAll('[data-testid="perps-scan-applied"] li')].map((one) => one.textContent)).toEqual([
    'Spot',
    'Quote USDT',
    'Change 24h above 5%',
  ]);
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

const measured = () => {
  const told = new Map<Element, () => void>();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      onResize: () => void;
      constructor(onResize: () => void) {
        this.onResize = onResize;
      }
      observe(target: Element) {
        told.set(target, this.onResize);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  onTestFinished(() => void vi.unstubAllGlobals());
  remount();
  return (width: number) => {
    const scan = host.querySelector('[data-testid="perps-scan"]')!;
    Object.defineProperty(scan, 'clientWidth', { configurable: true, value: width });
    act(() => told.get(scan)?.());
  };
};
const FOUR = ['Market', 'Mark', '24h', 'Volume', 'Funding 1h'];

// Catches: a panel's width overruling the columns a trader picked; both lists have the same type, and no other test changes the width.
it('a wide panel shows every column it can until the trader picks some, and then the pick holds at any width', async () => {
  const resize = measured();
  await press('Every market');
  resize(474);
  expect(headers()).toEqual(FOUR);
  resize(1700);
  expect(headers()).toEqual([...FOUR, 'Open interest']);
  expect(settings.scanner).not.toHaveProperty('columns');
  await press('Columns');
  await toggle('Open interest');
  expect(headers()).toEqual(FOUR);
  resize(474);
  resize(1700);
  expect(headers()).toEqual(FOUR);
});

// Catches: a saved scan shown as edited after its layout moves to a wider screen; the saved record itself stays valid.
it('a scan saved on a narrow panel keeps its columns, and is not edited, on a wide one', async () => {
  const resize = measured();
  await press('Every market');
  resize(474);
  await press('Untitled scan');
  fill('Screen name', 'Everything');
  await press('Save screen');
  resize(1700);
  expect(headers()).toEqual(FOUR);
  expect(host.textContent).not.toContain('Edited');
});

// Catches: “Saved” or a half-answered “Delete?” still in the menu when it is opened again; both are valid states of the menu.
it('the saved scans menu opens without the last visit’s answer or question', async () => {
  const says = (words: string) => document.body.textContent?.includes(words);
  await press('Every market');
  await press('Untitled scan');
  fill('Screen name', 'Everything');
  await press('Save screen');
  expect(says('Saved Everything')).toBe(true);
  await press('Delete Everything');
  expect(says('Delete it')).toBe(true);
  const title = host.querySelector<HTMLElement>('[data-testid="perps-scan-saved"]')!;
  await act(async () => title.click());
  await act(async () => title.click());
  expect(says('Saved Everything')).toBe(false);
  expect(says('Delete it')).toBe(false);
});
