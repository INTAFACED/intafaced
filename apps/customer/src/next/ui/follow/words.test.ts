/** The six things that make this answer honest, held on the service's own three examples and on what real traders gave. */
import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '@intafaced/follow-contract/examples';
import { add, sub } from '../../base/dec.ts';
import { answerOf, lookOf } from '../../live/follow/shape.ts';
import type { FollowAnswer } from '../../plug/follow.ts';
import {
  cannotWords,
  factsOf,
  gainWords,
  headOf,
  heldWords,
  knownOf,
  partWords,
  rangeWords,
  reasonsOf,
  toldWords,
  usedUp,
  wayOf,
  wrongWords,
} from './words.ts';

const holder = answerOf(EXAMPLES.holder.answer!),
  scalper = answerOf(EXAMPLES.scalper.answer!),
  machine = answerOf(EXAMPLES.machine.answer!),
  terms = { delaySeconds: 10 };
/** A real one of 30 December: they lost 42.3%, and whoever followed gained, because the loss came from trades they were in before. */
const strange: FollowAnswer = {
  ...holder,
  verdict: 'more',
  left: '1067.261',
  between: { least: '1014.034', most: '1067.261' },
  trader: { made: '-0.423', onYourMoney: '-423' },
  began: '577',
  inBitcoin: '571.88',
  steps: [
    { step: 'not_followed', amount: '12.1' },
    { step: 'start', amount: '498.4' },
    { step: 'limits', amount: '0' },
    { step: 'later', amount: '-1.2' },
    { step: 'gap', amount: '-3.739' },
    { step: 'exchange_fee', amount: '-9.7' },
    { step: 'app_fee', amount: '-5.6' },
  ],
};

describe('both ends', () => {
  // Catches: a likely figure that stands alone and reads like a promise.
  it('stand in the first line, and the likely figure stands nowhere', () => {
    expect(headOf(strange)).toMatchObject({ lit: '$1,014.03 to $1,067.26', tone: 'up' });
    expect(headOf(scalper)).toMatchObject({ lit: '$818.53 to $827.80', tone: 'down' });
    const { left, ...rest } = holder;
    const said = [headOf(holder).lit, ...factsOf(holder).map((one) => one.value), ...wayOf(holder, terms).map((one) => one.says)].join(' ');
    expect(left).toBe('1048.077239931183252927');
    expect(said).not.toContain('1,048');
    expect(said).not.toContain('48.07');
    expect(rest.between).toEqual({ least: '1044.429584645443514266', most: '1049.825379105328442674' });
  });
  // Catches: a cent or a tenth of a percent more than it was, and a range that says one thing twice.
  it('are cut toward less, also below nothing', () => {
    expect(rangeWords({ least: '10.999', most: '10.9999' })).toBe('$10.99');
    expect(gainWords({ least: '-0.001', most: '2.999' })).toBe('−$0.01 to +$2.99');
    expect(partWords(strange.between!, '1000')).toBe('+1.4% to +6.7%');
    expect(partWords({ least: '818.53', most: '827.8' }, '1000')).toBe('−18.2% to −17.3%');
  });
  // Catches: money that holding brought in a list of costs as if it had been paid, and the other way round.
  it('says which way holding went', () => {
    expect(heldWords('0.2182')).toEqual(['Holding brought you', '+$0.21']);
    expect(heldWords('-50.129')).toEqual(['Holding cost', '$50.12']);
    expect(heldWords('0')).toEqual(['Holding cost', '$0']);
  });
  // Catches: a gain in green where the lower end is a loss.
  it('have no colour while one of them is a gain and the other a loss', () => {
    const between = { least: '980', most: '1020' };
    expect(headOf({ ...holder, verdict: 'unclear', between }).tone).toBe('');
    expect(wayOf({ ...holder, verdict: 'unclear', between }, terms).find((one) => one.key === 'yours')).toMatchObject({
      tone: '',
      says: '−$20 to +$20',
    });
  });
});

