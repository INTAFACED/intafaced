import { expect, it } from 'vitest';
import { alsoToSomebody } from '../moves/listed';
import { waysOf } from './ways';
import { leads } from '../../ui/columns/can';
import type { Page } from '../../ui/columns/trail';
import type { Plug } from '../../plug';
import type { Money } from '../../plug/money';
import type { Coin, Network } from './have';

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
    dangers: ['Less than 5 USDC is never credited and can’t be recovered.'],
  });
  expect(JSON.stringify(ways)).not.toContain('USDC-PERP');
});

// Catches: a withdrawal that only says no, while the exchange has said which order or trade keeps the money.
it('says beside a no why less may leave trading', () => {
  const words = 'Your waiting ETH order can open a trade, so up to $303.30 stays behind it.',
    out = (leaves: string | null) =>
      waysOf({
        address: '0xme',
        exchange: 'Hyperliquid',
        route: { value: route as never, at: 1 },
        networks: [{ chainId: 421614, name: 'Test', coins: { value: [], at: 1 }, unread: [], gas: 'ETH' }],
        leaves,
        because: [{ what: 'order', market: 'ETH-PERP', words }],
        stays: false,
        dollar: 'USDC',
        terms: { missing: 'loading' },
        spending: null,
        into: null,
      }).find((one) => one.from === 'trading')!;
  expect(out('0').off?.words).toBe(`No USDC in your trading account can be withdrawn now. ${words}`);
  expect(out('400')).toMatchObject({ off: null, because: words });
});

// Catches: "$0.00 can go" and "No USDC in your wallet can be withdrawn now." for dollars that lie there, because nobody could read them.
it('says that the dollars in a wallet can’t be read, and never that there are none', () => {
  const out = (coins: Network['coins'], unread: readonly string[] = []) =>
    waysOf({
      address: '0xme',
      exchange: 'Hyperliquid',
      route: { value: route as never, at: 1 },
      networks: [{ chainId: 421614, name: 'Test', coins, unread, gas: 'ETH' }],
      leaves: '10',
      stays: false,
      dollar: 'USDC',
      terms: { missing: 'loading' },
      spending: null,
      into: null,
    }).find((one) => one.id === 'wallet-trading-USDC');
  const none = { value: [], at: 1 };
  expect(out(none, ['USDC', 'ETH'])).toMatchObject({ most: null, off: { words: 'The USDC in your wallet can’t be read right now.' } });
  expect(out({ missing: 'unread', why: 'No answer.' })).toMatchObject({
    most: null,
    off: { words: 'Your wallet can’t be read right now.' },
  });
  // it stands there still, so the press that leads to it stays
  expect(out(none, ['USDC'])?.off).not.toHaveProperty('closed');
  expect(out(none, ['ETH'])).toMatchObject({ most: '0', off: { words: 'No USDC in your wallet can be withdrawn now.', closed: true } });
  expect(out({ missing: 'loading' })).toBeUndefined();
});

// Catches: real dollars sent to an address where they are lost, because nothing on the page says any more that this money isn't real.
it('warns against real money only where an address takes none', () => {
  const dangers = (name: string, chainId: number) =>
    waysOf({
      address: '0xme',
      exchange: 'INTAFACED',
      route: { value: { ...route, tokenDecimals: 6, chainId, network: name, credits: 'account' }, at: 0 },
      networks: [{ chainId, name, coins: { value: [], at: 0 }, unread: [], gas: 'ETH' }],
      leaves: '0',
      stays: false,
      dollar: 'USDC',
      terms: { missing: 'loading' },
      spending: null,
      into: null,
    })
      .filter((one) => one.from === 'outside')
      .map((one) => one.dangers.filter((words) => words.includes('real money')).length);
  expect(dangers('Base Sepolia', 84_532)).toEqual([1, 1]);
  expect(dangers('Arbitrum', 42_161)).toEqual([0, 0]);
});

// Catches: money sent into a wallet from where it can't go on, because it holds nothing of the coin which that network takes its fee in.
it('says on the way into the wallet what the wallet lacks to go on, and nothing where nobody knows', () => {
  const terms = {
    fees: { networkFee: { known: true, value: '1' }, fee: { known: false } },
    arrivalSeconds: 60,
    arrivesOn: { chainId: route.chainId, network: 'Test', token: '0xt', tokenDecimals: 6 },
  };
  const dry = (coins: Network['coins'], unread: readonly string[] = [], chainId = route.chainId) =>
    waysOf({
      address: '0xme',
      exchange: 'The exchange',
      route: { value: route as never, at: 1 },
      networks: [{ chainId, name: 'Test', coins, unread, gas: 'ETH' }],
      leaves: '10',
      stays: false,
      dollar: 'USDC',
      terms: { value: terms as never, at: 1 },
      spending: null,
      into: null,
    }).find((one) => one.id === 'trading-wallet-USDC')?.dry;
  expect(dry({ value: [], at: 1 })).toBe('ETH');
  expect(dry({ value: [{ asset: 'ETH', amount: '0.1', sure: true }], at: 1 })).toBeNull();
  // a coin that only calls itself so pays for nothing
  expect(dry({ value: [{ asset: 'ETH', amount: '0.1', sure: false }], at: 1 })).toBe('ETH');
  expect(dry({ value: [], at: 1 }, ['ETH'])).toBeUndefined();
  expect(dry({ missing: 'unread', why: 'No answer.' })).toBeUndefined();
  // it arrives on a network that isn't among the wallet's here
  expect(dry({ value: [], at: 1 }, [], 1)).toBeUndefined();
});

