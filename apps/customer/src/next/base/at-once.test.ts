import fc from 'fast-check';
import { expect, it } from 'vitest';
import type { Draft, Known, Preview, Quote } from '../plug';
import { agreedAs, agreedIn, AT_ONCE_MOST, small, worthAtMost } from './at-once';
import { reviewedFirst } from './at-once-asks';

const ONE = 10n ** 18n;
const text = (units: bigint) => `${units / ONE}.${(units % ONE).toString().padStart(18, '0')}`;
const units = (most: bigint) => fc.bigInt({ min: 1n, max: most * ONE });
const NOW = 1_000_000;
const quote = (bid: string | null, age = 0, is: 'known' | 'old' = 'known', ask: string | null = null) =>
  ({ is, value: { bid, ask }, at: NOW - age }) as Known<Pick<Quote, 'bid' | 'ask'>>;
const YES = { market: false, most: '10000' };
const plain = { do: 'open', market: 'X-PERP', side: 'long', kind: 'limit', price: '100', stop: 'none', target: 'none' } as const;
const open = (over: object = {}) => ({ ...plain, size: { in: 'base', amount: '1' }, ...over }) as Draft;
const seen = (over: Partial<Preview> = {}) => ({ problems: [], size: '1', effect: 'opens', ...over }) as Preview;
const asked = (over: Partial<Parameters<typeof reviewedFirst>[0]> = {}) =>
  reviewedFirst({ draft: open(), preview: seen(), side: 'buy', quote: quote('99'), now: NOW, sets: false, yes: YES, ...over });

// Invariant: whatever stands on the ticket, one press never sends an order that could trade for more than $10,000, nor one that only a review explains.
it('never more than the largest order, and never past something a review would say', () => {
  const reasons = {
    market: { draft: open({ kind: 'market' }) },
    trigger: { draft: open({ when: '90' }) },
    timed: { draft: open({ lasts: { until: NOW + 1 } }) },
    'a stop that follows': { draft: open({ stop: '90', trail: { by: 'percent', away: '2' } }) },
    'several targets': { draft: open({ targets: [{ at: '110', share: '0.5' }] }) },
    'now or never': { draft: open({ lasts: 'now or never' }) },
    ladder: { draft: { do: 'ladder' } as Draft },
    leverage: { sets: true },
    danger: { preview: seen({ impact: { status: 'danger' } as Preview['impact'] }) },
    warning: { preview: seen({ problems: [{ field: 'size', words: 'TEST', weight: 'warns' }] }) },
    'a stop goes with it': { preview: seen({ removes: ['stop'] }) },
    'the trade turns': { preview: seen({ effect: 'turns' }) },
    'no size': { preview: seen({ size: null }) },
    'no position': { side: null },
    'an old price': { quote: quote('99', 15_001) },
    'a price that stopped': { quote: quote('99', 0, 'old') },
  };
  for (const [name, over] of Object.entries(reasons)) expect([name, asked(over)]).not.toEqual([name, null]);
  expect(asked()).toBeNull();
  // The stop and the target stand beside the key, so they go along.
  expect(asked({ draft: open({ stop: '90', target: '110' }) })).toBeNull();
  fc.assert(
    fc.property(
      fc.constantFrom('buy' as const, 'sell' as const),
      units(1n),
      units(90_000n),
      fc.option(units(90_000n), { nil: null }),
      (side, size, price, bid) => {
        const sends =
          asked({
            draft: open({ side: side === 'buy' ? 'long' : 'short', price: text(price) }),
            preview: seen({ size: text(size) }),
            side,
            quote: quote(bid === null ? null : text(bid)),
          }) === null;
        const pays = side === 'buy' ? price : bid === null ? null : bid > price ? bid : price;
        expect(sends).toBe(pays !== null && size * pays <= BigInt(AT_ONCE_MOST) * ONE * ONE);
      },
    ),
    { numRuns: 2000 },
  );
});

