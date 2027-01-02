import { expect, test } from 'vitest';
import type { Account, Holding, Live, Plug } from '../../plug.ts';
import type { WalletNow } from '../../plug/from-wallet.ts';
import type { Place, Way } from '../../plug/money.ts';
import { buysWith } from '../../base/free-in.ts';
import { payers, staysInWallet, youCanUse } from './can-pay.ts';

const account = (free: string | null) => ({ equity: '100', free }) as Account;

// Catches: "You can use $0.00", or a dash, where the exchange doesn't say how much it is; and an account that is still being read told as one like that.
test('what somebody can use is an amount only where it is known', () => {
  expect(youCanUse(account('12.5'), '12.5')).toBe('You can use $12.50');
  expect(youCanUse(account(null), buysWith(account(null)))).toBe('Available balance unknown right now');
  expect(youCanUse(undefined, undefined)).toBe('You can use –');
});

// Catches: "You can use $1,308.85" with 1308.849325 there. Whoever typed that amount was refused, with "You have $1,308.84 to buy with".
test('what somebody can use is never a cent more than there is', () => {
  expect(youCanUse(account('1308.849325'), '1308.849325')).toBe('You can use $1,308.84');
  expect(youCanUse(account('0.009'), '0.009')).toBe('You can use $0.00');
});

// Catches: "Your ETH lies in your own wallet. It can't be sold from here" beside a ticket that sells ETH from the wallet for orders (beta, 31 Dec 2026).
test('says which part of a coin can’t be sold, and where the same coin can', () => {
  const partial = <T>(some: Partial<T>): T => some as T;
  const known = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
  const lies = (...where: Holding['where'][]) => where.map((one) => partial<Holding>({ asset: 'ETH', where: one, amount: '2' }));
  const plug = (have: string | null) =>
    partial<Plug>({
      money: partial<NonNullable<Plug['money']>>({ places: known([partial<Place>({ where: 'wallet', on: ['Base Sepolia'] })]) }),
      ...(have === null
        ? {}
        : {
            fromWallet: partial<NonNullable<Plug['fromWallet']>>({
              here: known(true),
              now: known(partial<WalletNow>({ wallet: 'ready', coins: ['ETH'], have: { ETH: have }, network: 'our own network' })),
            }),
          }),
    });
  const eth = { symbol: 'ETH', own: 'ETH-USDC' };
  const words = 'Your ETH on Base Sepolia can’t be sold from here. ETH in trading or on our own network can.';
  expect(staysInWallet(plug('2'), eth, lies('wallet', 'orders'))).toBe(words);
  expect(staysInWallet(plug('0'), eth, lies('wallet'))).toBe(words);
  // the wallet that trades it is the one that is counted
  expect(staysInWallet(plug('2'), eth, lies('wallet'))).toBeNull();
  expect(staysInWallet(plug('2'), eth, lies('orders', 'trading'))).toBeNull();
  expect(staysInWallet(plug(null), { symbol: 'ETH', own: null }, lies('wallet'))).toBe('Your ETH on Base Sepolia can’t be sold from here.');
});

// Catches: "From: Trading, Trading" on a form that sends dollars to somebody: the exchange has a quick and a slow way out, and it is one place.
test('a place that has two ways to somebody is offered once', () => {
  const ways = ['trading', 'trading', 'wallet'].map((from) => ({ from, to: 'somebody', asset: 'USDC', most: '5' }) as Way);
  const money = { ways: { read: () => ({ is: 'known', value: ways, at: 0 }), watch: () => () => undefined } } as Partial<
    NonNullable<Plug['money']>
  >;
  const plug = { money } as Plug;
  expect(payers(plug, 'USDC')).toEqual(['wallet', 'trading']);
});
