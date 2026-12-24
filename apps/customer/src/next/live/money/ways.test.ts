import { expect, it } from 'vitest';
import { waysOf } from './ways';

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
    practice: false,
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
