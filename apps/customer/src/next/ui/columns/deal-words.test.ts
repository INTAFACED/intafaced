import { expect, it } from 'vitest';
import { add } from '../../base/dec.ts';
import type { Market } from '../../plug.ts';
import type { Deal, DealOrder } from '../../plug/deal.ts';
import { saidOf, sumOf } from './deal-words.ts';

// TEST figures throughout.
const partial = <T>(one: Partial<T>): T => one as T;
const m = partial<Market>({ priceStep: () => '0.01' });
const order = (more: Partial<DealOrder>): DealOrder => ({
  id: 'o',
  what: 'order',
  at: 0,
  state: 'done',
  side: 'sell',
  did: null,
  by: 'hand',
  size: '0',
  price: null,
  parts: 0,
  last: 0,
  fee: '0',
  brings: null,
  left: null,
  ...more,
});
const deal = (more: Partial<Deal>): Deal => ({
  id: 'o',
  market: 'SOL-PERP',
  side: 'long',
  is: 'open',
  openedAt: 0,
  closedAt: null,
  size: '2',
  open: '1',
  entry: '60',
  exit: null,
  made: '1.6',
  fees: '0.18',
  funding: '-0.01',
  net: '1.41',
  steps: [],
  fills: [],
  asks: false,
  gaps: [],
  ...more,
});

// Catches: a total that isn't what its lines add up to.
it('adds up, open and closed', () => {
  for (const [d, open] of [
    [deal({}), '0.5'],
    [deal({ is: 'closed', closedAt: 1 }), null],
  ] as const) {
    const rows = sumOf(d, open);
    expect(rows.at(-1)!.whole).toBe(true);
    expect(add('0', ...rows.slice(0, -1).map((x) => x.value))).toBe(rows.at(-1)!.value);
  }
});

// Catches: a close without an answer that reads as closed, and half of a trade called something else.
it('never says that something went through before the exchange did', () => {
  const said = (s: DealOrder) => saidOf(s, deal({}), 'SOL', m);
  expect(said(order({ state: 'unanswered', asked: { size: '1', price: null } }))).toMatchObject({
    words: 'Close sent, no answer yet',
    warn: true,
    figure: null,
  });
  expect(said(order({ did: 'made smaller', size: '1', left: '1', price: '61', fee: '0.06', brings: '0.9' }))).toMatchObject({
    words: 'Closed half',
    more: '1 SOL at 61.00 · fee $0.06 · 1 SOL left',
    figure: '0.9',
  });
  // Half of 0.97 is 0.48, because the exchange takes whole steps only.
  const part = (size: string, left: string) =>
    saidOf(order({ did: 'made smaller', size, left, price: '61' }), deal({}), 'SOL', { ...m, sizeStep: '0.01' }).words;
  expect([part('0.48', '0.49'), part('0.4', '0.57')]).toEqual(['Closed half', 'Closed a part']);
});

// Catches: "0.96 SOL at –" for a fill whose price is known, while its market is still being read (seen on the beta).
it('says a known price before the market is read', () => {
  const said = saidOf(order({ did: 'opened', size: '0.96', price: '61.873', fee: '0.03' }), deal({}), 'SOL', null);
  expect(said.more).toBe('0.96 SOL at 61.873 · fee $0.03');
});
