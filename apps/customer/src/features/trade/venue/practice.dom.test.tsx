// @vitest-environment happy-dom
// Practice money must never pass for real money, and no order may go out while the real prices it fills at are away.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setPractice } from '../../../shared/practice';
import { TestResourceProvider } from '../../../shared/resource';
import { TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import { venueRows } from '../../money/screen/where-it-sits';
import { WhereItSits } from '../../money/screen/WhereItSits';
import { RecordsFrame } from '../screen/records/RecordsFrame';
import { flatFrame } from '../screen/futures/flat-frame.test-util';
import { VenueFuturesDesk } from '../screen/futures/VenueFuturesDesk';
import { TradeDock } from '../screen/venue-trade/TradeDock';
import type { OrderIntent, VenueMarket, VenueUp } from '../venue-api';
import { useVenueActions, type VenueAccount } from './VenueKit';
import { ReviewDialog } from './VenueReview';
import { TestVenueProvider } from './venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const NOW = Date.parse('2026-12-23T12:00:42.000Z');
const LAST_PRICE = '2026-12-23T12:00:00.000Z';
const AWAY = 'Real prices are away. Last price 42 s ago. You can cancel orders; nothing else goes out until prices are back.';
const UNREAD = { data: null, failure: null, reload: () => undefined };

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'practice', displayName: 'Practice', proofLevel: 'partner-sandbox' },
  chainId: 421614,
  builder: null,
  test: true,
  routes: false,
  tradesSignedBy: 'session_key',
};
const BTC: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['cross', 'isolated'],
  maxLeverageBps: 400000,
  tickSize: '1',
  lotSize: '0.00001',
  makerFeeBps: { known: true, value: '1.5' },
  takerFeeBps: { known: true, value: '4.5' },
  listedBy: { known: false },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: false },
  feed: { known: true, value: { state: 'live', lastOracleUpdateAt: LAST_PRICE, staleRule: { known: false } } },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '62620' },
  funding: { known: false },
};
const BTC_AWAY: VenueMarket = {
  ...BTC,
  status: 'cancel_only',
  feed: { known: true, value: { state: 'stale', lastOracleUpdateAt: LAST_PRICE, staleRule: { known: false } } },
};
const ORDER: OrderIntent = {
  kind: 'place_order',
  symbol: 'BTC-PERP',
  side: 'buy',
  type: 'limit',
  amount: '0.01',
  price: '60000',
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: 'order:tester:btc-perp:1',
  builderFee: null,
};
const ACCOUNT: VenueAccount = { balances: UNREAD, positions: UNREAD, openOrders: UNREAD, fills: UNREAD, approval: UNREAD, reload: vi.fn() };

let host: HTMLDivElement;
let root: Root;
let market: VenueMarket;
let asked: string[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  market = BTC;
  asked = [];
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  setPractice(false);
  vi.useRealTimers();
});

const read = (_load: unknown, key: string) => {
  asked.push(key);
  return key === 'venue-markets' ? { data: { asOf: LAST_PRICE, value: [market] }, failure: null, reload: () => undefined } : UNREAD;
};

