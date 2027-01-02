import { describe, expect, it } from 'vitest';
import type { Danger, Exit, Position } from '../plug';
import { atStake, plainly } from './at-stake';
import { allAtStops } from './at-stops';
import { answerQuestion, questionOf, stopsOf } from './command/questions';

const partial = <T>(one: Partial<T>): T => one as T;
const stop = (cost: string | null, more: Partial<Danger> = {}): Danger => ({
  kind: 'stop',
  market: 'ETH-PERP',
  words: 'TEST',
  cost,
  move: '-0.05',
  fix: null,
  ...more,
});

const open = partial<Position>({
  market: 'ETH-PERP',
  side: 'long',
  size: '1',
  mark: '100',
  profit: '0',
  guardsRead: 'known',
  stop: partial<Exit>({ orderId: 'TEST', trigger: '95', result: null, open: null }),
});

// Catches: a loss said smaller than it is, or one for all of the trades while nobody knows that of one.
describe('what is at stake', () => {
  it('says the sum of all stops to the cent, in English and German', () => {
    expect(atStake('-4.21', 1)).toBe('If your stop loss is hit, your account drops by about $4.21 from here');
    expect(atStake('-211.93', 2)).toBe('If both stop losses are hit, your account drops by about $211.93 from here');
    expect(atStake('-2034.1', 3, true)).toBe(
      'Wenn alle 3 Stop-Loss-Orders greifen, sinkt dein Kontowert von jetzt an um etwa 2.034,10 USD',
    );
    expect(atStake('-50', 1, true)).toBe('Wenn dein Stop-Loss greift, sinkt dein Kontowert von jetzt an um etwa 50,00 USD');
  });
  // Catches: "your account drops by" for somebody whose coin gains what the short loses.
  it('speaks of the trades alone where they own the coin too, or nobody knows whether they do', () => {
    expect(atStake('-211.93', 2, false, ['BTC', 'ETH'])).toBe(
      'If both stop losses are hit, your trades lose about $211.93 from here, not counting the BTC and ETH you own',
    );
    expect(atStake('-211.93', 2, false, null)).toBe('If both stop losses are hit, your trades lose about $211.93 from here');
    expect(atStake('-211.93', 2, true, ['BTC'])).toBe(
      'Wenn beide Stop-Loss-Orders greifen, verlieren deine Trades von jetzt an etwa 211,93 USD, deine eigenen BTC nicht mitgezählt',
    );
  });
  it('says nothing where a trade has no figure, or none is open', () => {
    expect(atStake(null, 2)).toBeNull();
    expect(atStake('0', 0)).toBeNull();
    const two = ['ETH-PERP', 'BTC-PERP'].map((market) => ({ ...open, market }));
    expect(allAtStops(stopsOf({ positions: two, dangers: [stop('10')] }))).toBeNull();
    expect(allAtStops(stopsOf({ positions: two, dangers: [stop('10'), stop('20', { market: 'BTC-PERP' })] }))).toBe('-30');
  });
  it('leads the search’s good answer, and only where a stop covers all of every trade', () => {
    const ask = (text: string, covered?: boolean) => {
      const walk = { is: 'go', words: 'You can go', line: 'TEST', fix: null, ...(covered === undefined ? {} : { covered }) } as const;
      const { words, why, is } = answerQuestion(questionOf(text)!, { now: 0, walk, dangers: [stop('212')], positions: [open] });
      return [is, words, why];
    };
    const stake = 'If your stop loss is hit, your account drops by about $212.00 from here';
    expect(ask('am i safe', true)).toEqual(['yes', stake, 'a sudden jump can cost more']);
    for (const unsure of [ask('am i safe', false), ask('am i safe')]) {
      expect(unsure[1]).toBe('Check passed');
      expect(unsure[2]).toMatch(/losses are still possible/);
    }
  });
});

// Catches: a sentence only a trader reads, and a warning without its reason.
it('says a danger in one plain sentence', () => {
  const say = (one: Partial<Danger>) => plainly(stop('2250', one), 'ETH', '2380.99');
  expect(say({ kind: 'no stop', move: '-0.5', title: 'ETH has no stop loss' })).toBe(
    'If ETH halves, you can lose about $2,250 of your $2,380, because it has no stop loss.',
  );
  expect(say({ kind: 'late stop', move: '0.123', title: 'ETH: the stop loss comes too late', cost: '3000' })).toBe(
    'If ETH rises 12.3%, you can lose about $3,000, because the stop loss comes too late.',
  );
  expect(say({ kind: 'no stop', title: 'ETH has no stop loss', cost: null })).toBe(
    'I can’t work out what ETH can cost you, and it has no stop loss.',
  );
  const { move: _move, ...there } = stop('6.99', { kind: 'no stop', title: 'ETH has no stop loss' });
  expect(plainly(there, 'ETH', '60')).toBe(
    'The exchange can close ETH at any moment, and you can lose about $6.99 of your $60.00, because it has no stop loss.',
  );
  expect(say({ kind: 'near liquidation', move: '-0.0001' })).toMatch(
    /^If ETH falls less than 0\.1% and its stop loss fails, the exchange closes it/,
  );
  expect(say({ kind: 'one way', move: '-0.1', cost: '890' })).toBe(
    'If every price falls 10% and no stop loss helps, you can lose about $890 of your $2,380.',
  );
  expect(say({ kind: 'funding', cost: '3.2' })).toBe('Keeping ETH open costs you about $3.20 a day.');
  expect(say({ kind: 'closed market', words: 'ETH takes no orders now.' })).toBe('ETH takes no orders now.');
});
