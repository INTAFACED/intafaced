import { describe, expect, it } from 'vitest';
import { str, sumOf, ZERO } from '../../../data/decimal';
import type { Change } from '../../plug';
import { ago, d, DOLLARS, drift, hash, input, month, moved, none, NOW, passed, past, price, result } from './month.testkit';
import { movedOf } from './moved';
import { changeOf, driftOf, pastOf, within } from './past';

const partsOf = (one: Change) =>
  str(sumOf([one.deposits, one.withdrawals, one.trading, one.coins, one.funding, one.fees].map((part) => d(part))));
const addsUp = (one: Change) => expect(partsOf(one)).toBe(str(d(one.to) - d(one.from)));

describe('what changed everything a person has', () => {
  // Catches: a split whose parts don't come to the difference, and a move between a person's own places told as money that came in or went out.
  it('splits a month to the last digit', () => {
    const { moments } = past();
    const one = changeOf(moments[0]!, moments.at(-1)!);
    addsUp(one);
    expect(one).toEqual({
      from: '0',
      to: '1017.64',
      deposits: '1000',
      withdrawals: '-30',
      trading: '20',
      coins: '30.05',
      funding: '-0.37',
      fees: '-2.04',
    });
  });

  // Catches: parts that add up over the whole range and not up to a moment in the middle of it, where a finger stands on the line.
  it('adds up between any two moments', () => {
    const { moments } = past();
    for (const a of moments) for (const b of moments) if (a.t < b.t) addsUp(changeOf(a, b));
    expect(moments.map((one) => str(one.worth))).toEqual([
      '0',
      '1000',
      '1000',
      '1007.22',
      '1018.8',
      '1018.59',
      '1047.64',
      '1017.64',
      '1017.64',
    ]);
  });

  it('starts a range at the last moment recorded before it, or at the first of all', () => {
    expect(within(past(), '1W')[0]!.t).toBe(ago(9));
    expect(within(past(), '1Y')[0]!.t).toBe(ago(25));
  });

  // Catches: a deposit the lists don't have yet told as a gain of the open trades.
  it('says it doesn’t know when the lists don’t explain the balance', () => {
    expect(drift).toBe(ZERO);
    const missing = driftOf(DOLLARS + d('250'), { at: -Infinity, worth: ZERO, made: result }, moved, ZERO);
    expect(missing).toBeNull();
    expect(pastOf({ ...input, drift: missing })).toMatchObject({ why: expect.stringContaining('isn’t known') });
    // what the open trades made since the last record is no missing move
    expect(driftOf(DOLLARS + d('3'), { at: -Infinity, worth: ZERO, made: result }, moved, d('1000'))).toBe(d('3'));
  });

  // Catches: a coin without a price for that day counted as nothing, which would read as a gain of its whole worth.
  it('goes back only as far as every part is known', () => {
    const { moments } = past({ price: (asset, at) => (at >= ago(3.5) ? price(asset, at) : null) });
    expect(moments[0]!.t).toBe(ago(3));
    expect(past({ known: [{ from: ago(7), words: 'Not listed before then.' }] }).moments[0]!.t).toBe(ago(6));
    expect(pastOf({ ...input, known: [{ from: NOW, words: 'Not recorded.' }] })).toEqual({ why: 'Not recorded.' });
  });
});

describe('every move once', () => {
  it('joins the two lists that tell a move between a person’s own places', () => {
    const own = moved.filter((one) => one.kind === 'own');
    expect(own.map((one) => [one.id, one.amount, one.state])).toEqual([
      ['withdrawal:7', '99', 'done'],
      [`421614:${hash('b')}`, '700', 'done'],
    ]);
    expect(moved.filter((one) => one.id.startsWith('wallet:')).map((one) => [one.what, one.amount])).toEqual([
      ['withdrawal', '-30'],
      ['deposit', '1000'],
    ]);
  });

  // Catches: a withdrawal nobody answered for, or one that failed, taken off what the person has.
  it('takes nothing off for a withdrawal that failed or has no answer', () => {
    const one = month.left[0]!;
    const all = movedOf({
      ...none,
      left: [
        { ...one, status: 'failed' },
        { ...one, nonce: '8', status: 'pending', unanswered: true },
      ],
    });
    expect(all.map((row) => [row.state, row.legs, row.fee])).toEqual([
      ['on its way', [], null],
      ['failed', [], null],
    ]);
  });

  // Catches: a worthless coin that somebody called "USDC" and sent to everybody, counted as a deposit.
  it('gives no worth to a coin that is only known by its name', () => {
    const all = movedOf({ ...none, passed: [passed('in', 'USDC', '5000', 1, hash('e'), { sure: false })] });
    expect(all).toMatchObject([{ legs: [], more: 'It has no price, so it isn’t in your total' }]);
  });
});
