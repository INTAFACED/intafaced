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

const state = vi.hoisted(() => ({ screens: [] as unknown[] }));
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
const EMPTY_SNAP = { status: 'empty' as const };
const testPoller = Object.assign({} as Poller, {
  source: (key: string) => ({
    subscribe: () => () => undefined,
    getSnapshot: () => (key.includes('venue-tickers') ? VENUE_TICKERS_SNAP : EMPTY_SNAP),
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
  setDefaultPoller(testPoller);
  host = document.createElement('div');
  document.body.append(host);
  state.screens = [];
  chosen = [];
  mount();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  setDefaultPoller(null);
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
  expect(host.querySelector('[data-testid="perps-scan-applied"]')?.textContent).toContain('2000000');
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
