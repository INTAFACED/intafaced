import { expect, it } from 'vitest';
import { alsoToSomebody } from '../moves/listed';
import { waysOf } from './ways';
import { leads } from '../../ui/columns/can';
import type { Page } from '../../ui/columns/trail';
import type { Plug } from '../../plug';
import type { Money } from '../../plug/money';
import type { Coin } from './have';

const partial = <T>(one: Partial<T>): T => one as T;

const route = {
  chainId: 421614,
  token: '0xt',
  asset: 'USDC-PERP',
  decimals: 6,
  address: '0xdoor',
  credits: 'sender',
  minimum: '5',
};

// Catches: a person told to send "USDC-PERP", which no wallet has, and the dollars in their wallet not found under that name.
it('names the coin a person sends, never the balance the exchange credits', () => {
  const coins = [
    { asset: 'USDC', amount: '40', sure: true },
    { asset: 'ETH', amount: '0.1', sure: true },
  ];
  const ways = waysOf({
    address: '0xme',
    exchange: 'Hyperliquid',
    route: { value: route as never, at: 1 },
    networks: [{ chainId: 421614, name: 'Test', coins: { value: coins, at: 1 }, unread: [], gas: 'ETH' }],
    leaves: '10',
    stays: false,
    dollar: 'USDC',
    terms: { missing: 'loading' },
    spending: null,
    into: null,
  });
  expect(ways.find((one) => one.id === 'in')).toMatchObject({ asset: 'USDC' });
  expect(ways.find((one) => one.from === 'wallet' && one.to === 'trading')).toMatchObject({
    id: 'wallet-trading-USDC',
    asset: 'USDC',
    most: '40',
    off: null,
    dangers: ['Less than 5 USDC is never credited and doesn’t come back.'],
  });
  expect(JSON.stringify(ways)).not.toContain('USDC-PERP');
});

// Catches: "Add", "Send" and "Withdraw" in front of a new person with play money, where none of them can do anything.
it('offers with play money only what leads somewhere', () => {
  const terms = { fees: { networkFee: { known: true, value: '1' }, fee: { known: false } }, arrivalSeconds: 60 };
  const of = (stays: boolean, coins: readonly Coin[], verified = true): Plug => {
    const value = waysOf({
      address: '0xme',
      exchange: 'The exchange',
      route: { value: route as never, at: 1 },
      networks: [{ chainId: route.chainId, name: 'Test', coins: { value: coins, at: 1 }, unread: [], gas: 'ETH' }],
      leaves: '10000',
      stays,
      dollar: 'USDC',
      terms: { value: terms as never, at: 1 },
      spending: null,
      into: null,
    });
    const ways: Money['ways'] = { read: () => ({ is: 'known', at: 1, value: alsoToSomebody(value, verified) }), watch: () => () => {} };
    return partial<Plug>({ mode: 'practice', money: partial<Money>({ ways }) });
  };
  const pages: readonly Page[] = [
    { k: 'add' },
    { k: 'people' },
    { k: 'shift', from: 'trading', to: 'wallet' },
    { k: 'markets', buy: true },
  ];
  const offered = (...one: Parameters<typeof of>) => pages.map((page) => leads(of(...one), page));
  // play money that can't leave, and an empty wallet
  expect(offered(true, [])).toEqual([false, false, false, true]);
  // it can leave, and only to the person's own wallet until they are verified
  expect(offered(false, [], false)).toEqual([false, false, true, true]);
  expect(offered(false, [])).toEqual([false, true, true, true]);
  expect(offered(false, [{ asset: 'USDC', amount: '40', sure: true }], false)).toEqual([true, true, true, true]);
});
