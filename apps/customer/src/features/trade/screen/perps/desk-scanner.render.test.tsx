// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SavedScreen } from '@intafaced/contracts/watchlists-preferences';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import { DeskScanner, type ScanKept } from './DeskScanner';
import { TestSessionProvider } from '../../../session';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({
  screens: [] as unknown[],
  tickers: 'ready' as 'ready' | 'error',
  changes: {} as Record<string, string | null>,
  retried: 0,
}));
const { session } = vi.hoisted(() => ({ session: { api: {}, userId: 'user-1' } }));
vi.mock('../../../watchlists', async (original) => ({
  ...(await original<typeof import('../../../watchlists')>()),
  useWatchlists: () => ({ status: 'ready', value: [] }),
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
const ticker = (symbol: string, changePct: string, quoteVolume: string) => ({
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
const VENUE_TICKERS_SNAP = {
  status: 'ready' as const,
  asOf: 0,
  data: {
    value: {
      'BTC-PERP': ticker('BTC-PERP', '0.02', '9000000'),
      'ETH-PERP': ticker('ETH-PERP', '-0.03', '5000000'),
      'SOL-PERP': ticker('SOL-PERP', '0.08', '1000000'),
    },
  },
};
const tickersNow = () => {
  const value = Object.entries(VENUE_TICKERS_SNAP.data.value).map(([symbol, row]) => [
    symbol,
    symbol in state.changes ? { ...row, changePct: state.changes[symbol] } : row,
  ]);
  return { ...VENUE_TICKERS_SNAP, data: { value: Object.fromEntries(value) } };
};
let tickersRead = tickersNow();
const EMPTY_SNAP = { status: 'empty' as const };
const FAILED_SNAP = { status: 'error' as const, retry: () => void (state.retried += 1) };
const testPoller = Object.assign({} as Poller, {
  source: (key: string) => ({
    subscribe: () => () => undefined,
    getSnapshot: () => (key.includes('venue-tickers') ? (state.tickers === 'error' ? FAILED_SNAP : tickersRead) : EMPTY_SNAP),
  }),
  refresh: () => undefined,
  invalidate: () => undefined,
  recordExternalRequest: () => undefined,
  dispose: () => undefined,
});

const perp = (base: string, rate?: string) =>
  ({
    symbol: `${base}-PERP`,
    kind: 'perpetual',
    baseAsset: base,
    quoteAsset: 'USDC',
    tickSize: '0.1',
    lotSize: '0.01',
    mark: { known: true, value: '100' },
    funding: rate ? { known: true, value: { rate, intervalSeconds: 28800, nextFundingAt: '2026-12-03T16:00:00Z' } } : { known: false },
  }) as VenueMarket;
const PERPS = [perp('NEW'), perp('BTC', '0.0001'), perp('ETH', '0.0004'), perp('SOL', '-0.0002')];
const STATUS = { venue: { displayName: 'TEST Venue' }, test: true } as VenueUp;

let host: HTMLDivElement;
let root: Root;
let chosen: string[];
const mount = () => {
  root = createRoot(host);
  act(() =>
    root.render(
      <TestSessionProvider value={session}>
        <DeskScanner status={STATUS} perps={PERPS} market={PERPS[1]!} choose={(s) => chosen.push(s)} />
      </TestSessionProvider>,
    ),
  );
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-12-13T00:00:00.000Z'));
  setDefaultPoller(testPoller);
  host = document.createElement('div');
  document.body.append(host);
  state.screens = [];
  state.tickers = 'ready';
  state.changes = {};
  tickersRead = tickersNow();
  state.retried = 0;
  chosen = [];
  mount();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  setDefaultPoller(null);
  vi.useRealTimers();
});

const rows = () => [...host.querySelectorAll<HTMLElement>('tbody tr[data-symbol]')].map((row) => row.dataset.symbol!.replace('-PERP', ''));
const scanName = () => document.querySelector<HTMLButtonElement>('[data-testid="perps-scan-saved"]')!;
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b !== scanName() && b.textContent?.trim() === name);
const press = async (name: string) => {
  const key = button(name);
  if (!key) throw new Error(`no ${name} button`);
  await act(async () => key.click());
};
const fill = (name: string, value: string) => {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

let settings: Record<string, unknown>;
let reprice: (perps: VenueMarket[]) => void;
function Kept({ id }: { id: string }) {
  const [perps, setPerps] = useState(PERPS);
  reprice = setPerps;
  const [held, setHeld] = useState(() => settings[id]);
  const keep = (scan: ScanKept) => {
    settings[id] = JSON.parse(JSON.stringify(scan));
    setHeld(settings[id]);
  };
  return <DeskScanner status={STATUS} perps={perps} market={PERPS[1]!} choose={(s) => chosen.push(s)} kept={held} keep={keep} />;
}
const mountKept = (id = 'scanner') => {
  act(() => root.unmount());
  root = createRoot(host);
  act(() =>
    root.render(
      <TestSessionProvider value={session}>
        <Kept id={id} />
      </TestSessionProvider>,
    ),
  );
};
const remount = mountKept;

it('a scan, its filter and its order come back as they were when the panel is drawn again from its settings', async () => {
  settings = {};
  mountKept();
  await press('Top funding');
  await press('Add filter');
  fill('Volume 24h above', '2000000');
  await press('Apply');
  expect(rows()).toEqual(['ETH', 'BTC']);
  remount();
  expect(rows()).toEqual(['ETH', 'BTC']);
  expect(button('Top funding')?.getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelector('[data-testid="perps-scan-applied"]')?.textContent).toContain('Volume 24h above 2M');
  await press('Clear filters');
  await press('Top funding');
  remount();
  expect(rows()).toEqual([]);
  expect(host.textContent).toContain('Start a scan from the filter menu');
});

it('the saved screen open comes back by name, and a second panel keeps its own scan', async () => {
  settings = {};
  mountKept();
  await press('Biggest gainers');
  expect(scanName().textContent).toBe('Biggest gainers');
  await act(async () => scanName().click());
  fill('Screen name', 'Movers');
  await press('Save screen');
  expect(settings.scanner).toMatchObject({ sort: { by: 'change', direction: 'desc' }, screen: (state.screens as SavedScreen[])[0]!.id });
  expect((state.screens as SavedScreen[])[0]!.filters).toMatchObject({ changeMin: '0', changeMax: null });
  mountKept('scanner-2');
  expect(rows()).toEqual([]);
  await press('Top volume');
  remount('scanner');
  expect(rows()).toEqual(['SOL', 'BTC']);
  expect(scanName().textContent).toBe('Movers');
  remount('scanner-2');
  expect(rows()).toEqual(['BTC', 'ETH', 'SOL', 'NEW']);
  expect(scanName().textContent).toBe('Top volume');
});

const changed = (changes: Record<string, string | null>) => {
  state.changes = changes;
  tickersRead = tickersNow();
  mountKept();
};
const saysNoMovers = () => host.querySelector('[data-testid="perps-scan-no-movers"]')?.textContent;

// Catches: a rising market in the list of losers, or a market whose change is not known in either, when few markets moved.
it('Biggest gainers lists risers only and Biggest losers fallers only; a list with none says so', async () => {
  settings = {};
  mountKept();
  await press('Biggest losers');
  expect(rows()).toEqual(['ETH']);
  await press('Biggest gainers');
  expect(rows()).toEqual(['SOL', 'BTC']);
  expect(host.textContent).toContain('1 has no figure to test');
  changed({ 'ETH-PERP': '0.01' });
  expect(rows()).toEqual(['SOL', 'BTC', 'ETH']);
  await press('Biggest losers');
  expect(rows()).toEqual([]);
  expect(saysNoMovers()).toBe('No market is down over 24 hours.');
  changed({ 'BTC-PERP': '-0.01', 'ETH-PERP': '0', 'SOL-PERP': '-0.02' });
  expect(rows()).toEqual(['SOL', 'BTC']);
  await press('Biggest gainers');
  expect(saysNoMovers()).toBe('No market is up over 24 hours.');
  changed({ 'BTC-PERP': null, 'ETH-PERP': null, 'SOL-PERP': null });
  expect(saysNoMovers()).toBe('No market here has a known change over 24 hours.');
});

// Catches: a form that promises every market the filters fit while the movers key leaves most of them out of the list.
it('with a movers key on, the form counts only the markets the list will show', async () => {
  settings = {};
  mountKept();
  await press('Biggest gainers');
  await filterBy({ 'Volume 24h above': '2m' });
  expect(document.querySelector('[data-testid="perps-scan-preview"]')?.textContent).toBe('1 market matches these filters');
  await press('Apply');
  expect(rows()).toEqual(['BTC']);
});

// Catches: a sort pressed on the table hiding the markets that moved the other way, as if the heading were the movers key.
it('sorting the table by its 24h heading keeps every market; only the movers keys leave markets out', async () => {
  settings = {};
  mountKept();
  await press('Top volume');
  act(() => header('24h').click());
  expect(rows()).toHaveLength(PERPS.length);
  expect(button('Biggest gainers')?.getAttribute('aria-pressed')).toBe('false');
  expect(button('Biggest losers')?.getAttribute('aria-pressed')).toBe('false');
});

it('settings that do not read as a scan start the panel with none', () => {
  settings = { scanner: { filters: { kind: 'perpetual' }, sort: 'up', screen: 7 } };
  mountKept();
  expect(rows()).toEqual([]);
  expect(host.textContent).toContain('Start a scan from the filter menu');
});

const filterBy = async (fields: Record<string, string>) => {
  await press('Add filter');
  for (const [name, value] of Object.entries(fields)) fill(name, value);
};
const labelled = (name: string) => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name);
const pressLabelled = async (name: string) => {
  const key = labelled(name);
  if (!key) throw new Error(`no ${name} button`);
  await act(async () => key.click());
};
const header = (name: string) =>
  [...host.querySelectorAll<HTMLElement>('thead button')].find((b) => b.textContent?.trim().startsWith(name))!;

// Catches: a count in the form that differs from the list it leads to, or one filter's removal that takes another with it.
it('filters combine: the form says how many match before it is applied, and each filter comes off on its own', async () => {
  settings = {};
  mountKept();
  await filterBy({ 'Volume 24h above': '2m', 'Funding 1h above (%)': '0.002' });
  expect(document.querySelector('[data-testid="perps-scan-preview"]')?.textContent).toBe('1 market matches these filters');
  await press('Apply');
  expect(rows()).toEqual(['ETH']);
  await pressLabelled('Remove filter: Funding 1h above 0.002%');
  expect(rows()).toEqual(['BTC', 'ETH']);
  await pressLabelled('Remove filter: Volume 24h above 2M');
  expect(rows()).toEqual(['NEW', 'BTC', 'ETH', 'SOL']);
});

// Catches: an empty list that blames the wrong filter, so taking it off changes nothing.
it('a scan with no match offers to take off the filter that emptied it', async () => {
  settings = {};
  mountKept();
  await filterBy({ 'Volume 24h above': '2m', 'Change 24h above (%)': '900' });
  await press('Apply');
  expect(host.textContent).toContain('No market fits this screen. Change 24h above 900% removed every market. 1 has no figure to test.');
  await press('Remove “Change 24h above 900%”');
  expect(rows()).toEqual(['BTC', 'ETH']);
});

// Catches: a sort that can't be turned off, or one that closes the trader's scan; each order is a valid one.
it('a header sorts and turns its sort off without closing the scan', async () => {
  settings = {};
  mountKept();
  await press('Top volume');
  for (const order of [
    ['ETH', 'BTC', 'SOL', 'NEW'],
    ['SOL', 'BTC', 'ETH', 'NEW'],
    ['NEW', 'BTC', 'ETH', 'SOL'],
  ]) {
    act(() => header('Funding').click());
    expect(rows()).toEqual(order);
  }
  remount();
  expect(rows()).toEqual(['NEW', 'BTC', 'ETH', 'SOL']);
});

// Catches: a click that lands on another market because the rows changed places under the pointer as prices moved.
it('figures move under the pointer, rows do not; they take their new order when it leaves', async () => {
  settings = {};
  mountKept();
  await press('Top funding');
  expect(rows()).toEqual(['ETH', 'BTC', 'SOL', 'NEW']);
  const row = host.querySelector('tr[data-symbol="BTC-PERP"]')!;
  const move = (type: string, on: Element) =>
    act(() => void on.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'mouse' })));
  move('pointermove', row);
  act(() => reprice([perp('NEW'), perp('BTC', '0.0008'), perp('ETH', '0.0004'), perp('SOL', '-0.0002')]));
  expect(rows()).toEqual(['ETH', 'BTC', 'SOL', 'NEW']);
  expect(row.textContent).toContain('+0.0100%');
  expect(host.querySelector('[data-testid="perps-scan-held"]')?.textContent).toBe('Order held while you point');
  move('pointermove', host.querySelector('thead')!);
  expect(rows()).toEqual(['BTC', 'ETH', 'SOL', 'NEW']);
  expect(host.querySelector('[data-testid="perps-scan-held"]')).toBeNull();
});