describe('a result that looks impossible', () => {
  // Catches: "you gained, they lost" without the reason, which makes a trader stop believing the page.
  it('says why, with the amount, the largest first', () => {
    expect(reasonsOf(strange)).toEqual({
      begins: 'What you would have been spared',
      all: [
        { step: 'start', words: 'what they lost on trades they were in before you came', amount: '$498.40' },
        { step: 'not_followed', words: 'what they lost with money and markets you can’t follow', amount: '$12.10' },
      ],
    });
    expect(reasonsOf(holder)?.all[0]).toEqual({
      step: 'not_followed',
      words: 'what they made with money and markets you can’t follow',
      amount: '$209.79',
    });
  });
  // Catches: a cost that is said to have spared somebody money.
  it('never calls a cost something that spared them money', () => {
    const odd = { ...strange, steps: [{ step: 'exchange_fee' as const, amount: '490.261' }] };
    expect(reasonsOf(odd)).toBeNull();
  });
  // Catches: amounts between the two results that don't add up to them, or a step that was left out without a word.
  it('leads from their result to yours without a gap', () => {
    for (const a of [holder, scalper, strange]) {
      const rows = wayOf(a, terms),
        steps = rows.filter((one) => !['theirs', 'yours', 'bitcoin'].includes(one.key));
      expect(rows[0]!.to).toBe(sub(a.began!, a.money));
      expect(a.steps.reduce((sum, one) => add(sum, one.amount), a.began!)).toBe(a.left);
      expect(steps.at(-1)!.to).toBe(sub(a.left!, a.money));
      // Each begins where all before it end, also those that are less than a cent and have no bar.
      let at = rows[0]!.to;
      for (const { step, amount } of a.steps) {
        const bar = steps.find((one) => one.key === step);
        if (bar) expect(bar.from).toBe(at);
        else expect(amount).toMatch(/^-?0(\.00\d*)?$/);
        at = add(at, amount);
      }
    }
  });
  it('shows no way between them where one to one had used up everything', () => {
    const over = { ...holder, steps: [{ step: 'not_followed' as const, amount: '-2000' }, ...holder.steps.slice(1)] };
    expect(usedUp(over)).toBe(true);
    expect(wayOf(over, terms).map((one) => one.key)).toEqual(['theirs', 'yours', 'bitcoin']);
    expect(reasonsOf(over)).toBeNull();
  });
});

// Catches: the gain alone on the page, without what speaks against it.
it('Bitcoin, other beginnings, the deepest fall and luck stand beside every answer', () => {
  expect(factsOf(scalper)).toEqual([
    { name: 'In Bitcoin instead', value: '$920.40', more: 'bought once and left alone', heed: true },
    { name: 'Begun on another day', value: '0 of 12', more: 'days ended above $1,000', heed: true },
    { name: 'Deepest fall on the way', value: '−17.6%', more: 'from your highest point' },
    expect.objectContaining({ name: 'Finished trades', heed: false }),
  ]);
  expect(factsOf({ ...holder, few: true, orders: { ...holder.orders!, closed: 4 } }).at(-1)).toMatchObject({
    value: '4',
    more: 'too few: it may be luck',
    heed: true,
  });
  // What isn't known is said, and is never a zero.
  expect(factsOf({ ...holder, inBitcoin: null, starts: [] }).map((one) => one.value)).toEqual(
    expect.arrayContaining(['Unknown', 'Unknown']),
  );
});

// Catches: "nobody can say" that looks like a fault, or that gives no reason and no next step.
it('nobody can say is a whole answer with its reason', () => {
  expect(machine.verdict).toBe('cannot');
  expect(headOf(machine)).toMatchObject({ lit: 'Nobody can say', tone: '' });
  const [why, next] = cannotWords(machine.cannot);
  expect(why).not.toBe('');
  expect(next).not.toBe('');
  expect(`${why} ${next}`).not.toMatch(/error|failed|went wrong|try again/i);
  expect(wayOf(machine, terms)).toEqual([]);
  expect(factsOf(machine)).toEqual([]);
});

// Catches: "0 trades, last one none" beside "they trade so often that nobody tells of it any more".
it('says no figure about a trader of whom nothing is told any more', () => {
  const none = { from: 0, trades: 0, markets: 0, lastTradeAt: null, trader: { made: null, onYourMoney: null } };
  expect(knownOf(none, 'too_little_known', 1)).toEqual([]);
  expect(knownOf(none, 'no_trades', 1).map((one) => one.value)).toEqual(['Unknown', '0', '0', 'None']);
  expect(knownOf({ ...none, trades: 9 }, 'too_little_known', 1)).toHaveLength(4);
});

// Catches: a wait that says nothing, and an early figure without whose it is.
it('while it is read it says what is read, and what is certain already', () => {
  const { answer: _, ...look } = EXAMPLES.holder,
    reading = (percent: number, before = 0) =>
      lookOf({ ...look, answer: null, state: 'reading', readAt: null, progress: { percent, before, words: '' } }).state;
  expect(reading(0, 3)).toMatchObject({ at: 'waits', before: 3 });
  expect(reading(5)).toMatchObject({ at: 'trades', soFar: null });
  expect(reading(62)).toMatchObject({ at: 'prices', percent: 62 });
});

// Catches: a mistyped address that is sent off, or a refusal that doesn't say what is wrong with it.
it('says what is wrong with what somebody pasted', () => {
  expect(wrongWords('')).toMatch(/^Paste/);
  expect(wrongWords(`0x${'a'.repeat(38)}`)).toBe('2 characters are missing: an address has 40 after the 0x.');
  expect(wrongWords(`0x${'a'.repeat(41)}`)).toBe('That is 1 character too long: an address has 40 after the 0x.');
  expect(wrongWords('vitalik.eth')).toMatch(/^A name/);
  expect(wrongWords(`0x${'g'.repeat(40)}`)).toMatch(/digits/);
});

// Catches: whom somebody looks at going out with the answer they pass on.
it('passes on the answer without the address', () => {
  expect(toldWords(holder)).toContain('$1,044.42');
  expect(toldWords(holder)).not.toMatch(/0x/);
});
