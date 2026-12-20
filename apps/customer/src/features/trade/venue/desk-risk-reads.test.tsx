// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountRow } from '../screen/futures/desk-reads';
import { useVenueAccount, useTradingAddress, type VenueAccount } from './VenueKit';
import { TestVenueProvider } from './venue.testkit';
import { TestSessionProvider } from '../../session';
import { TestResourceProvider } from '../../../shared/resource';
import { createApiClient } from '../../../shared/api';
import { venueApi, type VenueMarket, type VenueUp } from '../venue-api';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A signed-in TEST session reading an outside wallet's 0.5 ETH long from 2000 (mark 2010, opened for 0.1 in fees),
// through the app's own venue reads. Nothing is ever sent: only /info reads answer.
const owner = '0x' + '1'.repeat(40);
const status = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid-testnet', displayName: 'TEST venue', proofLevel: 'partner-sandbox' },
  test: true,
  label: 'TEST',
  chainId: 421614,
  builder: null,
  walletReads: { baseUrl: 'https://api.hyperliquid-testnet.xyz', perpDexs: [] },
} as unknown as VenueUp;
const position = {
  coin: 'ETH',
  szi: '0.5',
  entryPx: '2000',
  positionValue: '1005',
  unrealizedPnl: '5',
  marginUsed: '100',
  liquidationPx: null,
  leverage: { type: 'isolated', value: 10 },
};
const stop = (oid: number, sz: string, triggerPx: string) => ({
  coin: 'ETH',
  side: 'A',
  limitPx: triggerPx,
  triggerPx,
  isTrigger: true,
  oid,
  orderType: 'Stop Market',
  tif: 'Gtc',
  reduceOnly: true,
  sz,
  origSz: sz,
});
const asOf = '2026-12-20T13:40:00Z';
const now = Date.parse(asOf);
const fill = {
  coin: 'ETH',
  px: '2000',
  sz: '0.5',
  side: 'B',
  time: now - 5000,
  startPosition: '0',
  dir: 'Open Long',
  closedPnl: '0',
  oid: 5,
  crossed: true,
  fee: '0.1',
  tid: 328,
  feeToken: 'USDC',
  hash: '0x' + '0'.repeat(64),
};
// The desk reads the builder fee from its own settings; this TEST session's is zero.
const deskStatus = { ...status, builder: { feeBps: '0' } } as VenueUp;
const perp = { symbol: 'ETH-PERP', quoteAsset: 'USDC', takerFeeBps: { known: true, value: '5' } } as unknown as VenueMarket;

