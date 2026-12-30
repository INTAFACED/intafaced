import type { Answer, Tape } from '@intafaced/follow-sum';
import { termsSchema } from '@intafaced/follow-contract';
import { EXAMPLES } from '@intafaced/follow-contract/examples';
import { parseAmount as $ } from '@intafaced/ledger-client/money';
import { expect, it } from 'vitest';
import { dollars, percentLost, says, sumTerms } from './answer.js';

const terms = termsSchema.parse({});
const sum = sumTerms(terms, { untilMs: 500 * 86_400_000, appFeeBps: $('2.5') });
const market = { tape: {} as Tape, terms, sum, gapsUnknown: 0, bitcoin: [] };

const gotWith = (theirTrades: string) =>
  Object.assign({} as Answer, {
    verdict: 'more',
    fromMs: sum.fromMs,
    untilMs: sum.untilMs,
    follower: { left: $('1300'), closed: 40, stoppedAtMs: null, worstFall: $('0.2'), worstFallInside: $('0.2') },
    between: { least: $('1290'), most: $('1310') },
    guessed: null,
    theyMade: $('1.2'),
    theirTrades: $(theirTrades),
    starts: [],
    few: false,
  });

// Catches: "what they made elsewhere took $2,231" for a trader whose copied trades would have used up everything (a real one, 30 Dec 2026).
it('says that the trades alone would have used up the money, instead of two amounts that only cancel out', () => {
  const steps = EXAMPLES.holder.answer?.steps ?? [];
  const text = (theirTrades: string) => says(gotWith(theirTrades), market, steps).join(' ');
  expect(text('0')).toContain('would have used up all your money');
  expect(text('0')).not.toContain('took the most');
  expect(text('1500')).toContain('took the most');
  expect(text('1500')).not.toContain('used up');
});

// Catches: "What spared you the most: the exchange’s fee" (a real trader, 30 Dec 2026).
it('no cost is told as something that spared money', () => {
  const steps = [
    { step: 'limits', amount: '-190' },
    { step: 'exchange_fee', amount: '26' },
    { step: 'start', amount: '12' },
  ] as const;
  const text = says(gotWith('800'), market, [...steps]).join(' ');
  expect(text).toContain('spared you the most: what they lost on positions they had before you came, $12.');
  expect(text).not.toContain('exchange’s fee');
});

// Catches: a gain told larger or a loss told smaller than it was, by the rounding of a sentence.
it('rounds against whoever hopes', () => {
  expect(['1048.079', '-0.001', '1234567.5'].map((text) => dollars($(text)))).toEqual(['$1,048.07', '−$0.01', '$1,234,567.50']);
  expect(['0.1161', '0.116', '0'].map((text) => percentLost($(text)))).toEqual(['11.7%', '11.6%', '0%']);
});
