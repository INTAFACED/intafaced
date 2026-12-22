// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { RECORDED_OWNER, recordedVenueFetch } from '../../../shared/recorded-venue.testkit';
import { venueApi } from '../venue-api';
import { useVenueAccount } from './VenueKit';
import { TestVenueProvider } from './venue.testkit';

await import('./wallet-reads');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse('2026-12-04T12:00:00Z');
const USER = RECORDED_OWNER.toLowerCase();
const STATUS = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid-testnet', displayName: 'TEST venue (testnet)', proofLevel: 'partner-sandbox' },
  test: true,
  label: 'TEST',
  chainId: 421614,
  builder: null,
  walletReads: { baseUrl: 'https://api.hyperliquid-testnet.xyz', perpDexs: [] },
};

type Sent = { method: string; subscription?: { type: string } };

class VenueSocket {
  static last: VenueSocket;
  readonly sent: Sent[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    VenueSocket.last = this;
  }
  send(data: string) {
    const message = JSON.parse(data) as Sent;
    this.sent.push(message);
    if (message.method === 'subscribe') this.push('subscriptionResponse', message);
  }
  close() {}
  push(channel: string, data: unknown) {
    this.onmessage?.({ data: JSON.stringify({ channel, data }) });
  }
}

const venue = { positions: [] as unknown[], orders: [] as unknown[], timeMs: NOW };
const btc = {
  type: 'oneWay',
  position: {
    coin: 'BTC',
    szi: '0.001',
    entryPx: '60000.0',
    positionValue: '60.0',
    unrealizedPnl: '0.0',
    marginUsed: '6.0',
    liquidationPx: null,
    leverage: { type: 'cross', value: 10 },
  },
};
const state = () => ({
  marginSummary: { accountValue: '100.0', totalNtlPos: '0.0', totalRawUsd: '100.0', totalMarginUsed: '0.0' },
  crossMarginSummary: { accountValue: '100.0', totalNtlPos: '0.0', totalRawUsd: '100.0', totalMarginUsed: '0.0' },
  crossMaintenanceMarginUsed: '0.0',
  withdrawable: '100.0',
  assetPositions: venue.positions,
  time: venue.timeMs,
});
const stop = { coin: 'BTC', side: 'A', limitPx: '50000.0', sz: '0.001', oid: 77, timestamp: NOW, origSz: '0.001', reduceOnly: true };

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  Object.assign(venue, { positions: [], orders: [], timeMs: NOW });
  const replay = recordedVenueFetch('J-derivatives-01-hl-venue');
  vi.stubGlobal('WebSocket', VenueSocket);
  vi.stubGlobal(
    'fetch',
    async (input: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => {
      const { type } = JSON.parse(init.body) as { type: string };
      if (type === 'clearinghouseState') return Response.json(state());
      if (type === 'frontendOpenOrders') return Response.json(venue.orders);
      if (type === 'userFillsByTime') return Response.json([]);
      const answer = await replay(input, init);
      return new Response(await answer.text(), { status: answer.status });
    },
  );
  const api = createApiClient({
    fetch: async (input) => {
      const path = new URL(String(input), 'http://app.test').pathname.replace(/^\/api\/v1/, '');
      if (path === '/venue/status') return Response.json(STATUS);
      if (path === '/api/trade/trpc/venueOrderLabels.list') return Response.json({ result: { data: { labels: [], types: [] } } });
      return Response.json({ code: 'NotFound', message: `TEST: ${path} is not asked here` }, { status: 404 });
    },
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const door = venueApi(api);
  act(() =>
    root.render(
      <TestVenueProvider api={door}>
        <Desk />
      </TestVenueProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function Desk() {
  const account = useVenueAccount(RECORDED_OWNER, { positions: true });
  const list = (rows: readonly unknown[] | undefined) => (rows ? String(rows.length) : 'not read');
  return (
    <>
      <output data-testid="positions">{list(account.positions.data?.value)}</output>
      <output data-testid="orders">{list(account.openOrders.data?.value)}</output>
      <output data-testid="fills">{list(account.fills.data?.value)}</output>
    </>
  );
}
const shown = () => ['positions', 'orders', 'fills'].map((id) => host.querySelector(`[data-testid="${id}"]`)!.textContent);
const answersArrive = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const venueSays = async (channel: string, data: unknown) => {
  act(() => VenueSocket.last.push(channel, data));
  await answersArrive();
};

// Catches: a position, a fill or an order that ended waiting for the desk's next two-second read, or for the fifteen-second one
// behind it, after the venue has said it; the figures are right once they come, so only the missing timer shows the wait.
it('what the venue says happened is on the desk before any timer runs', async () => {
  venue.orders = [stop];
  await answersArrive();
  expect(shown()).toEqual(['0', '1', '0']);
  await act(async () => VenueSocket.last.onopen?.());
  await act(async () => void (await vi.advanceTimersByTimeAsync(16_000)));
  expect(shown()).toEqual(['0', '1', '0']);
  await venueSays('openOrders', { user: USER, dex: '', orders: [stop] });

  Object.assign(venue, { positions: [btc], timeMs: NOW + 17_000 });
  const fill = { coin: 'BTC', px: '60000.0', sz: '0.001', side: 'B', time: NOW + 16_500, startPosition: '0.0', dir: 'Open Long' };
  await venueSays('userFills', {
    user: USER,
    fills: [{ ...fill, closedPnl: '0.0', hash: '0x1', oid: 78, crossed: true, fee: '0.02', tid: 1, feeToken: 'USDC' }],
  });
  expect(shown()).toEqual(['1', '1', '1']);

  await venueSays('orderUpdates', [{ order: { ...stop, sz: '0.001' }, status: 'canceled', statusTimestamp: NOW + 16_600 }]);
  expect(shown()).toEqual(['1', '0', '1']);
});
