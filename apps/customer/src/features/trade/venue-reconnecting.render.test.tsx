// @vitest-environment happy-dom
// While the venue status read keeps failing and venue mode is retrying, each venue room says it is reconnecting from its
// template's state slot (or the one shared line where it has no template), instead of a bare skeleton. Before the
// first failure, while the read is simply pending, no room says so.
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authoredRefusal } from '../../shared/api';

const venueStatus = vi.hoisted(() => vi.fn<(signal?: AbortSignal) => Promise<unknown>>());
const session = vi.hoisted(() => ({
  userId: 'u1' as string | null,
  api: {
    rest: (path: string, _schema: unknown, options: { signal?: AbortSignal } = {}) => {
      if (path === '/venue/status') return venueStatus(options.signal);
      throw new Error(`unexpected ${path}`);
    },
    // Convert's markets and balances: never answered here, so only venue mode decides what it shows.
    call: () => new Promise(() => undefined),
  },
}));
vi.mock('../session', () => ({ useSession: () => session }));
vi.mock('../session/session', () => ({ useSession: () => session }));

import { StakingRoom } from './staking/StakingRoom';
import { VaultsRoom } from './vaults/VaultsRoom';
import { loadOrdersPanel } from '../money';
import TradeDeskScreen from '../../screens/trade/desk/index';
import FuturesScreen from '../../screens/trade/futures/index';
import PerpsScreen from '../../screens/trade/perps/index';
import ConvertScreen from '../../screens/trade/convert/index';

const OrdersPanel = await loadOrdersPanel();
const WORDS = 'Reconnecting to the trading service. This opens when it answers.';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const flush = () => act(async () => void (await Promise.resolve()));

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  venueStatus.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const ROOMS: Array<[string, () => ReactElement]> = [
  // `/trade/account` opens the futures desk with the trading account's sheet asked for (`?open=account`).
  ['/trade/account', () => <FuturesScreen path="/trade/futures" search="?open=account" params={{}} />],
  // `/trade/positions` is the futures desk, its Positions panel's All venues tab.
  ['/trade/positions', () => <FuturesScreen path="/trade/positions" search="" params={{}} />],
  ['/trade/staking', () => <StakingRoom />],
  ['/trade/vaults', () => <VaultsRoom />],
  ['Activity’s Orders tab', () => <OrdersPanel />],
  ['/trade/spot/:pair', () => <TradeDeskScreen path="/trade/spot/BTC-USDC" search="" params={{ pair: 'BTC-USDC' }} />],
  // The perp desk reading venue mode itself (no opener handed it a read).
  ['the perp desk', () => <PerpsScreen path="/trade/futures" search="" params={{}} />],
  ['/trade/convert', () => <ConvertScreen path="/trade/convert" search="" params={{}} />],
];

const statusLines = () => [...host.querySelectorAll('[role="status"]')].map((node) => node.textContent ?? '');

describe('a venue room while the venue status read keeps failing, #13031 #13156', () => {
  it.each(ROOMS)('%s says nothing extra while the first read is pending', async (_name, room) => {
    venueStatus.mockReturnValue(new Promise(() => undefined));
    act(() => root.render(room()));
    await flush();
    expect(host.textContent).not.toContain(WORDS);
  });

  it.each(ROOMS)('%s says it is reconnecting in a status line while the read is retrying', async (_name, room) => {
    venueStatus.mockResolvedValue(authoredRefusal('unreachable', { key: 'gatewayUnreachable' }, 503));
    act(() => root.render(room()));
    await flush();
    // Twenty seconds of failed reads, every one retried.
    for (let elapsed = 0; elapsed < 20_000; elapsed += 1_000) {
      await act(async () => void vi.advanceTimersByTime(1_000));
      await flush();
    }
    expect(venueStatus.mock.calls.length).toBeGreaterThan(3);
    expect(statusLines()).toContain(WORDS);
  });
});
