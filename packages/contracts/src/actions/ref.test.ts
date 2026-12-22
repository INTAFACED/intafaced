import { describe, expect, it } from 'vitest';
import { accountRefSchema, makeRef, parseRef, viewIdSchema, type AccountRef, type Thing } from './ref.js';

const account = 'acc-0f3a9c5d7e1b2a4c6d8e0f1a2b3c4d5e' as AccountRef;
const opened = '2026-12-19T14:38:12.001Z';
const symbols = ['BTC-PERP', 'ETH-USDC', 'kPEPE-PERP', '@107', 'xyz:TSLA-PERP', 'PURR/USDC', 'a%3Ab', 'ünï-PERP'];

const things: Thing[] = symbols.flatMap((symbol): Thing[] => [
  { kind: 'market', venue: 'sim-a', symbol },
  { kind: 'position', account, venue: 'sim-a', symbol, side: 'long', opened },
  { kind: 'position', account, venue: 'sim-a', symbol, side: 'short', opened },
]);
things.push(
  { kind: 'order', account, venue: 'sim-a', cloid: `0x${'ab'.repeat(16)}` },
  { kind: 'order', account, venue: 'sim-a', venueOrderId: '123456789' },
  { kind: 'order', account, venue: 'sim-a', venueOrderId: 'v' },
  { kind: 'balance', account, asset: 'USDC' },
  { kind: 'account', account },
  { kind: 'view', id: 'trade/futures' },
  { kind: 'view', id: 'layout:my desk' },
);

describe('an address', () => {
  // Catches: a symbol with a colon or a percent sign splitting an address, so a link, pin or review opens another market than the one named.
  it('reads back as exactly the thing it was made from, for every shape of symbol', () => {
    for (const thing of things) expect(parseRef(makeRef(thing)), makeRef(thing)).toEqual(thing);
    expect(new Set(things.map(makeRef)).size).toBe(things.length);
    expect(makeRef({ kind: 'market', venue: 'sim-a', symbol: 'xyz:TSLA-PERP' })).toBe('mkt:sim-a:xyz%3ATSLA-PERP');
  });

  // Catches: two spellings of one address, or a damaged link read as some other thing; a Ref is compared as text, so a second spelling escapes the checks.
  it('reads nothing from text that makeRef would not write', () => {
    for (const text of [
      '',
      'mkt',
      'mkt:sim-a',
      'mkt:sim-a:BTC-PERP:more',
      'mkt:sim-a:xyz:TSLA-PERP',
      'mkt:sim-a:BTC%2DPERP',
      'mkt:sim-a:xyz%3aTSLA-PERP',
      'mkt::BTC-PERP',
      'mkt:sim-a:%',
      `pos:${account}:sim-a:BTC-PERP:up:${encodeURIComponent(opened)}`,
      `pos:${account}:sim-a:BTC-PERP:long:yesterday`,
      `ord:${account}:sim-a:123`,
      `ord:${account}:sim-a:v:`,
      `acc:0x${'ab'.repeat(20)}`,
      'view:%2Fact%2Forder.place',
      'nope:sim-a:BTC-PERP',
    ])
      expect(parseRef(text), text).toBeNull();
  });

  // Catches: a wallet address or a person's own label put where links, pins and AI chats carry it; both are plain strings to the types.
  it('never holds a wallet address or a label as its account', () => {
    for (const bad of [`0x${'ab'.repeat(20)}`, 'ab'.repeat(20), 'acc-Savings', 'My savings', 'acc-'])
      expect(accountRefSchema.safeParse(bad).success, bad).toBe(false);
    expect(() => makeRef({ kind: 'account', account: `0x${'ab'.repeat(20)}` as AccountRef })).toThrow();
  });

  // Catches: a saved screen that opens a money draft when a workspace is restored.
  it('never holds an action as a view', () => {
    for (const bad of ['act/order.place', '/act/order.place', 'act', 'x/../act/order.place', 'ACT/order.place'])
      expect(viewIdSchema.safeParse(bad).success, bad).toBe(false);
  });
});