type Orders = 'pending' | 'fail' | unknown[];
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(asOf));
});
afterEach(() => {
  vi.useRealTimers();
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function desk(orders: { now: Orders }) {
  const sent: string[] = [];
  const held: ((r: Response) => void)[] = [];
  const answers: Record<string, unknown> = {
    clearinghouseState: {
      marginSummary: { accountValue: '125.5', totalNtlPos: '1005', totalRawUsd: '120.5', totalMarginUsed: '100' },
      crossMaintenanceMarginUsed: '12.55',
      withdrawable: '25.5',
      assetPositions: [{ type: 'oneWay', position }],
      time: now,
    },
    spotClearinghouseState: { balances: [] },
    userAbstraction: 'default',
    meta: { universe: [{ name: 'ETH', szDecimals: 4, maxLeverage: 25 }] },
    spotMeta: { universe: [], tokens: [] },
    userFillsByTime: [fill],
    userFills: [fill],
  };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { type: string; user?: string };
    if (!String(url).endsWith('/info') || (body.user && body.user !== owner)) sent.push(String(url));
    if (body.type === 'frontendOpenOrders') {
      if (orders.now === 'pending') return new Promise<Response>((answer) => held.push(answer));
      if (orders.now === 'fail') return new Response('down', { status: 502 });
      return Response.json(orders.now);
    }
    return Response.json(answers[body.type] ?? null);
  });
  const api = createApiClient({
    fetch: async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://app.test').pathname.replace(/^\/api\/v1/, '');
      if (path === '/venue/status') return Response.json(status);
      if (path === '/api/trade/trpc/venueOrderLabels.list') return Response.json({ result: { data: { labels: [], types: [] } } });
      if (path === '/venue/builder-fee-approval')
        return Response.json({ venueId: status.venue.id, value: '0', asOf: new Date(now).toISOString() });
      sent.push(path);
      return Response.json({}, { status: 404 });
    },
  } as never);
  const venue = venueApi(api);
  let account: VenueAccount | null = null;
  function Probe() {
    const addr = useTradingAddress();
    account = useVenueAccount(addr, { positions: true });
    return (
      <AccountRow
        status={deskStatus}
        owner={addr}
        market={perp}
        perps={[perp]}
        run={vi.fn()}
        heldKey={() => undefined}
        onSettled={() => {}}
      />
    );
  }
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  // The venue's status loads before the wallet connects, as on the desk, so the wallet reads go to the venue itself.
  const page = (wallet: unknown) => (
    <TestResourceProvider value={() => ({ resource: { status: 'loading' }, reload: () => {} }) as never}>
      <TestSessionProvider value={{ userId: 'u-1', api } as never}>
        <TestVenueProvider api={venue} wallet={wallet as never}>
          <Probe />
        </TestVenueProvider>
      </TestSessionProvider>
    </TestResourceProvider>
  );
  await act(async () => root.render(page({ status: 'disconnected', address: null, wallets: [], guard: null })));
  await act(async () => void (await new Promise((r) => setTimeout(r, 75))));
  await act(async () =>
    root.render(page({ status: 'connected', address: owner, wallets: [], guard: { ok: true, observed: 421614, configured: 421614 } })),
  );
  const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 75))));
  await settle();
  return {
    sent,
    stops: () => host.querySelector('[data-testid="venue-risk-stops"]')?.textContent,
    answerHeld: async (value: unknown[]) => {
      for (const answer of held.splice(0)) answer(Response.json(value));
      await settle();
    },
    reload: async () => {
      await act(async () => account!.reload());
      await settle();
    },
  };
}

describe('the desk risk row from the venue reads (J-derivatives-32 #1)', () => {
  it('a stop for 0.1 of a 0.5 long is not shown as stopping the whole position', async () => {
    const whole = await desk({ now: [stop(1, '0.5', '1900')] });
    expect(whole.stops()).toBe('-50.58 USDC');
    act(() => root.unmount());
    host.remove();
    const part = await desk({ now: [stop(1, '0.1', '1900')] });
    expect(part.stops()).toBe('-10.12 USDC · closes 0.1 of 0.5 ETH-PERP; 0.4 stays open');
    expect(part.sent).toEqual([]);
  });

  it('two stops give the same answer in either order', async () => {
    const one = await desk({ now: [stop(1, '0.1', '1900'), stop(2, '0.4', '1800')] });
    const first = one.stops();
    act(() => root.unmount());
    host.remove();
    const two = await desk({ now: [stop(2, '0.4', '1800'), stop(1, '0.1', '1900')] });
    expect(two.stops()).toBe(first);
    expect(first).toBe('-90.56 USDC');
  });

  it('open orders not answered yet read apart from an answer that is empty', async () => {
    const orders: { now: Orders } = { now: 'pending' };
    const d = await desk(orders);
    expect(d.stops()).toBe('Not known yet: your open orders are loading');
    orders.now = [];
    await d.answerHeld([]);
    expect(d.stops()).toBe('None set');
    expect(d.sent).toEqual([]);
  });

  it('a failed orders read never says none set, and the figure comes back when the read does', async () => {
    const orders: { now: Orders } = { now: 'fail' };
    const d = await desk(orders);
    expect(d.stops()).toBe('Not known: your open orders couldn’t be read just now');
    orders.now = [stop(1, '0.1', '1900')];
    await d.reload();
    expect(d.stops()).toBe('-10.12 USDC · closes 0.1 of 0.5 ETH-PERP; 0.4 stays open');
  });
});
