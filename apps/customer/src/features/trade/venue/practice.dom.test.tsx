// @vitest-environment happy-dom
// Practice money must never pass for real money, and no order may go out while the real prices it fills at are away.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setPractice } from '../../../shared/practice';
import { venueRows } from '../../money/screen/where-it-sits';
import type { OrderIntent, VenueMarket } from '../venue-api';
import { useVenueActions } from './VenueKit';
import { TestVenueProvider } from './venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const NOW = Date.parse('2026-12-23T12:00:42.000Z');
const LAST_PRICE = '2026-12-23T12:00:00.000Z';
const AWAY = 'Real prices are away. Last price 42 s ago. You can cancel orders; nothing else goes out until prices are back.';
const UNREAD = { data: null, failure: null, reload: () => undefined };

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
