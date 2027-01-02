/** The six things that make this answer honest, held on the service's own three examples and on what real traders gave. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '@intafaced/follow-contract/examples';
import { CENT, noBetter } from '../../base/cents.ts';
import { add, sub, toAtoms } from '../../base/dec.ts';
import { addressIn } from '../../base/follow-of.ts';
import { answerOf, lookOf } from '../../live/follow/shape.ts';
import type { FollowAnswer } from '../../plug/follow.ts';
import {
  aheadOf,
  allDrawnWords,
  apartWords,
  costs,
  atTheirsWords,
  cannotWords,
  elsewhereWords,
  certainWords,
  drawnWords,
  endedWords,
  factsOf,
  gainWords,
  headOf,
  heldWords,
  knownOf,
  laterWords,
  partWords,
  rangeWords,
  reasonsOf,
  rowWords,
  slowerWords,
  startRests,
  startsWords,
  theirsWords,
  toldWords,
  toneIn,
  tookWords,
  usedUp,
  verdictWords,
  wayOf,
  wrongWords,
} from './words.ts';

const holder = answerOf(EXAMPLES.holder.answer!, EXAMPLES.holder.terms),
  scalper = answerOf(EXAMPLES.scalper.answer!, EXAMPLES.scalper.terms),
  machine = answerOf(EXAMPLES.machine.answer!, EXAMPLES.machine.terms),
  terms = { delaySeconds: 10, size: 'careful' } as const;
/** A real one of 30 December: they lost 42.3%, and whoever followed gained, because the loss came from trades they were in before. */
const strange: FollowAnswer = {
  ...holder,
  verdict: 'more',
  left: '1067.261',
  atTheirs: null,
  later: null,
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
    expect(headOf(scalper)).toMatchObject({ lit: '$629.74 to $985.94', tone: 'down' });
    const { left, ...rest } = holder;
    const said = [headOf(holder).lit, ...factsOf(holder).map((one) => one.value), ...wayOf(holder, terms).map((one) => one.says)].join(' ');
    expect(left).toMatch(/^1109\.29\d+$/);
    expect(said).not.toContain('1,109');
    expect(said).not.toContain('109.29');
    expect(rest.between).toEqual({ least: expect.stringMatching(/^1026\.29/), most: expect.stringMatching(/^1255\.42/) });
  });
  // Catches: "$1,064 to $1,079" alone in the first line, at prices that nobody gets, and a gain that is told larger than the bad news beside it.
  it('at their exact prices are told in one breath with how little worse ones leave', () => {
    const open: FollowAnswer = {
      ...holder,
      verdict: 'unclear',
      unsure: ['stop'],
      few: false,
      between: { least: '730.918', most: '1409.893' },
      atTheirs: { least: '1064.129', most: '1079.99', bears: { worse: '0.002099', more: false } },
      later: { orders: 40, from: Date.UTC(2026, 11, 28), seconds: 31, worse: '0.000501' },
    };
    expect(headOf(open)).toEqual({
      begins: 'At the trader’s fills, your $1,000 would have become',
      lit: '$1,064.12 to $1,079.99',
      ends: 'The profit disappears with 0.2% worse fills on average across entry and exit.',
      tone: '',
      isWhole: true,
    });
    expect(laterWords(open)).toBe(
      'In their last 40 trades, since 28 Dec, the price 31 seconds later was 0.06% worse for you on average. That is less than the profit can absorb.',
    );
    const later = { ...open.later!, worse: '0.0031', seconds: 151 };
    expect(laterWords({ ...open, later })).toContain(
      'about 3 minutes later was 0.31% worse for you on average. That is more than the profit can absorb.',
    );
    expect(laterWords({ ...open, later: { ...later, worse: '-0.0004' } })).toMatch(/was 0\.04% better for you on average\.$/);
    expect(laterWords({ ...open, later: null })).toBe('');
    expect(headOf({ ...open, atTheirs: { least: '1400', most: '1500', bears: { worse: '0.05', more: true } } }).ends).toBe(
      'Some profit remains with 5% worse fills on average across entry and exit.',
    );
    expect(headOf({ ...open, atTheirs: { least: '1000.02', most: '1001', bears: { worse: '0.00004', more: false } } }).ends).toBe(
      'The profit disappears with less than 0.01% worse fills on average across entry and exit.',
    );
    // Who lost with the trader's own prices isn't told that better ones would have saved it.
    expect(headOf({ ...open, atTheirs: { least: '880', most: '905.5', bears: null } })).toMatchObject({
      begins: 'Even at the trader’s fills, your $1,000 would have become',
      lit: '$880 to $905.50',
      ends: 'That’s a loss even without a delay.',
      tone: '',
    });
    expect(headOf({ ...open, atTheirs: { least: '940', most: '1080', bears: null } }).ends).toBe(
      'The estimate includes both a gain and a loss.',
    );
    // Few trades make a gain at their prices luck as well, and an answer from before says what it said.
    expect(headOf({ ...open, few: true }).lit).toBe('Too few trades to tell');
    expect(headOf({ ...open, atTheirs: null }).lit).toBe('$730.91 to $1,409.89');
    // In a row of the list there is room for one half only, so the wide range stays there.
    expect(headOf(scalper).isWhole).toBeUndefined();
    expect(atTheirsWords(scalper)).toBe(
      'Even at the trader’s fills, your $1,000 would have become $827.95. That’s a loss even without a delay.',
    );
  });
  // Catches: a line of the list with a gain and nothing about how little it bears, and a count of gains that stands without what became of them.
  it('stand in both halves in every line about a trader who was drawn, and in the count of them all', () => {
    const at = (least: string, most: string, bears: { worse: string; more: boolean } | null, few = false) =>
      ({ ...holder, verdict: 'unclear', few, between: { least: '700', most: '1400' }, atTheirs: { least, most, bears } }) as const;
    const gone = at('1094', '1101', { worse: '0.000586', more: false }),
      bears = at('1324', '1330', { worse: '0.0044', more: false }),
      lost = at('793', '897', null),
      open = at('940', '1080', null),
      lucky = at('1200', '1210', { worse: '0.05', more: true }, true);
    expect(drawnWords(gone)).toEqual({ says: '$1,094 to $1,101', more: 'the gain is gone at 0.05% worse', tone: '' });
    expect(drawnWords(at('1400', '1500', { worse: '0.05', more: true })).more).toBe('some is left even at 5% worse');
    expect(drawnWords(lost)).toEqual({ says: '$793 to $897', more: 'a loss even at their prices', tone: 'down' });
    expect(drawnWords(open).more).toBe('not sure even at their prices');
    expect(drawnWords(lucky).says).toBe('Too few trades');
    expect(drawnWords(machine)).toEqual({ says: 'Unknown', more: '', tone: '' });
    expect(drawnWords({ ...lost, atTheirs: null }).more).toBe('by the worst and the best price');
    const row = (one: NonNullable<Parameters<typeof drawnWords>[0]>, n: number) => ({
        ...one,
        id: `${n}`,
        address: `0x${n}`,
        readAt: 0,
        later: null,
        made: n % 3 === 0 ? null : n === 1 ? '0.2' : '-0.4',
      }),
      all = [gone, lost, bears, open, machine, lucky, lost, lost, lost, lost].map(row);
    const [rule, counts] = allDrawnWords({ from: 885, of: 50, rows: all });
    expect(rule).toBe(
      'Random sample of 885 traders. 50 can be copied with $1,000: listed markets, enough trades, sizes above the minimum order. Results were not a criterion. 10 loaded so far.',
    );
    expect(counts).toBe(
      'At the traders’ own prices, 5 would have lost you money. 2 would have made a profit. With fills 0.1% worse, 1 of those loses it. 3 unclear. Of the 6 traders with a known result, 5 lost money.',
    );
    // A share of nine is told to nobody, and once all are read nobody says how many.
    expect(allDrawnWords({ from: 885, of: 50, rows: all.slice(1) })).toEqual([expect.stringMatching(/ 9 loaded so far\.$/)]);
    expect(allDrawnWords({ from: 9, of: 1, rows: all.slice(1, 2) })).toEqual([
      expect.stringMatching(/ not a criterion\.$/),
      'At the traders’ own prices, 1 would have lost you money. None would have made a profit. Of the 1 traders with a known result, 0 lost money.',
    ]);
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
    expect(heldWords('0.2182')).toEqual(['Funding received', '+$0.21']);
    expect(heldWords('-50.129')).toEqual(['Funding paid', '$50.13']);
    expect(heldWords('0')).toEqual(['Funding paid', '$0']);
    // What isn't known is no zero, and a part of it isn't all of it.
    expect(heldWords('0', false)).toEqual(['Funding', 'Unknown']);
    expect(heldWords('-50.129', false)).toEqual(['Funding paid, as far as known', '$50.13']);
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
    expect(reasonsOf(strange, terms)).toEqual({
      begins: 'Avoided',
      all: [
        { step: 'start', words: 'losses on positions opened before you started', amount: '$498.40' },
        { step: 'not_followed', words: 'losses on coins and markets you can’t copy', amount: '$12.10' },
      ],
    });
    expect(reasonsOf(holder, terms)?.all[0]).toEqual({
      step: 'exchange_fee',
      words: 'the exchange’s fee, higher than theirs',
      amount: '$36.12',
    });
  });
  // Catches: bars that miss the result by a cent, each of them cut by itself (#22455).
  it('has bars that add up to the result, in the same cents as the sentence', () => {
    const inCents = (says: string): number =>
      Number(says.replace(/[$,+]/g, '').replace('−', '-').replace('.', '')) * (says.includes('.') ? 1 : 100);
    for (const a of [holder, scalper, strange]) {
      const rows = wayOf(a, terms),
        steps = rows.filter((one) => !['theirs', 'yours', 'bitcoin'].includes(one.key)),
        reasons = reasonsOf(a, terms)!.all;
      expect(reasons.length).toBeGreaterThan(0);
      for (const { step, amount } of reasons) expect(steps.find((one) => one.key === step)?.says.slice(1)).toBe(amount);
      const made = [rows[0]!, ...steps].reduce((sum, one) => sum + inCents(one.says), 0);
      expect(made).toBe(Number(toAtoms(noBetter(sub(a.left!, a.money))) / CENT));
    }
  });
  // Catches: "Copy the answer" with a fee a cent apart from its bar (#23177).
  it('is copied with the amounts of the bars', () => {
    for (const a of [holder, scalper]) {
      const bars = wayOf(a, terms).map((one) => one.says.replace(/^[−+]/, ''));
      const told = [...toldWords(a).matchAll(/^Largest .*?(\$[\d,.]+)\.$/gm)].map(([, amount]) => amount);
      expect(told.length).toBeGreaterThan(0);
      for (const amount of told) expect(bars).toContain(amount);
    }
  });
  // Catches: one fee as $36.11 in the sentence and −$36.12 on its bar (#22443).
  it('gives each amount the same cents as its bar, and no cost smaller than it was', () => {
    let seen = 0;
    for (const a of [holder, scalper, strange])
      for (const { step } of a.steps) {
        // Alone, so that it is among the two that are told, whatever its size beside the others.
        const only = { ...a, steps: a.steps.filter((one) => one.step === step) },
          told = reasonsOf(only, terms)?.all[0];
        if (!told) continue;
        seen++;
        expect(told.amount).toBe(
          wayOf(only, terms)
            .find((one) => one.key === step)!
            .says.replace(/^[−+]/, ''),
        );
      }
    expect(seen).toBeGreaterThan(5);
    const fee = (amount: string) => reasonsOf({ ...holder, steps: [{ step: 'exchange_fee', amount }] }, terms)?.all[0]?.amount;
    expect([fee('-36.1101'), fee('-36.11')]).toEqual(['$36.12', '$36.11']);
    expect([costs('36.1101'), costs('36.11'), costs('0')]).toEqual(['$36.12', '$36.11', '$0']);
  });
  // Catches: a cost that is said to have spared somebody money.
  it('never calls a cost something that spared them money', () => {
    const odd = { ...strange, steps: [{ step: 'exchange_fee' as const, amount: '490.261' }] };
    expect(reasonsOf(odd, terms)).toBeNull();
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
    expect(reasonsOf(over, terms)).toBeNull();
  });
});