// Catches: a failed read told as “no market fits”, which sends the trader to change a filter that is right.
it('when the day’s figures can’t be read, a filter on them is not blamed and the read can be tried again', async () => {
  settings = {};
  mountKept();
  await filterBy({ 'Volume 24h above': '2m' });
  await press('Apply');
  state.tickers = 'error';
  remount();
  expect(rows()).toEqual([]);
  expect(host.textContent).toContain('Prices couldn’t load, so no market can be shown to fit a bound on them.');
  expect(host.textContent).not.toContain('removed every market');
  await press('Try again');
  expect(state.retried).toBe(1);
});

// Catches: changes to a saved scan lost without a word, or the wrong scan renamed or deleted; all of them have valid names.
it('a saved scan says when it was edited, takes the changes, and is renamed, copied and deleted by name', async () => {
  settings = {};
  mountKept();
  await press('Biggest gainers');
  await act(async () => scanName().click());
  fill('Screen name', 'Movers');
  await press('Save screen');
  const names = () => (state.screens as SavedScreen[]).map((one) => one.name);
  expect(button('Save changes')).toBeUndefined();
  act(() => header('Funding').click());
  await press('Save changes');
  expect((state.screens as SavedScreen[])[0]?.sort).toEqual({ by: 'funding', direction: 'desc' });
  expect(button('Save changes')).toBeUndefined();
  if (!document.querySelector('input[aria-label="Screen name"]')) await act(async () => scanName().click());
  fill('Screen name', 'Carry');
  await pressLabelled('Rename Movers to Carry');
  expect(names()).toEqual(['Carry']);
  await pressLabelled('Copy Carry as a new screen');
  expect(names()).toEqual(['Carry', 'Carry copy']);
  await pressLabelled('Delete Carry copy');
  await press('Delete it');
  expect(names()).toEqual(['Carry']);
});
