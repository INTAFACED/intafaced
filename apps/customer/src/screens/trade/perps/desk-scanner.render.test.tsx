// @vitest-environment happy-dom
// The perp desk's market scanner, driven as a person does: no scan until a start is picked in one press, a filter added, the screen saved with its
// market kind and order, and reopened as it was. Every row is worked from the one bulk read and the desk's listing.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SavedScreen } from '@intafaced/contracts/watchlists-preferences';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { DeskScanner, type ScanKept } from './DeskScanner';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({ screens: [] as unknown[] }));
vi.mock('../../../features/session/session', () => ({ useSession: () => ({ api: {}, userId: 'user-1' }) }));
vi.mock('../../../features/watchlists', async (original) => ({
  ...(await original<typeof import('../../../features/watchlists')>()),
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
vi.mock('../../../data', async (original) => ({
  ...(await original<typeof import('../../../data')>()),
  useVenueTickers: () => ({
    status: 'ready',
    asOf: 0,
    data: {
      value: {
        'BTC-PERP': ticker('BTC-PERP', '0.02', '9000000'),
        'ETH-PERP': ticker('ETH-PERP', '-0.03', '5000000'),
        'SOL-PERP': ticker('SOL-PERP', '0.08', '1000000'),
      },
    },
  }),
}));

const perp = (base: string, rate?: string) =>
  ({
    symbol: `${base}-PERP`,
    kind: 'perpetual',
    baseAsset: base,
    quoteAsset: 'USDC',
    tickSize: '0.1',
    lotSize: '0.01',
    mark: { known: true, value: '100' },
    // Eight-hour funding: the scanner compares hourly rates.
    funding: rate ? { known: true, value: { rate, intervalSeconds: 28800, nextFundingAt: '2026-12-03T16:00:00Z' } } : { known: false },
  }) as VenueMarket;
const PERPS = [perp('NEW'), perp('BTC', '0.0001'), perp('ETH', '0.0004'), perp('SOL', '-0.0002')];
const STATUS = { venue: { displayName: 'TEST Venue' }, test: true } as VenueUp;

let host: HTMLDivElement;
let root: Root;
let chosen: string[];
const mount = () => {
  root = createRoot(host);
  act(() => root.render(<DeskScanner status={STATUS} perps={PERPS} market={PERPS[1]!} choose={(s) => chosen.push(s)} />));
};
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  state.screens = [];
  chosen = [];
  mount();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
});

const rows = () => [...host.querySelectorAll<HTMLElement>('tbody tr[data-symbol]')].map((row) => row.dataset.symbol!.replace('-PERP', ''));
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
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

it('orders every perpetual by one press, a market with no figure last', async () => {
  expect(host.textContent).toContain('Start a scan from the filter menu');
  expect(rows()).toEqual([]);
  await press('Biggest gainers');
  expect(rows()).toEqual(['SOL', 'BTC', 'ETH', 'NEW']);
  await press('Biggest losers');
  expect(rows()).toEqual(['ETH', 'BTC', 'SOL', 'NEW']);
  await press('Top volume');
  expect(rows()).toEqual(['BTC', 'ETH', 'SOL', 'NEW']);
  await press('Top funding');
  expect(rows()).toEqual(['ETH', 'BTC', 'SOL', 'NEW']);
  expect(host.querySelector('tr[data-symbol="ETH-PERP"]')?.textContent).toContain('+0.0050%');
  act(() => host.querySelector<HTMLElement>('button[aria-label^="SOL-PERP"]')!.click());
  expect(chosen).toEqual(['SOL-PERP']);
});

it('adds a filter and saves the screen; it reopens on the same markets, filter and order', async () => {
  await press('Top funding');
  await press('Add filter');
  fill('Volume 24h above', '2000000');
  await press('Apply');
  expect(rows()).toEqual(['ETH', 'BTC']);
  await press('Untitled scan');
  fill('Screen name', 'Paid to short');
  await press('Save screen');
  const [saved] = state.screens as SavedScreen[];
  expect(saved).toMatchObject({
    name: 'Paid to short',
    filters: { kind: 'perpetual', volumeMin: '2000000' },
    sort: { by: 'funding', direction: 'desc' },
  });

  act(() => root.unmount());
  mount();
  expect(rows()).toEqual([]);
  await press('Untitled scan');
  const select = [...document.querySelectorAll('select')].find((el) => [...el.options].some((o) => o.text === 'Paid to short'))!;
  act(() => {
    select.value = saved!.id;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(rows()).toEqual(['ETH', 'BTC']);
  expect(button('Top funding')?.getAttribute('aria-pressed')).toBe('true');
});

it('a second press on a start clears the scan', async () => {
  await press('Top volume');
  expect(rows()).toEqual(['BTC', 'ETH', 'SOL', 'NEW']);
  await press('Top volume');
  expect(rows()).toEqual([]);
});

// ---- The scan kept in the panel's own layout settings: the frame unmounts a panel on a layout switch and a reload.

/** The panel's layout settings, as the frame holds them: kept across a remount. */
let settings: Record<string, unknown>;
function Kept({ id }: { id: string }) {
  const [held, setHeld] = useState(() => settings[id]);
  const keep = (scan: ScanKept) => {
    settings[id] = JSON.parse(JSON.stringify(scan));
    setHeld(settings[id]);
  };
  return <DeskScanner status={STATUS} perps={PERPS} market={PERPS[1]!} choose={(s) => chosen.push(s)} kept={held} keep={keep} />;
}
const mountKept = (id = 'scanner') => {
  act(() => root.unmount());
  root = createRoot(host);
  act(() => root.render(<Kept id={id} />));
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
  expect(host.querySelector('[data-testid="perps-scan-applied"]')?.textContent).toContain('2000000');
  // Cleared and unsorted is kept as well.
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
  await press('Untitled scan');
  fill('Screen name', 'Movers');
  await press('Save screen');
  expect(settings.scanner).toMatchObject({ sort: { by: 'change', direction: 'desc' }, screen: (state.screens as SavedScreen[])[0]!.id });
  mountKept('scanner-2');
  expect(rows()).toEqual([]);
  await press('Top volume');
  remount('scanner');
  expect(rows()).toEqual(['SOL', 'BTC', 'ETH', 'NEW']);
  expect(button('Movers')).toBeDefined();
  remount('scanner-2');
  expect(rows()).toEqual(['BTC', 'ETH', 'SOL', 'NEW']);
  expect(button('Untitled scan')).toBeDefined();
});

it('settings that do not read as a scan start the panel with none', () => {
  settings = { scanner: { filters: { kind: 'perpetual' }, sort: 'up', screen: 7 } };
  mountKept();
  expect(rows()).toEqual([]);
  expect(host.textContent).toContain('Start a scan from the filter menu');
});
