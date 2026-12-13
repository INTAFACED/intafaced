// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../venue-api';
import type { VenueAccount as Account } from '../../venue/VenueKit';
import { savePreferences } from '../../../../shared/preferences';
import { RiskAlertsPanel } from '../../positions/RiskAlertsPanel';
import ConvertScreen from '../convert/index';
import { VenueAccount } from './VenueAccount';
import { Blotter } from './VenueBlotter';
import { VenueFunding } from './VenueFunding';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const AT = '2026-12-04T15:49:56.000Z';

const reads = vi.hoisted(() => ({ venue: (_key: string): unknown => null, polled: (_key: string): unknown => null }));
vi.mock('../../venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../venue/shared-read')>()),
  useVenueRead: (_load: unknown, key: string) => {
    const value = reads.venue(key);
    return { data: value === null ? null : { asOf: '2026-12-04T16:00:00.000Z', value }, failure: null, reload: () => {} };
  },
}));
vi.mock('../../../protocol/wallet/use-polled', () => ({
  usePolled: (_load: unknown, key: string) => ({ data: reads.polled(key), failure: null, reload: () => {} }),
}));
vi.mock('../../../session/session', async (original) => ({
  ...(await original<typeof import('../../../session')>()),
  useSession: () => ({ userId: 'u-test', api: { rest: () => new Promise(() => undefined) } }),
  useApi: () => ({}),
}));
vi.mock('../../../protocol/wallet/WalletProvider', async (original) => ({
  ...(await original<typeof import('../../../protocol')>()),
  useWallet: () => ({ status: 'connected', address: OWNER, chainId: null, guard: null, wallets: [], sign: vi.fn() }),
}));
vi.mock('../../venue/VenueKit', async (original) => ({
  ...(await original<typeof import('../../venue/VenueKit')>()),
  VenueFrame: ({ children }: { children: ReactNode }) => <>{children}</>,
  WalletBar: () => null,
  useOwner: () => OWNER,
  useTradingAddress: () => OWNER,
  useOwnMadeWalletConnectedOnEveryDevice: () => undefined,
  useDeskSigning: () => null,
  useVenueApi: () => ({}),
  useVenueAccount: () => ({
    balances: { data: { value: [] }, failure: null, reload: () => {} },
    openOrders: { data: { value: [] }, failure: null, reload: () => {} },
    reload: () => {},
  }),
}));
vi.mock('../../use-venue-mode', async (original) => ({
  ...(await original<typeof import('../../use-venue-mode')>()),
  useVenueMode: () => ({ mode: 'on', status, reload: () => undefined }),
}));
vi.mock('../../account/AccountMode', async (original) => ({
  ...(await original<typeof import('../../account/AccountMode')>()),
  useAccountMode: () => ({ state: 'reading' }),
}));
vi.mock('../../venue/VenueSession', () => ({
  VenueSessionPanel: () => null,
  useDeskSession: () => ({ signing: null }),
}));
vi.mock('./VenueProtect', async (original) => ({
  ...(await original<typeof import('./VenueProtect')>()),
  useExitSigner: () => null,
}));

const payment = {
  paymentId: 'p1',
  symbol: 'BTC-PERP',
  side: 'long',
  size: '1',
  markPrice: '60000',
  rate: '0.0001',
  amount: '-6',
  asset: 'USDC',
  periodAt: AT,
};
const settlement = {
  symbol: 'BTC-PERP',
  kind: 'deployer_halt',
  side: 'long',
  size: '1',
  price: '60000',
  realisedPnl: '5',
  cancelledOrders: [],
  settledAt: AT,
};
const status = {
  enabled: true,
  available: true,
  venue: { id: 'test-venue', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
  deposit: null,
} as Partial<VenueUp> as VenueUp;
const market = {
  symbol: 'BTC-PERP',
  baseAsset: 'BTC',
  tickSize: '0.1',
  lotSize: '0.001',
  funding: { known: false },
} as Partial<VenueMarket> as VenueMarket;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  savePreferences({ timeZone: 'UTC+8' });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  vi.useRealTimers();
  act(() => root.unmount());
  host.remove();
  savePreferences({ timeZone: 'device' });
});
const show = (node: ReactNode) => act(async () => root.render(node));
const press = (name: string) =>
  act(async () =>
    [...host.querySelectorAll<HTMLElement>('button, [role="radio"], [role="tab"]')].find((b) => b.textContent === name)!.click(),
  );
