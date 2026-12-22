import { describe, expect, it } from 'vitest';
import { actionUrl } from './action-url.js';
import { makeRef, type AccountRef, type Ref } from './ref.js';

const account = 'acc-0f3a9c5d7e1b2a4c6d8e0f1a2b3c4d5e' as AccountRef;
const other = 'acc-ffffffffffffffffffffffffffffffff' as AccountRef;
const market = makeRef({ kind: 'market', venue: 'sim-a', symbol: 'xyz:TSLA-PERP' });
const position = (of: AccountRef): Ref =>
  makeRef({ kind: 'position', account: of, venue: 'sim-a', symbol: 'BTC-PERP', side: 'long', opened: '2026-12-19T14:38:12.001Z' });
const read = (url: string) => {
  const u = new URL(url, 'https://app.test');
  return { path: u.pathname, params: Object.fromEntries(u.searchParams) };
};

describe('a link to an action', () => {
  // Catches: a symbol or a preset that breaks out of its parameter and changes the account, the market or the side a link opens.
  it('names its action, its account and its target, and carries the preset as text', () => {
    expect(
      read(actionUrl({ id: 'order.place', account, target: market, preset: { side: 'buy', amount: { value: '100', unit: 'quote' } } })),
    ).toEqual({
      path: '/act/order.place',
      params: { account, target: market, side: 'buy', 'amount.value': '100', 'amount.unit': 'quote' },
    });
  });

  // Catches: a link to one account's position opened under another account's name.
  it('refuses a target that belongs to another account', () => {
    expect(() => actionUrl({ id: 'position.close', account, target: position(other) })).toThrow(/another account/u);
    expect(actionUrl({ id: 'position.close', account, target: position(account) })).toContain('/act/position.close?');
  });

  // Catches: an action opened on a kind of thing it doesn't act on, or a preset the action's own form would refuse.
  it('refuses a target or a preset the action does not take', () => {
    expect(() => actionUrl({ id: 'position.close', account, target: market })).toThrow(/does not act on/u);
    expect(() => actionUrl({ id: 'order.place', account, target: 'mkt:sim-a:xyz:TSLA-PERP' as Ref })).toThrow(/not an address/u);
    expect(() => actionUrl({ id: 'order.place', account, target: market, preset: { side: 'hold' } as never })).toThrow();
    expect(() => actionUrl({ id: 'order.place', account, target: market, preset: { amount: { value: '-1', unit: 'quote' } } })).toThrow();
  });
});