// Catches: the edge moved by rounding, or a sell judged on its own price while the book pays more.
it.each([
  ['buy', '0.166666666666666666', '60000', null, true],
  ['buy', '0.166666666666666667', '60000', null, false],
  ['sell', '0.166666666666666666', '60000', '60000', true],
  ['sell', '0.168', '59000', '60000', false],
  ['sell', '0.162', '62000', '60000', false],
  ['sell', '0.01', '60000', null, false],
] as const)('a %s of %s at %s with a bid of %s goes: %s', (side, size, price, bid, goes) => {
  expect(small(side, size, price, bid, '10000')).toBe(goes);
  if (goes) expect(Number(worthAtMost(side, size, price, bid))).toBeLessThanOrEqual(10_000);
});

// Catches: a press on the best price of the book answered with a review, or a slip far past it going out unread.
it.each([
  ['long', '100', true],
  ['long', '101', true],
  ['long', '101.01', false],
  ['long', '99.99', false],
  ['short', '99', true],
  ['short', '98.01', true],
  ['short', '98', false],
] as const)('a %s at %s that is told to trade at once goes: %s', (side, price, goes) => {
  const told = (field: 'price' | 'size') => seen({ problems: [{ field, words: 'TEST at once', weight: 'warns' }] });
  const of = { draft: open({ side, price }), side: side === 'long' ? 'buy' : 'sell', quote: quote('99', 0, 'known', '100') } as const;
  expect(asked({ ...of, preview: told('price') }) === null).toBe(goes);
  expect(asked({ ...of, preview: told('size') })).toBe('says');
});

// Invariant: a market order is held to the worst price it may get, and to the person's own largest order. Without their yes it never goes.
it('a market order goes only with their yes to it, and never for more than their own largest at its worst price', () => {
  const at = (market: boolean, most: string, size: string, worst: string | null, side: 'buy' | 'sell', bid: string | null) =>
    asked({
      draft: open({ kind: 'market', price: undefined, side: side === 'buy' ? 'long' : 'short' }),
      preview: seen({ size, worst }),
      side,
      quote: quote(bid),
      yes: { market, most },
    });
  expect(at(false, '10000', '1', '100', 'buy', '99')).toBe('market');
  expect(at(true, '10000', '1', null, 'buy', '99')).toBe('says');
  expect(at(true, '100', '1', '100', 'buy', '99')).toBeNull();
  expect(at(true, '100', '1', '100.01', 'buy', '99')).toBe('worth');
  // A sell is paid the bid, which is more than its worst price.
  expect(at(true, '100', '1', '99', 'sell', '100.01')).toBe('worth');
  expect(at(true, '100', '1', '99', 'sell', null)).toBe('price');
  fc.assert(
    fc.property(
      fc.constantFrom('buy' as const, 'sell' as const),
      units(1n),
      units(90_000n),
      units(90_000n),
      fc.integer({ min: 1, max: 20_000 }),
      (side, size, worst, bid, most) => {
        const pays = side === 'buy' || worst > bid ? worst : bid,
          least = BigInt(Math.min(most, 10_000));
        expect(at(true, String(most), text(size), text(worst), side, text(bid)) === null).toBe(size * pays <= least * ONE * ONE);
      },
    ),
    { numRuns: 2000 },
  );
});

// Catches: an old yes, to limit orders alone, read as one to market orders, or a changed entry in the browser letting more out than anybody may choose.
it('reads only a yes that was given, for what it was given', () => {
  expect(agreedIn('limit 10000 ticket book chart')).toEqual({ market: false, most: '10000' });
  for (const yes of [
    { market: true, most: '2500' },
    { market: false, most: '0.5' },
  ])
    expect(agreedIn(agreedAs(yes))).toEqual(yes);
  for (const no of [
    null,
    true,
    '',
    'market 100',
    'limit market 10000.01 ticket book chart',
    'limit 0 ticket book chart',
    'limit market -5 ticket book chart',
  ])
    expect([no, agreedIn(no)]).toEqual([no, null]);
});
