import { expect, it } from 'vitest';
import type { Gap, Place } from '../plug/money.ts';
import { placeShares, tenthsText, unreadOf } from './total.ts';

const at = (where: Place['where'], value: string, more: Partial<Place> = {}): Place => ({ where, value, read: 'known', ...more }) as Place;

// Catches: three equal places showing 99% on desktop and 100% on a phone, or an unread balance filling out the whole.
it('allocates the last percentage point once and only when every counted place is known', () => {
  const a = at('trading', '1'),
    b = at('wallet', '1'),
    c = at('spending', '1');
  const fresh = <T>(value: T) => ({ is: 'known' as const, value, at: 1 });
  const shares = (...p: Place[]) => Array.from(placeShares(fresh(p), fresh([]), fresh(false)).values());
  const all = fresh([a, b, c]);
  expect(placeShares({ ...all, is: 'old' }, fresh([]), fresh(false)).size).toBe(0);
  expect(placeShares(all, { is: 'loading' }, fresh(false)).size).toBe(0);
  expect(placeShares(all, fresh([{ id: 'wallet-A' } as Gap]), fresh(false)).size).toBe(0);
  expect(placeShares(all, fresh([{ id: 'leaves-trading' } as Gap]), fresh(false)).size).toBe(3);
  expect(placeShares(all, fresh([]), fresh(true)).size).toBe(0);
  expect(placeShares(all, fresh([]), { is: 'loading' }).size).toBe(0);
  expect(placeShares(all, fresh([{ id: 'vaults' } as Gap]), fresh(false)).size).toBe(3);
  expect(placeShares(all, fresh([{ id: 'vault-ETH' } as Gap]), fresh(false)).size).toBe(3);
  expect(placeShares(all, fresh([{ id: 'between' } as Gap]), fresh(false)).size).toBe(0);
  // Somebody can send a worthless coin to any wallet: it has no price for good, and is in no total. One that we know, and whose price is late, is.
  expect(placeShares(all, fresh([{ id: 'price-wallet-USDC-unsure' } as Gap]), fresh(false)).size).toBe(3);
  expect(placeShares(all, fresh([{ id: 'price-wallet-ETH' } as Gap]), fresh(false)).size).toBe(0);
  expect(shares(a, b, c)).toEqual(['34%', '33%', '33%']);
  expect(shares(a, b, { ...c, value: '1.000000000000000001' })).toEqual(['33%', '33%', '34%']);
  for (const read of ['old', 'unknown'] as const) {
    expect(shares(a, b, { ...c, read })).toEqual([]);
    expect(shares(a, b, { ...c, read, aside: true })).toEqual(['50%', '50%']);
  }
  expect(shares(a, { ...b, value: '0' })).toEqual(['100%', '0%']);
  expect(shares({ ...a, value: '0' })).toEqual(['0%']);
  expect(shares(a, { ...b, value: '-0.1' })).toEqual([]);
});

// Catches: "0.0%" beside a coin worth $3.00 (28 Dec 2026).
it('writes a share under a tenth of a percent as one, and only a real nothing as 0.0%', () => {
  expect(tenthsText(0n, '3', '10001.64')).toBe('<0.1%');
  // rounded up it would be 0.1%, and it is less
  expect(tenthsText(1n, '9.99', '10000')).toBe('<0.1%');
  expect(tenthsText(1n, '10', '10000')).toBe('0.1%');
  // two that were each given nothing, and are a tenth together
  expect(tenthsText(0n, '12', '10000')).toBe('0.1%');
  expect(tenthsText(0n, '0', '10000')).toBe('0.0%');
  expect(tenthsText(0n, '0', '0')).toBe('0.0%');
  expect(tenthsText(69n, '696', '10001.64')).toBe('6.9%');
});

// Catches: "Everything you have $27,941" with $1,585 of a wallet for orders unread, and nothing that said so (30 Dec 2026).
it('a total that lacks a part of any place it counts never calls itself whole', () => {
  const gap = (id: string) => ({ id, asset: null }) as Gap;
  for (const id of ['trading', 'spending', 'between', 'wallet-Base', 'protected', 'protected-ETH', 'ideas', 'orders', 'orders-ETH'])
    expect(unreadOf([gap(id)]).length, id).toBe(1);
  for (const id of ['leaves-trading', 'price-wallet-TEST', 'vaults', 'unproven']) expect(unreadOf([gap(id)]), id).toEqual([]);
});