function show(children: ReactNode) {
  act(() =>
    root.render(
      <TestVenueProvider
        owner={OWNER}
        wallet={{ status: 'connected', address: OWNER, wallets: [], problem: null }}
        risk
        resource
        actions={{ run: vi.fn(), resend: vi.fn() }}
        api={{}}
        account={{ balances: UNREAD, positions: UNREAD, openOrders: UNREAD, fills: UNREAD }}
        read={read}
      >
        <TestSessionProvider value={{ api: { call: () => new Promise(() => {}) }, userId: 'u1' }}>{children}</TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
}

const total = (
  <TestResourceProvider value={() => ({ resource: { status: 'loading' }, reload: () => undefined })}>
    <TestWalletProvider value={{ status: 'connected', address: OWNER, wallets: [] }}>
      <WhereItSits status={STATUS} />
    </TestWalletProvider>
  </TestResourceProvider>
);
const ticket = (
  <TradeDock testId="ticket" wallet={OWNER} title="Buy Bitcoin" step="form">
    {null}
  </TradeDock>
);
const review = (
  <ReviewDialog
    title="Review: open long"
    preview={{
      asOf: LAST_PRICE,
      venueId: STATUS.venue.id,
      value: {
        symbol: 'BTC-PERP',
        kind: 'perpetual',
        lock: { asset: 'USDC', amount: '600' },
        role: 'taker',
        venueFee: { known: true, value: { asset: 'USDC', amount: '0.27' } },
        builderFee: { known: true, value: { asset: 'USDC', amount: '0' } },
        fill: { known: false },
        perpetual: null,
      },
    }}
    intent={ORDER}
    status={STATUS}
    account={ACCOUNT}
    owner={OWNER}
    run={vi.fn()}
    confirmLabel="Open long"
    result={null}
    onConfirm={vi.fn()}
    onClose={vi.fn()}
  />
);
const orders = <RecordsFrame room="orders">{null}</RecordsFrame>;
const positions = <RecordsFrame room="positions">{null}</RecordsFrame>;
const PLACES = [
  ['the total', total],
  ['the order ticket', ticket],
  ['the review', review],
  ['the orders', orders],
  ['the positions', positions],
] as const;

const marks = () => [...document.querySelectorAll('[data-practice]')];
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name)!;

describe('the word Practice', () => {
  it.each(PLACES)('stands at %s while the money is practice money, and says what it means', (_where, place) => {
    setPractice(true);
    show(place);
    const [mark] = marks();
    expect(mark?.querySelector('button')?.textContent).toBe('Practice');
    const says = document.getElementById(mark!.querySelector('button')!.getAttribute('aria-describedby')!);
    expect(says?.textContent).toBe('Practice money at real market prices. It isn’t real money and can’t be withdrawn.');
  });

  it.each(PLACES)('adds nothing at %s at any other venue, and asks for nothing', (_where, place) => {
    show(place);
    expect(marks()).toHaveLength(0);
    expect(document.querySelector('[data-testid="prices-away"]')).toBeNull();
    expect(asked).not.toContain('venue-markets');
  });
});

it('none of the practice balance counts as money that can be withdrawn', () => {
  const balance = [{ asset: 'USDC', free: '100', locked: '0', total: '100' }];
  expect(venueRows(balance, [])[0]?.withdrawable).toBe('100');
  setPractice(true);
  expect(venueRows(balance, [])[0]?.withdrawable).toBe('0');
});

describe('while real prices are away', () => {
  beforeEach(() => {
    market = BTC_AWAY;
    setPractice(true);
  });

  it('the ticket can’t be sent and says how old the last price is', () => {
    show(<VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />);
    const send = button('Review long');
    expect(send.disabled).toBe(true);
    expect(document.getElementById(send.getAttribute('aria-describedby')!)?.textContent).toBe(AWAY);
  });

  it('an open review can’t be confirmed, and can once prices are back', () => {
    show(review);
    expect(button('Open long').disabled).toBe(true);
    expect(document.querySelector('[data-testid="prices-away"]')?.textContent).toBe(AWAY);
    market = BTC;
    show(review);
    expect(document.querySelector('[data-testid="prices-away"]')).toBeNull();
  });

  it('no order leaves by any path, and a cancel still does', async () => {
    const prepare = vi.fn(async () => ({ ok: false, code: 'trade.order_gone', message: 'gone' }));
    let actions!: ReturnType<typeof useVenueActions>;
    const Probe = () => {
      actions = useVenueActions(OWNER, null);
      return null;
    };
    act(() =>
      root.render(
        <TestVenueProvider api={{ prepare }} wallet={{ status: 'connected', address: OWNER, wallets: [] }} read={read}>
          <Probe />
        </TestVenueProvider>,
      ),
    );
    const refused = await act(() => actions.run(ORDER));
    expect(refused).toEqual({ kind: 'refused', code: 'trade.venue.feed_stale', message: AWAY, beforeWallet: true });
    expect(prepare).not.toHaveBeenCalled();
    await act(() => actions.run({ kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey: 'order:tester:btc-perp:1' }));
    expect(prepare).toHaveBeenCalledOnce();
  });
});
