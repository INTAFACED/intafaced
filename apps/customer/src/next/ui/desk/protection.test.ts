import { describe, expect, it } from 'vitest';
import type { Draft, Position, Reviewed } from '../../plug';
import { aged, asRead, coverage, lessAtStop, sameReduction } from './protection';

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
// Catches: a cached firing exit reverting to “No stop loss” and a missing read flag looking like verified absence.
it('requires a read to claim there is no stop and remembers a firing one', () => {
  const firing = was({ guardsRead: 'known', fired: { trigger: '55', done: '0.1', left: '0.4' } });
  expect(coverage(was()).status).toBe('Unknown');
  expect(asRead(was()).status).toBe('Unknown');
  expect(coverage(firing).status).toBe('Stop loss fired');
  expect(asRead(aged(firing)).status).toBe('Stop loss fired');
  const shortFiring = was({ side: 'short', guardsRead: 'known', fired: { trigger: '55', done: '0.1', left: '0.4' } });
  expect(coverage(shortFiring).status).toBe('Stop loss fired');
  expect(asRead(aged(shortFiring)).status).toBe('Stop loss fired');
});
// Catches: "/ None" on the positions row while a take profit that fired still fills (#22598).
it('never says there is no take profit while one that fired still fills', () => {
  const filling = was({ guardsRead: 'known', targetFired: { trigger: '3100', done: '0.0304', left: '0.1696' } });
  expect(coverage(filling, 'target').status).toBe('Take profit fired, 0.1696 left');
  expect(asRead(aged(filling), 'target').status).toBe('Take profit fired, 0.1696 left');
  expect(coverage(filling).status).toBe('No stop loss');
  expect(coverage(was({ guardsRead: 'known' }), 'target').status).toBe('No take profit');
});
// Catches: an internal order kind shown as "2 targets" in Positions, or two orders at one price counted twice.
it('names take profits by distinct price and flags a lost one', () => {
  const tp = (orderId: string, trigger: string) =>
    ({ orderId, trigger, kind: 'target', rests: 'exchange', state: 'armed', covers: '0.2' }) as const;
  const a = tp('a', '3100'),
    b = tp('b', '3100'),
    c = tp('c', '3200');
  const read = { guardsRead: 'known' } as const;
  expect(coverage(was({ ...read, guards: [a, b, c] }), 'target')).toEqual({ status: '2 take profits', all: true, full: false });
  expect(coverage(was({ ...read, guards: [a, b, { ...c, state: 'lost' }] }), 'target')).toEqual({
    status: 'Lost take profit',
    full: false,
  });
});
const problem = { field: 'market', words: 'TEST', weight: 'warns' } as const;

// Catches: "No stop loss" said of a position whose stop stands at the exchange, because the orders were never read and the position is old.
it('an exit nobody has read is unknown, also once the position itself is old', () => {
  const never = aged(was({ guards: [], guardsRead: 'unknown' }));
  expect([asRead(never).status, asRead(never, 'target').status, coverage(never).status]).toEqual(['Unknown', 'Unknown', 'Unknown']);
  const read = aged(was({ guards: [], guardsRead: 'known' }));
  expect([asRead(read).status, coverage(read).status]).toEqual(['No stop loss', 'Check exits']);
  expect(asRead(read).none).toBe(true);
  const shortRead = aged(was({ side: 'short', guards: [], guardsRead: 'known' }));
  expect([asRead(shortRead).status, coverage(shortRead).status]).toEqual(['No stop loss', 'Check exits']);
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

// Catches: "$6.01 more at risk" for $1.01: the review in dollars beside a stop that was still in the coin its market counts in (#19862).
it('compares a stop with a wider one in the same dollars', () => {
  const at = (trigger: string) => ({ orderId: trigger, trigger, result: '-1000', open: null });
  const one = was({ guardsRead: 'known', liquidation: null, stop: at('2900') });
  const guard = (trigger: string) =>
    ({ orderId: trigger, kind: 'stop', trigger, covers: '0.25', state: 'armed', rests: 'exchange' }) as const;
  const two = { ...one, guards: [guard('2900'), guard('2850')] };
  for (const held of [one, two]) {
    // 1,000 of it lost there now and 1,001 at the wider one, at 1.005: 1,006.005 less 1,005
    expect(lessAtStop(held, '2800', { ifStop: '-1006.005', rate: '1.005' })).toEqual({ less: '1.005' });
    // and 2,000 at 0.995: 1,990 less 995
    expect(lessAtStop(held, '2800', { ifStop: '-1990', rate: '0.995' })).toEqual({ less: '995' });
    // where the review is in the market's own coin, as all of them are in USDC
    expect(lessAtStop(held, '2800', { ifStop: '-1001' })).toEqual({ less: '1' });
  }
  // wider is said also where no amount is known
  expect(lessAtStop(one, '2800', { ifStop: null, rate: null })).toEqual({ less: null });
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