// Catches: raw API network slugs (or an absent network string) leaking onto the outside deposit route instead of the chain's name.
it('names the outside trading deposit network through nameOf', () => {
  const wayFor = (network: string | undefined, chainId: number) =>
    waysOf({
      address: '0xme',
      exchange: 'INTAFACED',
      route: { value: { ...route, tokenDecimals: 6, chainId, ...(network ? { network } : {}), credits: 'account' }, at: 0 },
      networks: [{ chainId, name: 'Base Sepolia', coins: { value: [], at: 0 }, unread: [], gas: 'ETH' }],
      leaves: '0',
      stays: false,
      dollar: 'USDC',
      terms: { missing: 'loading' },
      spending: null,
      into: null,
    }).find((one) => one.id === 'in-trading');
  expect(wayFor('base_sepolia_raw', 84_532)?.network).toBe('Base Sepolia');
  expect(wayFor(undefined, 84_532)?.network).toBe('Base Sepolia');
  expect(wayFor('arb_sepolia_raw', 421_614)?.network).toBe('Arbitrum Sepolia');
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
  expect(offered(true, [])).toEqual([true, false, false, true]);
  // it can leave, and only to the person's own wallet until they are verified
  expect(offered(false, [], false)).toEqual([true, false, true, true]);
  expect(offered(false, [])).toEqual([true, true, true, true]);
  expect(offered(false, [{ asset: 'USDC', amount: '40', sure: true }], false)).toEqual([true, true, true, true]);
});

// Catches: "The network's own" fee and a time nobody knows in the form, where the review says that we pay and it takes ten seconds (the beta, 1 Jan 2027).
it('says of dollars that our service sends what the review says, and only of those', () => {
  // Two dollars of one name: only the contract that our service sends is said to be sent by us.
  const coins = ['0xours', '0xother'].map((token) => ({ asset: 'USDC', token, amount: '5', sure: true })),
    out = (ours: number | null) =>
      waysOf({
        address: '0xme',
        exchange: 'Hyperliquid',
        route: { value: null, at: 1 },
        networks: [1, 2].map((chainId) => ({ chainId, name: 'Test', coins: { value: coins, at: 1 }, unread: [], gas: 'ETH' })),
        sentByUs: ({ chainId, token }) => chainId === ours && token === '0xours',
        leaves: '10',
        stays: false,
        dollar: 'USDC',
        terms: { missing: 'loading' },
        spending: null,
        into: null,
      }).filter((one) => one.to === 'somebody' && one.from === 'wallet');
  expect(out(1).map((one) => !!one.weSend)).toEqual([true, false, false, false]);
  // It needs no coin of the network's own either.
  expect(out(1)[0]).toMatchObject({ fee: '0', takes: 10, off: null, feeWords: 'We pay the network’s fee' });
  expect(out(1)[1]!.off?.words).toContain('You need ETH');
  expect(out(null).every((one) => !one.weSend && one.takes === null && one.off !== null)).toBe(true);
});

// Catches: "You need ETH" on the way back to trading, from a wallet whose dollars our service hands in.
it('asks for none of the network’s coin where our service brings a wallet’s dollars home', () => {
  const coins = [{ asset: 'USDC', token: '0xours', amount: '150', sure: true }];
  const door = { chainId: 1, asset: 'USDC', token: '0xours', tokenDecimals: 6, address: '0xdoor', minimum: '5', arrivalSeconds: 60 };
  const out = (byUs: boolean) =>
    waysOf({
      address: '0xme',
      exchange: 'INTAFACED',
      route: { value: door as never, at: 1 },
      networks: [{ chainId: 1, name: 'Test', coins: { value: coins, at: 1 }, unread: [], gas: 'ETH' }],
      movedByUs: ({ chainId, token }) => byUs && chainId === 1 && token === '0xours',
      leaves: '10',
      stays: false,
      dollar: 'USDC',
      terms: { missing: 'loading' },
      spending: { label: 'Bank', leaves: [] },
      into: { chainId: 1, asset: 'USDC', token: '0xours', fee: '0', takes: 60, mined: 5 },
    }).filter((one) => one.from === 'wallet' && one.to !== 'somebody');
  expect(out(true)).toMatchObject([
    { to: 'trading', most: '150', off: null, weSend: true, feeWords: 'We pay the network’s fee' },
    { to: 'spending', most: '150', off: null, weSend: true },
  ]);
  for (const one of out(false)) expect([one.off?.words, one.weSend]).toEqual([expect.stringContaining('You need ETH'), undefined]);
});

// Catches: dollars offered a way into Spending where they lie in the own wallet, and what still lies in Spending without a way out.
it('leads out of Spending and never into it where dollars lie in the own wallet', () => {
  const coins = [{ asset: 'USDC', token: '0xours', amount: '150', sure: true }];
  const ways = waysOf({
    address: '0xme',
    exchange: 'INTAFACED',
    route: { value: null, at: 1 },
    networks: [{ chainId: 1, name: 'Test', coins: { value: coins, at: 1 }, unread: [], gas: 'ETH' }],
    leaves: '10',
    stays: false,
    dollar: 'USDC',
    terms: { missing: 'loading' },
    spending: { label: 'Bank', leaves: [{ asset: 'USDC', amount: '7', sure: true }] },
    staysHome: true,
    into: { chainId: 1, asset: 'USDC', token: '0xours', fee: '0', takes: 60, mined: 5 },
  });
  expect(ways.filter(({ to }) => to === 'spending')).toEqual([]);
  expect(ways.find(({ from, to }) => from === 'spending' && to === 'wallet')).toMatchObject({ most: '7', off: null });
});
