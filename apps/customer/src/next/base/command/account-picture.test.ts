/** What an answer about the whole account draws: the same cents as its sentence, and nothing while something isn't read. */
import { expect, it } from 'vitest';
import type { Danger, Exit, Position } from '../../plug.ts';
import { add, mul } from '../dec.ts';
import { movePicture, stopsPicture, type AccountPicture } from './account-picture.ts';
import type { Beside } from './beside.ts';
import type { QuestionFacts } from './questions.ts';

const partial = <T>(one: Partial<T>): T => one as T;
const trade = (coin: string, size: string, mark: string, profit: string, stop: string | null): Position =>
  partial<Position>({
    market: `${coin}-PERP`,
    side: 'long',
    leverage: '20',
    size,
    mark,
    entry: mark,
    value: mark,
    profit,
    stop: stop === null ? null : partial<Exit>({ orderId: coin, trigger: stop, result: null, open: null }),
    target: null,
    guardsRead: 'known',
  });
const hit = (coin: string, cost: string): Danger => partial<Danger>({ kind: 'stop', market: `${coin}-PERP`, cost });
const facts = (more: Partial<QuestionFacts>): QuestionFacts => ({
  now: 1,
  equity: '1237848.34',
  backingEquity: { 'BTC-PERP': '1237848.34', 'ETH-PERP': '1237848.34', 'SOL-PERP': '1237848.34' },
  worstDay: { 'BTC-PERP': { down: '0.2106', up: '0.1' }, 'ETH-PERP': { down: '0.1866', up: '0.2' } },
  ...more,
});
const nobody = { market: null, stake: null, leads: false };
const sum = (x: AccountPicture | null) => add('0', ...x!.rows.map((r) => r.makes ?? 'x'));

// Catches: rows that round one by one, so that they come to another amount than the sentence above them.
it('every stop: the rows, the parts and the drop are one amount, to the cent', () => {
  const x = stopsPicture(
    facts({
      positions: [
        trade('BTC', '50', '48922', '0', '47446'),
        trade('ETH', '2500', '1557.8', '0', '1526.3'),
        trade('SOL', '9', '60', '0', '58'),
      ],
      dangers: [hit('BTC', '74959.494'), hit('ETH', '79660.854'), hit('SOL', '399.244')],
    }),
    nobody,
    'said',
  );
  expect(x).toMatchObject({ change: '-155019.61', after: '1082828.73', says: 'If all 3 stop losses are hit' });
  expect(sum(x)).toBe('-155019.61');
  expect(add('0', ...x!.parts.map((p) => p.makes))).toBe('-155019.61');
});

// Catches: "With no stop loss" above a row that shows that very stop with "may not hold".
it('never says of a trade whose stop may not hold that it has none', () => {
  const may = trade('BTC', '1', '100', '0', '90');
  const open = { ...may, stop: { ...may.stop!, unsure: 'limit' as const } };
  const x = stopsPicture(facts({ positions: [trade('ETH', '1', '100', '0', '90'), open], dangers: [hit('ETH', '10')] }), nobody, 'said')!;
  expect(x).toMatchObject({ says: 'If BTC’s stop loss doesn’t hold', unsaid: 'Not known', after: null, change: null });
  expect(x.rows[0]).toMatchObject({ market: 'BTC-PERP', cover: 'unsure', makes: null });
});

// Catches: "Not known" for what a stop costs on an account that somebody only looks at (seen on the beta), and that figure without a word on the fees.
it('somebody else’s account: from now to its stop, before fees, and it says so', () => {
  const stopped = (coin: string, profit: string, open: string): Position => ({
    ...trade(coin, '1', '100', profit, '90'),
    stop: partial<Exit>({ orderId: coin, trigger: '90', result: null, open }),
  });
  const x = stopsPicture(
    { now: 1, equity: '1000', positions: [stopped('BTC', '-3', '-20.001'), stopped('ETH', '5', '1')] },
    nobody,
    'said',
    true,
  );
  expect(x).toMatchObject({ change: '-21.01', after: '978.99', says: 'If both stop losses are hit', beforeFees: true });
  expect(x!.rows.map((r) => [r.name, r.makes, r.at])).toEqual([
    ['BTC', '-17.01', 'stop'],
    ['ETH', '-4', 'stop'],
  ]);
  // A person's own account never takes that figure: its stops have one with the fees in it.
  expect(stopsPicture(facts({ positions: [stopped('BTC', '-3', '-20.001')] }), nobody, 'said')!.rows[0]!.makes).toBeNull();
});

