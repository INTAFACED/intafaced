/** What an answer about the whole account draws: the same cents as its sentence, and nothing while something isn't read. */
import { expect, it } from 'vitest';
import type { Danger, Exit, Position } from '../../plug.ts';
import { add } from '../dec.ts';
import { movePicture, stopsPicture, type AccountPicture } from './account-picture.ts';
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
  expect(x).toMatchObject({ change: '-155019.6', after: '1082828.74', says: 'If all 3 auto-sells are hit' });
  expect(sum(x)).toBe('-155019.6');
  expect(add('0', ...x!.parts.map((p) => p.makes))).toBe('-155019.6');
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
  expect(x).toMatchObject({ change: '-21.01', after: '978.99', says: 'If both auto-sells are hit', beforeFees: true });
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