describe('a result nobody can be sure of', () => {
  const few = {
      ...strange,
      few: true,
      starts: strange.starts.map((one) => ({ ...one, gain: true })),
      orders: { ...holder.orders!, closed: 2 },
    },
    row = (a: FollowAnswer | null) =>
      rowWords({
        id: 'a',
        address: '',
        terms: { money: a?.money ?? '1000', days: 90, delaySeconds: 10, atStart: 'leave', size: 'careful', stop: null },
        askedAt: 0,
        state: 'ready',
        percent: 0,
        short: a,
        ...(a ? {} : { isOld: true }),
      });
  // Catches: two lucky trades in green at the top of the page and in the list.
  it('begins with how few trades there are, and is green nowhere', () => {
    expect(headOf(few)).toEqual({ begins: '', lit: 'Too few trades to tell', tone: '', ends: '' });
    expect(verdictWords(few)).toMatch(/^2 closed trades may be luck\. Your \$1,000 would have become \$1,014\.03 to/);
    expect(row(few)).toEqual({ says: 'Too few trades', tone: '' });
    expect(wayOf(few, terms).find((one) => one.key === 'yours')?.tone).toBe('');
    expect(factsOf(few)[1]).toMatchObject({ more: 'days ended above $1,000, by the same few trades', heed: true });
    // The control: the same with enough trades.
    expect(headOf(strange).tone).toBe('up');
    expect(row(strange)).toEqual({ says: '$1,014.03 to $1,067.26', tone: 'up' });
    expect(wayOf(strange, terms).find((one) => one.key === 'yours')?.tone).toBe('up');
    // One from before copies had only their own money tells nothing, and "nobody can say" isn't true of it.
    expect(row(null)).toEqual({ says: 'Open to refresh', tone: '' });
    // A loss on few trades stays one.
    const lost = { ...few, verdict: 'less' as const, between: { least: '900', most: '950' } };
    expect(headOf(lost)).toMatchObject({ lit: '$900 to $950', tone: 'down' });
  });
  // Catches: "a gain after every cost" where a cost is missing, or where the exchange may have closed everything.
  it('says why, and never that it is a gain', () => {
    const unsure = { ...strange, verdict: 'unclear' as const, unsure: ['funding', 'sub_accounts'] as const };
    expect(verdictWords(unsure)).toBe(
      'A gain on known data, but uncertain: funding is unknown for part of it, and they also trade from other accounts.',
    );
    expect(headOf(unsure).tone).toBe('');
    const forced = { ...unsure, unsure: ['forced'] as const, between: { least: '0', most: '1067.261' } };
    expect(verdictWords(forced)).toContain('everything may have been liquidated');
    expect(headOf(forced).lit).toBe('$0 to $1,067.26');
    expect(verdictWords(strange)).toBe('A gain after costs, and more than Bitcoin.');
  });
  // Catches: "closed everything, and then nothing is left" beside a range that begins above the money, and "…, and for 3 more reasons" after a colon.
  it('says of a position that can end alone only that, and how many reasons more there are in a sentence of its own', () => {
    const alone = {
      ...strange,
      verdict: 'unclear' as const,
      unsure: ['forced', 'own_margin', 'funding', 'their_money', 'sub_accounts'] as const,
    };
    expect(verdictWords(alone)).toBe(
      'A gain on known data, but uncertain: a position may have been liquidated on the way, and funding is unknown for part of it. There are 2 more reasons.',
    );
    expect(verdictWords({ ...alone, few: true })).toMatch(
      /become \$1,014\.03 to \$1,067\.26 \(.+ to .+%\)\. That is uncertain: a position may have been liquidated .+\. There are 2 more reasons\.$/,
    );
    const all = { ...alone, between: { least: '0', most: '1067.261' } };
    expect(verdictWords(all)).toContain('everything may have been liquidated on the way, leaving nothing');
  });
  // Catches: a day counted as won because the likely figure was above, though the worst one was below.
  it('counts a beginning only where the gain is sure', () => {
    const starts = [
      { from: 1, left: '1100', least: '1050', gain: true },
      { from: 2, left: '1100', least: '990', gain: false },
      // Above at the worst price too, and something it rests on isn't known.
      { from: 3, left: '1100', least: '1050', gain: false },
    ];
    expect(factsOf({ ...strange, starts })[1]).toMatchObject({
      value: '2 of 3',
      more: 'days ended above $1,000 by what is known, only 1 surely',
      heed: true,
    });
    expect(startsWords({ ...strange, starts })).toEqual(['2 of 3', 'days ended above $1,000 by what is known, only 1 of them surely.']);
  });
  // Catches: "0 of 12 days surely ended above $1,000" and just below it "at worst $1,444.16", a real trader on 30 December.
  it('no worst end above the money stands beside "not surely" without a word why', () => {
    const sure = { from: 1, left: '1100', least: '1050', gain: true },
      open = { ...sure, from: 2, gain: false },
      lost = { ...open, from: 3, least: '990' },
      unsure = { ...strange, verdict: 'unclear' as const, unsure: ['their_money'] as const, starts: [open, open, lost] };
    expect(factsOf(unsure)[1]).toMatchObject({ value: '2 of 3', more: 'days ended above $1,000 by what is known, none surely' });
    expect(startsWords(unsure)).toEqual(['2 of 3', 'days ended above $1,000 by what is known, none of them surely.']);
    expect(startRests(unsure, open)).toBe(' by what is known');
    expect(startRests(unsure, lost)).toBe(' by what is known');
    expect(slowerWords(unsure)).toBe('By delay, at worst by what is known');
    // Also where the answer is sure and only this one day isn't.
    expect(startRests(strange, open)).toBe(' by what is known');
    // The control: where all of it is known, the worst is the worst. Few trades make no price less known.
    for (const known of [strange, { ...strange, few: true, unsure: ['few_trades'] as const }]) {
      expect([startRests(known, sure), startRests(known, lost)]).toEqual(['', '']);
      expect(slowerWords(known)).toBe('By delay, at worst');
      expect(startsWords({ ...known, starts: [sure, lost] })).toEqual(['1 of 2', 'days ended above $1,000.']);
    }
    expect(startsWords({ ...strange, starts: [lost] })).toEqual(['None of 1', 'days ended above $1,000.']);
  });
});