// Catches: the strip adding up trades that the sentence never named, or Enter leading to another trade than the one that stands out.
it('without a stop: only what the sentence names is taken off, and its trade leads', () => {
  const x = stopsPicture(
    facts({
      positions: [trade('ETH', '2500', '1557.8', '0', '1526.3'), trade('BTC', '50', '48922', '0', null)],
      dangers: [hit('ETH', '79660.86')],
    }),
    { market: 'BTC-PERP', stake: '515148.66', leads: true },
    'said',
  );
  expect(x).toMatchObject({ change: '-515148.66', after: '722699.68' });
  expect(x!.rows.map((r) => [r.name, r.cover, r.leads, r.at])).toEqual([
    ['BTC', 'none', true, 'worst day'],
    ['ETH', 'whole', false, 'stop'],
  ]);
  // The mark of the worst day has the price it stands for: 21.06% under 48,922.
  expect(x!.rows[0]!.there).toBe('38619.0268');
});

// Catches: a sum of the stops that were read so far, or a figure for a trade whose stop nobody has read yet.
it('while something is being read there is no sum, and no figure for that trade', () => {
  const x = stopsPicture(
    facts({
      positions: [trade('ETH', '2500', '1557.8', '0', '1526.3'), { ...trade('BTC', '50', '48922', '0', null), guardsRead: 'unknown' }],
      dangers: [hit('ETH', '79660.86')],
    }),
    nobody,
    'reading',
  );
  expect(x).toMatchObject({ change: null, after: null, unsaid: 'Reading…', parts: [] });
  expect(x!.rows.find((r) => r.name === 'BTC')?.makes).toBeNull();
});

// Catches: "Reading your account…", or that nobody can tell, over a strip that already shows what is left (seen on the beta).
it('the picture has no sum while its sentence has none, also when every stop is known', () => {
  const held = facts({ positions: [trade('ETH', '2500', '1557.8', '0', '1526.3')], dangers: [hit('ETH', '79660.86')] });
  expect(stopsPicture(held, nobody, 'said')).toMatchObject({ change: '-79660.86' });
  expect(stopsPicture(held, nobody, 'reading')).toMatchObject({ change: null, after: null, unsaid: 'Reading…', parts: [] });
  expect(stopsPicture(held, nobody, 'unknown')).toMatchObject({ change: null, after: null, unsaid: 'Not known', parts: [] });
});

// Catches: "what if" drawing each trade's whole profit instead of what the move changes, or rows that miss the change by a cent.
it('what if: the trades and the coins come to the change, to the cent', () => {
  const x = movePicture(
    [trade('BTC', '1', '50000', '100.004', null), trade('ETH', '1', '1500', '-20.004', null)],
    {
      positions: [
        { market: 'BTC-PERP', profit: '-4899.996', price: '45000', ends: null },
        { market: 'ETH-PERP', profit: '-170.003', price: '1350', ends: null },
      ],
    },
    { now: '10000', change: '-5250', says: 'Everything −10%', coins: '-100.001', to: { 'BTC-PERP': '45000', 'ETH-PERP': '1350' } },
  );
  expect(x).toMatchObject({ change: '-5250', after: '4750' });
  expect(add('0', ...x!.parts.map((p) => p.makes))).toBe('-5250');
  expect(x!.rows.map((r) => r.makes)).toEqual(['-5000', '-150']);
});
it('what if: an order that fills on the way has a bar of its own, and without its figure there is no picture', () => {
  const order = { market: 'XRP-PERP', profit: '-14.9796', met: [], ends: 'stop' } as const;
  const drawn = (profit: string | null) =>
    movePicture(
      [trade('BTC', '1', '50000', '0', null)],
      { positions: [{ market: 'BTC-PERP', profit: '-5000', price: '45000', ends: null }], opened: [{ ...order, profit }] },
      { now: '10000', change: '-5014.9796', says: 'Everything −10%', coins: null, to: { 'BTC-PERP': '45000', 'XRP-PERP': '0.7281' } },
    );
  expect(drawn('-14.9796')).toMatchObject({
    change: '-5014.98',
    parts: [
      { name: 'BTC', makes: '-5000' },
      { name: 'XRP order', makes: '-14.98', at: 'stop' },
    ],
  });
  expect(drawn(null)).toBeNull();
});

const owns = (coin: string, value: string | null, more: Partial<Beside> = {}): Beside => ({
  coin,
  markets: [`${coin}-PERP`],
  elsewhere: false,
  makes: (move) => (value === null ? null : mul(value, move, 'half-up')),
  ...more,
});
const parts = (x: AccountPicture | null) => x!.parts.map((p) => [p.name, p.makes]);
const short = (coin: string, size: string, mark: string, stop: string | null): Position => ({
  ...trade(coin, size, mark, '0', stop),
  side: 'short',
});

