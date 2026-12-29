import { describe, expect, it } from 'vitest';
import type { Draft, Position, Reviewed } from '../../plug';
import { asMeant, asSaid } from './parts/plan';
import { aged, asRead, coverage, sameReduction } from './protection';

// Holding Close or Half on a position's row sends that close without the review. This is the gate
// it passes: whatever it lets through can only make the position on that row smaller, by no more than the row said. TEST figures.
type Close = Extract<Draft, { do: 'close' }>;
const was = (more: Partial<Position> = {}) =>
  ({ market: 'ETH-PERP', side: 'long', size: '0.5', entry: '3000', openedAt: 1, ...more }) as Position;
const review = (share: '1' | '0.5', draft: Partial<Close> = {}, preview: Partial<Reviewed['preview']> = {}, more: Partial<Reviewed> = {}) =>
  ({
    draft: { do: 'close', market: 'ETH-PERP', share, kind: 'market', ...draft },
    preview: {
      size: share === '1' ? '0.5' : '0.25',
      effect: share === '1' ? 'closes' : 'shrinks',
      problems: [],
      price: '3000',
      worst: '2985',
      fee: '0.3',
      ...preview,
    },
    ...more,
  }) as Reviewed;
// Catches: a cached firing exit reverting to “No auto-sell” and a missing read flag looking like verified absence.
it('requires a read to claim there is no stop and remembers a firing one', () => {
  const firing = was({ guardsRead: 'known', fired: { trigger: '55', done: '0.1', left: '0.4' } });
  expect(coverage(was()).status).toBe('Unknown');
  expect(asRead(was()).status).toBe('Unknown');
  expect(coverage(firing).status).toBe('Auto-sell fired');
  expect(asRead(aged(firing)).status).toBe('Auto-sell fired');
  const shortFiring = was({ side: 'short', guardsRead: 'known', fired: { trigger: '55', done: '0.1', left: '0.4' } });
  expect(coverage(shortFiring).status).toBe('Auto-close fired');
  expect(asRead(aged(shortFiring)).status).toBe('Auto-close fired');
});
const problem = { field: 'market', words: 'TEST', weight: 'warns' } as const;

// Catches: "No auto-sell" said of a position whose stop stands at the exchange, because the orders were never read and the position is old.
it('an exit nobody has read is unknown, also once the position itself is old', () => {
  const never = aged(was({ guards: [], guardsRead: 'unknown' }));
  expect([asRead(never).status, asRead(never, 'target').status, coverage(never).status]).toEqual(['Unknown', 'Unknown', 'Unknown']);
  const read = aged(was({ guards: [], guardsRead: 'known' }));
  expect([asRead(read).status, coverage(read).status]).toEqual(['No auto-sell', 'Check exits']);
  expect(asRead(read).none).toBe(true);
  const shortRead = aged(was({ side: 'short', guards: [], guardsRead: 'known' }));
  expect([asRead(shortRead).status, coverage(shortRead).status]).toEqual(['No auto-close', 'Check exits']);
  expect(asRead(shortRead).none).toBe(true);
});

// Catches: "Active" over a stop that closes 6% of the trade, and a part told without what it is a part of.
it('a stop for a part is told as a part, also from an old answer', () => {
  const part = was({
    size: '130.34',
    stop: { orderId: '1', trigger: '158.8', result: null, open: null, covers: '0.06', bare: '122.39' },
    guardsRead: 'known',
  });
  for (const said of [coverage(part), asRead(aged(part))]) expect(said).toMatchObject({ status: 'Partial · 7.95 of 130.34', full: false });
});