describe('every sentence says what the figure beside it says', () => {
  const at = Date.UTC(2026, 10, 15);
  // Catches: "half your money was gone" beside a loss of eleven percent.
  it('what ended it', () => {
    expect(endedWords(strange)).toBe('');
    const lost = { ...strange, between: { least: '880', most: '899.5' }, stoppedAt: at, mostLoss: '0.1' };
    expect(endedWords(lost)).toBe('Your loss limit of 10% ended it on 15 Nov.');
    // At the better end it never came to that: a real trader, $438.45 to $952.21 with a limit of half.
    expect(endedWords({ ...lost, between: { least: '880', most: '952.21' } })).toBe(
      'Your loss limit of 10% most likely ended it on 15 Nov.',
    );
    expect(endedWords({ ...lost, forcedAt: at, between: { least: '0', most: '0' } })).toMatch(
      /^Everything would have been liquidated on 15 Nov: not enough margin left\./,
    );
  });
  // Catches: "at most $1,000 in each market" for somebody who chose fifty times that.
  it('which limits held them back', () => {
    const held = {
        ...strange,
        trader: { made: '0.5', onYourMoney: '500' },
        began: '1500',
        steps: [{ step: 'limits' as const, amount: '-400' }],
      },
      words = (a: FollowAnswer, size: 'careful' | 'theirs') => reasonsOf(a, { size })?.all[0]?.words;
    expect(words(held, 'careful')).toBe('your own limits (at most $1,000 in each market)');
    expect(words(held, 'theirs')).toBe('the most the exchange lets you hold');
    expect(words({ ...held, stoppedAt: at }, 'theirs')).toBe('your loss limit');
  });
  // Catches: "Your own limits" under the column of an amount that the sentence above it calls the exchange's limit, with one's own switched off (#21492).
  it('the column has the name that the sentence gives it', () => {
    const steps = [{ step: 'limits' as const, amount: '400' }],
      said = (more: Partial<FollowAnswer>, counts: { limited: number; stopped?: number }, size: 'careful' | 'theirs' = 'theirs') => {
        const a = { ...strange, steps, ...more, orders: { ...holder.orders!, ...counts } };
        return [reasonsOf(a, { size })?.all[0]?.words, wayOf(a, { delaySeconds: 10, size }).find((one) => one.key === 'limits')?.name];
      };
    expect(said({}, { limited: 9 })).toEqual(['the most the exchange lets you hold', 'The exchange’s limit']);
    expect(said({}, { limited: 9, stopped: 0 })).toEqual(['the most the exchange lets you hold', 'The exchange’s limit']);
    expect(said({}, { limited: 9, stopped: 3 })).toEqual([
      'the most the exchange lets you hold and your stops',
      'The exchange’s limit and your stops',
    ]);
    expect(said({}, { limited: 0, stopped: 3 })).toEqual(['your stops', 'Your stops']);
    expect(said({ stoppedAt: at }, { limited: 0 })).toEqual(['your loss limit', 'Your loss limit']);
    expect(said({ stoppedAt: at }, { limited: 9 })).toEqual([
      'the most the exchange lets you hold and your loss limit',
      'The exchange’s limit and your loss limit',
    ]);
    expect(said({ stoppedAt: at }, { limited: 9, stopped: 3 })).toEqual([
      'the most the exchange lets you hold, your stops and your loss limit',
      'The exchange’s limit and yours',
    ]);
    // The control: with their own limits on, both say so.
    expect(said({ stoppedAt: at }, { limited: 9, stopped: 3 }, 'careful')).toEqual([
      'your own limits (at most $1,000 in each market, your stops, and your loss limit)',
      'Your own limits',
    ]);
  });
  // Catches: "the exchange's limit" over an amount that somebody's own money held back, because a copy with a stop borrows nothing.
  it('with a stop it is their own money that holds them back, and never called the exchange’s limit', () => {
    const steps = [{ step: 'limits' as const, amount: '400' }],
      how = { delaySeconds: 10, size: 'theirs', stop: '0.1' } as const,
      said = (more: Partial<FollowAnswer>, counts: { limited: number; stopped: number }) => {
        const a = { ...strange, steps, ...more, orders: { ...holder.orders!, ...counts } };
        return [reasonsOf(a, how)?.all[0]?.words, wayOf(a, how).find((one) => one.key === 'limits')?.name];
      };
    expect(said({}, { limited: 9, stopped: 0 })).toEqual(['trading without leverage', 'No leverage']);
    expect(said({}, { limited: 9, stopped: 3 })).toEqual(['trading without leverage and your stops', 'No leverage and your stops']);
    expect(said({ stoppedAt: at }, { limited: 9, stopped: 3 })).toEqual([
      'trading without leverage, your stops and your loss limit',
      'No leverage and your limits',
    ]);
    const ahead = aheadOf({ money: '1000', days: 90, atStart: 'leave', ...how }).find((one) => one.step === 'limits')!;
    expect(ahead.name).toBe('No leverage and your loss limit');
    expect(ahead.why).toMatch(/^No leverage: /);
    expect(`${ahead.name} ${ahead.why}`).not.toContain('exchange');
  });
  it('nor are limits that are off announced while it is read', () => {
    const name = (size: 'careful' | 'theirs') =>
      aheadOf({ money: '1000', days: 90, delaySeconds: 10, atStart: 'leave', size, stop: null }).find((one) => one.step === 'limits')?.name;
    expect([name('careful'), name('theirs')]).toEqual(['Your own limits', 'The exchange’s limit and your loss limit']);
  });
  // Catches: ten seconds blamed for a range that the hour, or money that came and left, made.
  it('why the two ends are apart', () => {
    expect(apartWords(terms, strange)).toContain('or an hour');
    expect(apartWords(terms, strange)).not.toMatch(/10 seconds|both possible sizes/);
    expect(apartWords(terms, { guessed: 3, unsure: [] })).toContain('both possible sizes of 3 positions');
    expect(apartWords(terms, { guessed: 0, unsure: ['funding'] })).toContain('hours without data');
  });
});

