import { describe, expect, it } from 'vitest';
import type { Danger } from '../plug';
import { atStake, plainly } from './at-stake';
import { answerQuestion, questionOf } from './command/questions';

const stop = (cost: string | null, more: Partial<Danger> = {}): Danger => ({
  kind: 'stop',
  market: 'ETH-PERP',
  words: 'TEST',
  cost,
  move: '-0.05',
  fix: null,
  ...more,
});

// Catches: a loss said smaller than it is, or a sum that leaves out a trade.
describe('what is at stake', () => {
  it('adds up every stop, rounded up, in English and German', () => {
    expect(atStake([stop('4.201')], 1)).toBe('If your stop loss is hit, your account drops by about $4.21 from here');
    expect(atStake([stop('151.919'), stop('60.0001')], 2)).toBe('If both stop losses are hit, your account drops by about $212 from here');
    expect(atStake([stop('1000'), stop('1000'), stop('34.1')], 3, true)).toBe(
      'Wenn alle 3 Stop-Loss-Orders greifen, sinkt dein Kontowert von jetzt an um etwa 2.035 USD',
    );
    expect(atStake([stop('50', { move: '0.05' })], 1)).toBe('If your stop loss is hit, your account drops by about $50.00 from here');
    expect(atStake([stop('50', { move: '0.05' })], 1, true)).toBe(
      'Wenn dein Stop-Loss greift, sinkt dein Kontowert von jetzt an um etwa 50,00 USD',
    );
  });
  // Catches: "your account drops by" for somebody whose coin gains what the short loses.
  it('speaks of the trades alone where they own the coin too, or nobody knows whether they do', () => {
    const two = [stop('151.919'), stop('60.0001')];
    expect(atStake(two, 2, false, null, ['BTC', 'ETH'])).toBe(
      'If both stop losses are hit, your trades lose about $212 from here, not counting the BTC and ETH you own',
    );
    expect(atStake(two, 2, false, null, null)).toBe('If both stop losses are hit, your trades lose about $212 from here');
    expect(atStake(two, 2, true, null, ['BTC'])).toBe(
      'Wenn beide Stop-Loss-Orders greifen, verlieren deine Trades von jetzt an etwa 212 USD, deine eigenen BTC nicht mitgezählt',
    );
  });
  it('says nothing where one trade has no figure, or isn’t in the list', () => {
    expect(atStake([stop('10'), stop(null)], 2)).toBeNull();
    expect(atStake([stop('10')], 2)).toBeNull();
    expect(atStake([stop('10')], null)).toBeNull();
    expect(atStake(null, 0)).toBeNull();
  });
  it('leads the search’s good answer, and only where a stop covers all of every trade', () => {
    const ask = (text: string, covered?: boolean) => {
      const walk = { is: 'go', words: 'You can go', line: 'TEST', fix: null, ...(covered === undefined ? {} : { covered }) } as const;
      const { words, why, is } = answerQuestion(questionOf(text)!, { now: 0, walk, dangers: [stop('212')], positions: [{} as never] });
      return [is, words, why];
    };
    const stake = 'If your stop loss is hit, your account drops by about $212 from here';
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