const said = (selector: string) => host.querySelector(selector)?.textContent;

const OWN = /^4 Dec( 2026)?, 23:49 UTC\+8$/;

it('funding payments and their statement', async () => {
  reads.venue = (key) => (key.startsWith('funding:') ? [payment] : null);
  await show(<VenueFunding market={market} owner={OWNER} venueName="TEST Venue" test />);
  expect(said('[data-payment] time')).toMatch(OWN);
  expect(said('[data-statement-period] time')).toMatch(OWN);
});

it('bills', async () => {
  reads.venue = (key) => (key.startsWith('bills-fund:') ? [payment] : key.startsWith('bills-') ? [] : null);
  await show(<VenueAccount status={status} owner={OWNER} />);
  await press('Bills');
  expect(said('[data-bill="funding"] time')).toMatch(OWN);
});

it('settlements', async () => {
  reads.venue = (key) => (key.startsWith('settlements:') ? [settlement] : null);
  const read = <T,>(value: T) => ({ data: { venueId: 'test-venue', asOf: AT, value }, failure: null, reload: () => {} });
  const account: Account = {
    balances: read([]),
    openOrders: read([]),
    fills: read([]),
    positions: read([]),
    approval: read('0'),
    reload: () => {},
  };
  await show(
    <Blotter
      status={status}
      market={market}
      perps={[market]}
      owner={OWNER}
      account={account}
      run={() => Promise.resolve({ kind: 'rejected' })}
      onBreakeven={() => {}}
      breakevenBusy={false}
      breakevenNote={() => null}
      desk={{ onTrade: () => {} }}
    />,
  );
  await press('History');
  expect(said('[data-settled] time')).toMatch(OWN);
});

const local = new Date(AT);
const DEVICE = new RegExp(
  `^${local.getDate()} Dec( 2026)?, ${[local.getHours(), local.getMinutes(), 56].map((n) => String(n).padStart(2, '0')).join(':')}$`,
);

it('recent conversions, on the device clock', async () => {
  vi.setSystemTime(Date.parse(AT) + 2 * 86_400_000);
  savePreferences({ timeZone: 'device' });
  const usdc = { asset: 'USDC', amount: '10' };
  const conversion = {
    actionKey: 'a1',
    kind: 'instant',
    venueClientOrderId: '0x1',
    state: 'filled',
    paid: usdc,
    received: { asset: 'PURR', amount: '5' },
    filledAt: AT,
    acceptedAt: AT,
  };
  reads.polled = (key) =>
    key.endsWith('venue-pairs') ? { assets: [], restricted: [], pairs: [], cash: [] } : { conversions: [conversion], orders: [], asOf: AT };
  await show(<ConvertScreen path="/trade/convert" search="" params={{}} />);
  expect(said('[data-testid="cvt-recent-row"] [data-cell="time"]')).toMatch(new RegExp(DEVICE.source.replace(':56$', '$')));
});

it('risk alerts, on the device clock', async () => {
  savePreferences({ timeZone: 'device' });
  const alert = {
    sequence: 1,
    alertKey: 'k1',
    symbol: 'BTC-PERP',
    kind: 'liquidation',
    asset: 'USDC',
    level: '100',
    marginWithResult: '10',
    maintenance: '10',
    marginRatio: '100',
    asked: null,
    at: AT,
  };
  reads.polled = () => ({
    venue: { id: 'test-venue', name: 'TEST Venue', test: true },
    owner: OWNER,
    symbol: 'BTC-PERP',
    asset: 'USDC',
    position: null,
    setting: null,
    alerts: [alert],
  });
  await show(<RiskAlertsPanel owner={OWNER} symbol="BTC-PERP" venueName="TEST Venue" />);
  expect(said('[data-testid="risk-alerts"] time')).toMatch(DEVICE);
});