// Catches: the gain alone on the page, without what speaks against it.
it('Bitcoin, other beginnings, the deepest fall and luck stand beside every answer', () => {
  expect(factsOf(scalper)).toEqual([
    { name: 'In Bitcoin return', value: '$1,287.19', more: 'buy and hold', heed: true },
    { name: 'Other start dates', value: '0 of 12', more: 'days ended above $1,000', heed: true },
    { name: 'Max drawdown', value: '−17.6%', more: 'from your highest point' },
    expect.objectContaining({ name: 'Closed trades', heed: false }),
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

// Catches: "nobody can say" about somebody nobody can follow at all, one that looks like a fault, or one without a reason and a next step.
it('"you can’t follow them" and "nobody can say" are whole answers with their reason', () => {
  expect(machine.verdict).toBe('cannot');
  expect(headOf(machine)).toMatchObject({ lit: 'This trader can’t be copied', ends: '.', tone: '' });
  expect(headOf({ ...machine, cannot: 'not_here' })).toMatchObject({ lit: 'This trader can’t be copied' });
  // An empty address of somebody who trades from another one.
  const elsewhere = [{ address: `0x${'c'.repeat(40)}`, lastTradeAt: 1 }];
  expect(headOf({ ...machine, cannot: 'no_trades', elsewhere })).toMatchObject({ lit: 'They trade from another account', ends: '.' });
  expect(elsewhereWords({ elsewhere }).join(' ')).toMatch(/links this account to the same trader/);
  expect(elsewhereWords({ elsewhere: [...elsewhere, ...elsewhere] }).join(' ')).toMatch(/links these accounts to the same trader/);
  // Not knowing is another answer.
  expect(headOf({ ...machine, cannot: 'no_worth' })).toMatchObject({ lit: 'Result unknown', tone: '' });
  const [why, next] = cannotWords(machine.cannot);
  expect(why).not.toBe('');
  expect(next).not.toBe('');
  expect(`${why} ${next}`).not.toMatch(/error|failed|went wrong|try again/i);
  expect(wayOf(machine, terms)).toEqual([]);
  expect(factsOf(machine)).toEqual([]);
});

// Catches: "0 trades, last one none" beside "they trade so often that nobody tells of it any more".
it('says no figure about a trader of whom nothing is told any more', () => {
  const none = { from: 0, madeSince: 0, trades: 0, markets: 0, lastTradeAt: null, trader: { made: null, onYourMoney: null } };
  expect(knownOf(none, 'too_little_known', 1)).toEqual([]);
  expect(knownOf(none, 'no_trades', 1).map((one) => one.value)).toEqual(['Unknown', '0', '0', 'None']);
  expect(knownOf({ ...none, trades: 9 }, 'too_little_known', 1)).toHaveLength(4);
});

// Catches: "unknown" about a trader whose record the exchange has for all of the time, and a figure without the time it is about.
it('says since when they made it where only their newest trades are told of', () => {
  const [from, madeSince] = [Date.UTC(2026, 11, 30), Date.UTC(2026, 9, 1)],
    some = { from, madeSince, trades: 9, markets: 1, lastTradeAt: from, trader: { made: '-0.1148', onYourMoney: '-114.8' } };
  expect(knownOf(some, 'too_little_known', from)[0]).toEqual({
    name: 'Trader return',
    value: '−11.5%',
    more: '−$114.80 on your money, since 1 Oct 2026',
  });
});

// Catches: a trader's own loss of 3.576% told as "−3.5%", or its $35.766 as "$35.76", in any of the places that tell it.
it('a loss of their own is never told smaller than it was, and a gain never larger', () => {
  const at = Date.UTC(2026, 11, 30),
    lost = { made: '-0.035766333667803526', onYourMoney: '-35.766333667803526' },
    won = { made: '0.035766333667803526', onYourMoney: '35.766333667803526' },
    known = (trader: typeof lost) =>
      knownOf({ from: at, madeSince: at, trades: 9, markets: 1, lastTradeAt: at, trader }, 'missing_trades', at)[0],
    way = (trader: typeof lost) => wayOf({ ...holder, trader, began: add(holder.money, trader.onYourMoney) }, terms)[0]!.says;
  expect(known(lost)).toMatchObject({ value: '−3.6%', more: '−$35.77 on your money' });
  expect(theirsWords(lost)).toBe('The trader lost 3.6%, or $35.77 on your money.');
  expect(way(lost)).toBe('−$35.77');
  expect(known(won)).toMatchObject({ value: '+3.5%', more: '+$35.76 on your money' });
  expect(theirsWords(won)).toBe('The trader made 3.5%, or $35.76 on your money.');
  expect(way(won)).toBe('+$35.76');
  // What came out even, or is a whole figure, stays what it is.
  expect(known({ made: '0', onYourMoney: '0' })).toMatchObject({ value: '0%', more: '$0 on your money' });
  expect(known({ made: '-0.42', onYourMoney: '-420' })).toMatchObject({ value: '−42%', more: '−$420 on your money' });
});

// Catches: green under an answer that isn't sure, whatever the reason and wherever the figure stands.
it('nothing is green under an answer that nobody can be sure of', () => {
  const unsure: FollowAnswer = { ...holder, verdict: 'unclear', unsure: ['their_money'], began: '1500', inBitcoin: '1300' },
    tones = (a: FollowAnswer) => wayOf(a, terms).map((one) => one.tone);
  expect(tones(unsure)).not.toContain('up');
  expect(toneIn(unsure, '20')).toBe('');
  // What is lost stays red, and the control: with a sure gain the same figures are green.
  expect(tones(unsure)).toContain('down');
  expect(tones({ ...unsure, verdict: 'more', unsure: [] })).toContain('up');
  expect([toneIn(holder, '20'), toneIn(holder, '20', false), toneIn(holder, '-20')]).toEqual(['up', '', 'down']);
});

// Catches: two amounts under one name.
it('the fee that was paid and what it changed have two names', () => {
  const names = wayOf(holder, terms).map((one) => one.name);
  expect(names).toContain('Effect of INTAFACED’s fee');
  expect(names).not.toContain('Paid to INTAFACED');
});

// Catches: a wait that says nothing, and an early figure without whose it is.
it('while it is read it says what is read, and what is certain already', () => {
  const { answer: _, ...look } = EXAMPLES.holder,
    reading = (percent: number, before = 0) =>
      lookOf({ ...look, answer: null, state: 'reading', readAt: null, progress: { percent, before, words: '', lately: null } }).state;
  expect(reading(0, 3)).toMatchObject({ at: 'waits', before: 3 });
  expect(reading(5)).toMatchObject({ at: 'trades', soFar: null });
  expect(reading(62)).toMatchObject({ at: 'prices', percent: 62 });
});

// Catches: "That took 7 trades" and "All of that is theirs" about a result that was just said to be missing, or that goes back further than those trades.
it('says their trades on their own where their result is unknown or is about another time', () => {
  const [from, now] = [Date.UTC(2026, 9, 1), Date.UTC(2026, 11, 30, 15)],
    lastTradeAt = now - 5 * 3_600_000,
    some = { from, madeSince: from, trades: 7, markets: 2, lastTradeAt, trader: { made: null, onYourMoney: null } },
    lost = { made: '-0.1148', onYourMoney: '-114.8' };
  expect(certainWords(some, now)).toBe(
    'They made 7 trades on 2 markets since 1 Oct 2026, the last one 5 hours ago. The trader’s own PnL isn’t in the exchange’s record.',
  );
  expect(certainWords({ ...some, trades: 1, markets: 1, lastTradeAt: null }, now)).toMatch(
    /^They made 1 trade on 1 market since 1 Oct 2026\. /,
  );
  expect(certainWords({ ...some, trader: lost }, now)).toBe(
    'The trader lost 11.5%, or $114.80 on your money. Trader’s own trades: 7 trades on 2 markets since 1 Oct 2026, the last one 5 hours ago.',
  );
  expect(certainWords({ ...some, from: Date.UTC(2026, 11, 25), trader: lost }, now)).toBe(
    'The trader lost 11.5%, or $114.80 on your money. PnL counts from 1 Oct 2026. The exchange lists only their newest trades: 7 trades on 2 markets since 25 Dec 2026, the last one 5 hours ago.',
  );
  expect(certainWords({ ...some, trades: 0, markets: 0, lastTradeAt: null }, now)).toBe('No known trades in this period.');
});

// Catches: "it usually takes 3 to 10 minutes" in an hour in which the last ones took twenty, or when nobody knows.
it('says how long the last ones took, and no time where nobody knows it', () => {
  const words = (ms: number, before: number, lately: [looks: number, least: number, most: number] | null) =>
    tookWords(ms, { before, lately: lately && { looks: lately[0], least: lately[1], most: lately[2] } }).trim();
  expect(words(0, 0, null)).toBe('');
  expect(words(0, 3, null)).toBe('Traders load one at a time.');
  expect(words(60_000, 0, [5, 130, 1_190])).toBe('The last 5 took 2 to 20 minutes each.');
  expect(words(1_191_000, 0, [5, 130, 1_190])).toBe('The last 5 took 2 to 20 minutes each. This one is taking longer.');
  // Whoever stands behind others waits for them as well, so nobody says that theirs takes longer.
  expect(words(1_191_000, 2, [2, 20, 200])).toBe('Traders load one at a time. The last 2 took up to 4 minutes each.');
  expect(words(0, 0, [1, 250, 251])).toBe('The last one took about 4 minutes.');
  expect(words(0, 0, [2, 120, 120])).toBe('The last 2 took 2 minutes each.');
  expect(words(0, 0, [3, 4, 50])).toBe('The last 3 took less than a minute each.');
});

// Catches: a mistyped address that is sent off, or a refusal that doesn't say what is wrong with it.
it('says what is wrong with what somebody pasted', () => {
  expect(wrongWords('')).toMatch(/^Paste/);
  expect(wrongWords(`0x${'a'.repeat(38)}`)).toBe('2 characters missing. An address has 40 after the 0x.');
  expect(wrongWords(`0x${'a'.repeat(41)}`)).toBe('1 character too long. An address has 40 after the 0x.');
  // Catches: one letter too many cut off without a word, and another trader read in their place.
  for (const letter of ['a', 'g', 'z']) expect(addressIn(`0x${'1'.repeat(40)}${letter}`), letter).toBeNull();
  expect(addressIn(`(0x${'1'.repeat(40)})`)).toBe(`0x${'1'.repeat(40)}`);
  expect(wrongWords('vitalik.eth')).toMatch(/^Names/);
  expect(wrongWords(`0x${'g'.repeat(40)}`)).toMatch(/digits/);
});

// Catches: whom somebody looks at going out with the answer they pass on.
it('passes on the answer without the address', () => {
  expect(toldWords(holder)).toContain('$1,026.29');
  expect(toldWords(holder)).not.toMatch(/0x/);
});

// Catches: on a laptop the longest line about a random trader runs out of the narrow list and its amount is cut off, as it did (#23106).
it('lets a long line about a random trader take another line, so that its amount stays whole', () => {
  const css = readFileSync(path.join(import.meta.dirname, 'follow.css'), 'utf8'),
    both = /& \.fo-both \{([^{}]*)/.exec(css)?.[1];
  expect(both).toMatch(/white-space: normal;/);
  expect(both).toMatch(/min-width: 0;/);
});