describe('holding Close or Half', () => {
  it('sends the close that the row said', () => {
    expect(sameReduction(review('1'), was(), was(), '1')).toBe(true);
    expect(sameReduction(review('0.5'), was(), was(), '0.5')).toBe(true);
    // Closing all of it takes its stop and target along: that is no surprise.
    expect(sameReduction(review('1', {}, { removes: ['stop'] }), was(), was(), '1')).toBe(true);
  });

  // Catches: a hold that closes a position which changed under the hand, or another one.
  it.each<[string, Position | undefined]>([
    ['is gone', undefined],
    ['grew', was({ size: '0.6' })],
    ['shrank', was({ size: '0.4' })],
    ['turned', was({ side: 'short' })],
    ['has another entry', was({ entry: '3001' })],
    ['was closed and opened again', was({ openedAt: 2 })],
    ['is in another market', was({ market: 'BTC-PERP' })],
  ])('sends nothing when the position %s', (_, now) => {
    for (const share of ['1', '0.5'] as const) expect(sameReduction(review(share), was(), now, share)).toBe(false);
  });

  // Catches: a hold that sends what only the review may send.
  it.each<[string, Partial<Close>]>([
    ['another market', { market: 'BTC-PERP' }],
    ['another share', { share: '0.75' }],
    ['a price of its own', { kind: 'limit', price: '3100' }],
    ['a worst price of its own', { price: '2990' }],
    ['a slippage of its own', { slip: '0.01' } as Partial<Close>],
    ['orders that go with it', { orders: 'cancel' }],
    ['a stop for what is left', { stopTo: '2900' }],
    ['a target for what is left', { targetTo: '3300' }],
  ])('sends nothing with %s', (_, draft) => {
    for (const share of ['1', '0.5'] as const) expect(sameReduction(review(share, draft), was(), was(), share)).toBe(false);
  });
  it('sends nothing that isn’t a close', () => {
    const flip = { ...review('1'), draft: { do: 'flip', market: 'ETH-PERP' } } as Reviewed;
    expect(sameReduction(flip, was(), was(), '1')).toBe(false);
  });

  // Catches: a hold that goes past something the review had to say.
  it.each<[string, Partial<Reviewed['preview']>, Partial<Reviewed>]>([
    ['a problem, also one that only warns', { problems: [problem] }, {}],
    ['something that changed since', {}, { changed: ['TEST'] }],
    ['no size', { size: null }, {}],
    ['a size of zero', { size: '0' }, {}],
    ['no price', { price: null }, {}],
    ['no worst price', { worst: null }, {}],
    ['no fee', { fee: null }, {}],
    ['a position that grows', { effect: 'adds' }, {}],
    ['a position that turns', { effect: 'turns' }, {}],
  ])('sends nothing when the review has %s', (_, preview, more) => {
    for (const share of ['1', '0.5'] as const) expect(sameReduction(review(share, {}, preview, more), was(), was(), share)).toBe(false);
  });
  it('sends no half that takes a stop along, or that closes everything', () => {
    expect(sameReduction(review('0.5', {}, { removes: ['stop'] }), was(), was(), '0.5')).toBe(false);
    expect(sameReduction(review('0.5', {}, { effect: 'closes', size: '0.5' }), was(), was(), '0.5')).toBe(false);
  });

  // The invariant: whatever sizes and effects come, an accepted hold closes exactly all, or no more than half.
  it('never closes more than the row said', () => {
    const effects = ['opens', 'adds', 'shrinks', 'closes', 'turns'] as const;
    let sent = 0;
    for (let held = 1; held <= 12; held += 1)
      for (let size = -1; size <= 14; size += 1)
        for (const effect of effects)
          for (const share of ['1', '0.5'] as const) {
            const position = was({ size: `0.${String(held).padStart(3, '0')}` });
            const closing = `${size < 0 ? '-' : ''}0.${String(Math.abs(size)).padStart(3, '0')}`;
            if (!sameReduction(review(share, {}, { size: closing, effect }), position, position, share)) continue;
            sent += 1;
            expect(size, `${share} of ${held}`).toBeGreaterThan(0);
            if (share === '1') expect([size, effect]).toEqual([held, 'closes']);
            else expect([size * 2 <= held, effect]).toEqual([true, 'shrinks']);
          }
    expect(sent).toBeGreaterThan(12);
  });
});

// Catches: somebody who adds to a trade and says "no stop" gets the old stop put on the added part; a press without a word still asks for it.
it('a typed "no stop" is a no for the added part', () => {
  const adds: Draft = {
    do: 'open',
    market: 'SUI-PERP',
    side: 'long',
    size: { in: 'quote', amount: '40' },
    kind: 'market',
    stop: 'none',
    target: 'none',
  };
  expect(asMeant(asSaid(adds))).toMatchObject({ stop: 'none', cover: 'no' });
  expect(asMeant(asSaid({ ...adds, stop: '0.49' }))).toMatchObject({ stop: '0.49', cover: 'as meant' });
  expect(asMeant(adds)).toMatchObject({ cover: 'as meant' });
});