// Catches: "After BTC’s worst day" $555 too low for somebody who holds the coin that they are short, and too high beside a long (#20096, seen on the beta).
it.each([
  ['short', ['BTC', '-555'], ['Your BTC', '554.46'], '-0.54', '9966.55'],
  // A part of a cent goes against them: 554.4603 is lost here, and gained above.
  ['long', ['BTC', '-555'], ['Your BTC', '-554.47'], '-1109.47', '8857.62'],
] as const)(
  'without a stop: a coin that is owned beside a %s moves too, and the parts come to the sum',
  (side, one, own, change, after) => {
    const bare = side === 'short' ? short('BTC', '0.0823', '48210', null) : trade('BTC', '0.0823', '48210', '0', null),
      now = { ...facts({ positions: [bare], equity: '9967.09' }), worstDay: { 'BTC-PERP': { down: '0.13974', up: '0.13974' } } },
      x = stopsPicture(now, { market: 'BTC-PERP', stake: '555', leads: true }, 'said', false, [owns('BTC', '3967.8')]);
    expect(parts(x)).toEqual([one, own]);
    expect(x).toMatchObject({ now: '9967.09', change, after, says: 'After BTC’s worst day' });
    expect(add('0', ...x!.parts.map((p) => p.makes))).toBe(change);
    expect(add(x!.now!, x!.change!)).toBe(x!.after);
  },
);
it('without a stop and without its past: the coin moves the same 10%', () => {
  const now = { ...facts({ positions: [short('BTC', '0.1', '50000', null)], equity: '10000' }), worstDay: null };
  expect(stopsPicture(now, nobody, 'said', false, [owns('BTC', '5000')])).toMatchObject({
    says: 'If BTC rises 10%',
    change: '0',
    after: '10000',
  });
});
// Catches: the same fault at the stops, and a coin that is counted at the first of two stops although the price goes on to the next.
it('at every stop: each coin goes as far as the furthest stop of its trades', () => {
  const positions = [
      short('BTC', '1', '50000', '55000'),
      trade('ETH', '2', '2000', '0', '1900'),
      trade('xyz:ETH', '1', '2000', '0', '1800'),
    ],
    dangers = [hit('BTC', '5010.001'), hit('ETH', '201'), hit('xyz:ETH', '201')],
    x = stopsPicture(facts({ positions, dangers, equity: '60000' }), nobody, 'said', false, [
      owns('BTC', '50000'),
      owns('ETH', '1000.05', { markets: ['ETH-PERP', 'xyz:ETH-PERP'] }),
    ]);
  expect(parts(x).slice(3)).toEqual([
    ['Your BTC', '5000'],
    ['Your ETH', '-100.01'],
  ]);
  expect(add('0', ...x!.parts.map((p) => p.makes))).toBe(x!.change);
  // The rows stay the trades alone, as the sentence has them.
  expect(sum(x)).toBe('-5412.01');
  expect(x).toMatchObject({ change: '-512.02', after: '59487.98' });
});
it('what can’t be counted is said: another place, no price, trades that end on both sides', () => {
  const left = (one: Beside, positions = [short('BTC', '1', '50000', '55000')]) => {
    const x = stopsPicture(
      facts({ positions, dangers: positions.map((p) => ({ ...hit('BTC', '5000'), market: p.market })), equity: '60000' }),
      nobody,
      'said',
      false,
      [one],
    )!;
    return [x.left, x.parts.filter((p) => p.own).length];
  };
  expect(left(owns('BTC', '0', { elsewhere: true }))).toEqual([['BTC outside your trading account isn’t in this.'], 0]);
  expect(left(owns('BTC', null))).toEqual([['The BTC you own has no price now, so it isn’t in this.'], 0]);
  const both = [short('BTC', '1', '50000', '55000'), trade('xyz:BTC', '1', '50000', '0', '45000')];
  expect(left(owns('BTC', '100', { markets: ['BTC-PERP', 'xyz:BTC-PERP'] }), both)).toEqual([
    ['The BTC you own isn’t in this: its trades end on both sides of the price.'],
    0,
  ]);
});
// Catches: the trades alone shown as what is left of the account while nobody knows whether coins lie beside them.
it('has no sum while what they own isn’t read', () => {
  const held = facts({ positions: [trade('ETH', '2500', '1557.8', '0', '1526.3')], dangers: [hit('ETH', '79660.86')] });
  expect(stopsPicture(held, nobody, 'said', false, 'reading')).toMatchObject({ change: null, after: null, unsaid: 'Reading…', parts: [] });
  expect(stopsPicture(held, nobody, 'said', false, 'unknown')).toMatchObject({
    change: null,
    after: null,
    unsaid: 'Not known',
    left: ['What you own can’t be read right now.'],
  });
});
