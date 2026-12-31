/** The words and figures of "Test an idea". */
import { expect, it } from 'vitest';
import { add, round, sub } from '../../base/dec.ts';
import type { LabCheck, LabIdea, LabRates, LabResult, LabTest, LabVerdict } from '../../plug/lab.ts';
import {
  answerOf,
  askedOf,
  chartIn,
  coinIn,
  costRows,
  costsOf,
  ideasSaid,
  KEPT,
  lineTone,
  newDaysWords,
  offerIn,
  onCoin,
  openWords,
  resultTone,
  startWords,
  toldWords,
  twinsOf,
  uncheckedWords,
  waitWords,
  whyWords,
  worstWords,
} from './words.ts';

const partial = <T>(some: Partial<T>): T => some as T;
const RATES: LabRates = { fee: '4.5', app: '2.5', spread: '0.5', slips: '1', lateMs: 1000 };
type Money = Pick<LabResult, 'gross' | 'net' | 'costs'>;
const amountsOf = (gross: string, costs: LabResult['costs']): Money => ({
  gross,
  costs,
  net: sub(gross, add('0', ...Object.values(costs))),
});

// Catches: cost lines rounded one by one, that come to $16.30 where the page says $16.29 (seen in the picture of 30 December).
it('writes the costs in the cents that lie between the first line and the last', () => {
  const real = amountsOf('2.99017', {
      fee: '7.197359121315764184',
      app: '3.998532845175424556',
      spread: '0.39985892275',
      slips: '1.599435691',
      late: '1.502338866298812104',
      funding: '1.597315541191669',
    }),
    paidToThem = amountsOf('0.005', { fee: '1.005', app: '0', spread: '0.335', slips: '0.335', late: '0', funding: '-2.345' });
  for (const r of [real, paidToThem]) {
    const rows = costRows(r as LabResult, RATES),
      between = sub(round(r.net, 2, 'half-up'), round(r.gross, 2, 'half-up'));
    expect(add('0', ...rows.map((one) => one.says))).toBe(between);
    expect(add(costsOf(r), between)).toBe('0');
    // The bars keep the exact amounts, and no line is written further than a cent from its own.
    expect(add(r.gross, ...rows.map((one) => one.adds))).toBe(r.net);
  }
  const rows = costRows(paidToThem as LabResult, RATES);
  expect(rows.find((one) => one.key === 'late')?.says).toBe('0');
  expect(rows.find((one) => one.key === 'funding')?.says.startsWith('2.3')).toBe(true);
});

// Catches: "lost $267 … lost $239 before any cost, and costs took another $29": each amount rounded on its own (#20374, three answers seen on the beta).
it('writes amounts in one answer that come to each other', () => {
  const said = (gross: string, net: string): string => {
      const r = { gross, net, start: '1000', trades: 40, trust: null };
      return `${answerOf(r)[1]}. ${whyWords(r)}`;
    },
    cents = (words: string): bigint[] =>
      [...words.matchAll(/\$([\d,]+)(?:\.(\d\d))?/g)].map(([, whole, part = '00']) => BigInt(whole!.replaceAll(',', '') + part));
  expect(said('-238.72', '-267.22')).toBe('lost $267.22. It lost $238.72 before any cost, and costs took another $28.50.');
  expect(said('40.47', '-174.27')).toBe('lost $174.27. The idea itself made $40.47. Costs took $214.74.');
  expect(said('104.4', '10.6')).toBe('made $10.60. Costs took $93.80 of the $104.40 it made.');
  // Whole dollars stay wherever they are right, and a small amount is never lost in them.
  expect(said('-238.2', '-267.3')).toBe('lost $267. It lost $238 before any cost, and costs took another $29.');
  expect(said('5207.1', '5203.9')).toBe('made $5,203.90. Costs took $3.20 of the $5,207.10 it made.');
  expect(said('15.3', '0.001')).toBe('made nothing. Costs took $15 of the $15 it made.');
  // Every distance to the next dollar and to the next cent, on both sides of nothing and of the ten dollars where cents begin.
  let seen = 0;
  for (let g = -30_000; g <= 30_000; g += 1_237)
    for (let cost = 5; cost <= 45_000; cost += 1_373) {
      const at = (n: number): string =>
          `${n < 0 ? '-' : ''}${Math.floor(Math.abs(n) / 1000)}.${String(Math.abs(n) % 1000).padStart(3, '0')}`,
        words = said(at(g), at(g - cost)),
        [left = 0n, ...rest] = cents(words.replace('nothing', '$0')),
        [made, took] = words.includes(' of the $') ? [rest[1]!, rest[0]!] : [rest[0]!, rest[1]!];
      expect((words.includes('It lost') ? -made : made) - took, `${at(g)} − ${at(cost)}: ${words}`).toBe(
        words.startsWith('lost') ? -left : left,
      );
      seen++;
    }
  expect(seen).toBeGreaterThan(1_000);
});

// Catches: "After costs this would have made $132" in green over 13 trades, with the doubt only in the line below it.
it('begins with the doubt wherever the lab isn’t sure of a gain, and only a sure gain is green', () => {
  const known = { name: 'enough_trades', state: 'good', says: '' } as const,
    funding = { name: 'funding', state: 'not_known', says: 'For 12 hours the exchange does not say what holding cost.' } as const,
    of = (verdict: LabVerdict, checks: readonly LabCheck[], trades = 30, net = '90') => ({
      gross: '100',
      net,
      start: '1000',
      trades,
      trust: { verdict, says: '', checks, luckIn100: null, realCosts: true },
    });
  const headline = (r: ReturnType<typeof of>): string => answerOf(r).join(' ');
  // Thirty trades with every cost known keep their colour, and so does a loss, however few its trades are.
  const sure = of('nothing_against_it', [known]),
    loss = of('lost_money', [known], 14, '-90');
  expect([resultTone(sure), openWords(sure), headline(sure)]).toEqual(['up', null, 'After costs this would have made $90 on $1,000.']);
  expect([resultTone(loss), headline(loss)]).toEqual(['down', 'After costs this would have lost $90 of $1,000.']);

  const few = of('too_little', [known], 14);
  expect(headline(few)).toBe('Too few trades to tell: it would have made $90 on $1,000 after costs.');
  expect([resultTone(few), openWords(few)]).toEqual(['', 'Only 14 trades: too few to tell skill from luck.']);
  for (const [verdict, begins] of [
    ['maybe_luck', 'It may be plain luck: it would have made'],
    ['fragile', 'It falls apart easily: it would have made'],
    ['failed_held_back', 'It failed its final check: it would have made'],
    ['not_known', 'Nobody can say yet: it would have made'],
    ['broken', 'This can’t be trusted: it would have made'],
  ] as const) {
    const one = of(verdict, [known]);
    expect([resultTone(one), headline(one).startsWith(begins)], verdict).toEqual(['', true]);
    expect([lineTone('9', verdict), lineTone('-9', verdict)], verdict).toEqual(['', 'down']);
  }
  expect([lineTone('9', 'too_little'), lineTone('9', null), lineTone('9', 'nothing_against_it')]).toEqual(['', '', 'up']);

  // A cost that nobody knows: the amount isn't the last word, neither for a gain nor for a loss.
  for (const one of [of('not_known', [known, funding]), of('nothing_against_it', [funding]), of('lost_money', [funding], 14, '-90')]) {
    expect(resultTone(one)).toBe('');
    expect(openWords(one)).toContain('does not say what holding cost');
    expect(headline(one).toLowerCase()).toContain('after the costs we know');
  }
  expect(headline(of('nothing_against_it', [funding]))).toMatch(/^A cost is missing: /);
});

// Catches: a gain whose final check is lost that reads like one that still has it, in its headline, its colour, its copied text or its list.
it('says that no final check is left wherever the result stands', () => {
  const says = 'You tested another idea on the days that were set aside for this one.',
    of = (verdict: LabVerdict) =>
      partial<LabResult>({
        gross: '100',
        net: '90',
        start: '1000',
        trades: 30,
        held: '5',
        skipped: { count: 0, why: null },
        list: [],
        trust: { verdict, says: '', checks: [{ name: 'unseen_days', state: 'not_known', says }], luckIn100: 1, realCosts: true },
      }),
    told = (r: LabResult) => toldWords(partial<LabTest>({ name: 'x', apart: [], from: 0, until: 1, madeUp: false }), r, 'BTC');
  expect(answerOf(of('not_known')).join(' ')).toBe('It has no final check: it would have made $90 on $1,000 after costs.');
  expect([resultTone(of('not_known')), openWords(of('not_known')), lineTone('9', 'not_known')]).toEqual(['', says, '']);
  // Where something else is held against it, that comes first, and this is said beside it. Never twice.
  for (const verdict of ['not_known', 'maybe_luck', 'fragile', 'too_little'] as const)
    expect(told(of(verdict)).split(says), verdict).toHaveLength(2);
  expect(uncheckedWords(of('maybe_luck'))).toBe(says);
  expect(KEPT.spoiled).toBe('Final check lost');
});

// Catches: a final check opened on days that another idea waits for too, without its name.
it('names who else waits for the same days', () => {
  const idea = (id: string, from: number, until: number, state: LabIdea['kept']['state'] = 'closed', coin = 'BTC') =>
      partial<LabIdea>({ id, name: id, coin, kept: { from, until, state, openedAt: null } }),
    mine = idea('mine', 10, 20),
    all = [
      mine,
      idea('same', 10, 20),
      idea('part', 19, 30),
      idea('after', 20, 30),
      idea('used', 10, 20, 'opened'),
      idea('eth', 10, 20, 'closed', 'ETH'),
    ];
  expect(twinsOf(mine, all).map(({ id }) => id)).toEqual(['same', 'part']);
  expect([ideasSaid(['a']), ideasSaid(['a', 'b']), ideasSaid(['a', 'b', 'c']), ideasSaid(['a', 'b', 'c', 'd'])]).toEqual([
    '“a”',
    '“a” and “b”',
    '“a”, “b” and “c”',
    '“a”, “b” and 2 more',
  ]);
});

// Catches: a wait that says "nearly done" for minutes, or that promises less than the lab does.
it('says how long a wait usually is and never counts down', () => {
  expect(waitWords(266, 0)).toBe('usually takes 1 to 8 minutes.');
  expect(waitWords(266, 470)).toBe('usually takes 1 to 8 minutes.');
  expect(waitWords(266, 500)).toBe('usually takes 1 to 8 minutes. This one takes longer.');
  expect(waitWords(20, 10)).toBe('usually takes up to a minute.');
  expect(waitWords(null, 900)).toBe('usually takes a few minutes.');
});

// Catches: a press that takes up the lab's own proposal and leaves two lengths of candle in the sentence, which the lab then asks about again.
it('finds what the lab proposes, and the words it takes the place of', () => {
  expect(offerIn('That coin is too young for this. Say "on the 4 hour chart" instead.')).toBe('on the 4 hour chart');
  expect(offerIn('"near" is a word too. If you mean the coin, write $NEAR.')).toBe('$NEAR');
  expect(offerIn('How much money goes into each trade?')).toBeNull();
  expect(chartIn('Buy ZZZ on the daily chart when it falls 5%')).toBe('on the daily chart');
  expect(chartIn('Buy ZZZ when it falls 5% in a day')).toBeNull();
});

// Catches: the id "S" of pasted code taken for the coin S, so that the market was never sent and the lab asked for it without end (#20371).
it('reads a coin from words, and never from code', () => {
  const coins = ['BTC', 'S', 'SOL'],
    code = '//@version=5\nstrategy("Cross", overlay=true)\nSOL = 1\nstrategy.exit("S", "L", stop=strategy.position_avg_price * 0.95)';
  expect(coinIn(code, coins)).toBeNull();
  expect(coinIn('Buy S when it falls 5% in a day', coins)).toBe('S');
  expect(coinIn('Buy bitcoin when it falls 5% in a day', coins)).toBe('BTC');
  expect(coinIn('Buy kPEPE when it falls 5% in a day', [...coins, 'kPEPE'])).toBe('kPEPE');
});

// Catches: "Buy BTC …" over a result, or over an idea that trades, that is really about ETH (seen on the walk of 31 December).
it('says the coin beside words that name another one or none', () => {
  expect(onCoin('Buy BTC when it falls 5% in a day', 'ETH')).toBe(' on ETH');
  expect(onCoin('Buy when it falls near the low', 'NEAR')).toBe(' on NEAR');
  expect(onCoin('Buy BTC when it falls 5% in a day', 'BTC')).toBe('');
  expect(onCoin('buy ethereum when it falls 5% in a day', 'ETH')).toBe('');
  expect(onCoin('Buy kPEPE when it falls 5% in a day', 'kPEPE')).toBe('');
});

// Catches: a late start, a worst day or a check on new days that reads better than what the test holds.
it('answers what somebody asks who trusts no test', () => {
  const DAY = 86_400_000,
    from = Date.UTC(2026, 0, 1),
    test = { from, until: from + 140 * DAY, kind: 'try' } as const,
    kept = { state: 'closed', from: test.until, until: test.until + 30 * DAY } as const,
    r = partial<LabResult>({
      start: '1000',
      end: '1300',
      net: '300',
      gross: '350',
      held: '-40',
      trades: 40,
      fallPercent: '6.04',
      trust: { verdict: 'maybe_luck', says: '', checks: [], luckIn100: 12, realCosts: true },
      hurts: {
        underMs: 13 * DAY,
        stillUnder: false,
        stop: null,
        jump: null,
        shuffled: null,
        day: { at: from + 6 * DAY, usd: '31.2', percent: '3.12' },
      },
      starts: { days: 30, endLater: '970', all: 111, up: 60, down: 41, worst: { day: from + 2 * DAY, percent: '-8.31' } },
    }),
    asked = Object.fromEntries(askedOf(test, r, 'Bitcoin', kept, null));
  expect(Object.keys(asked)).toEqual(['Only luck?', 'Just holding?', 'Another start?', 'The worst day?', 'On new days?']);
  expect(asked['Another start?']).toBe(
    'Begun 30 days later, the same $1,000 would have ended at $970, not $1,300. Of 111 days to begin on, 60 had made money 30 days after, 41 had lost, 10 had done neither. The worst, 3 Jan 2026, had lost 8.3%. They overlap: together they are only 4 separate months.',
  );
  expect(asked['The worst day?']).toBe(
    'On 7 Jan 2026 it was down $31, or 3.1%, in one day. From its highest point it fell 6.0%. The longest way back took 13 days.',
  );
  expect(asked['On new days?']).toContain('Nobody knows yet.');
  // Two ends that read the same are never set against each other: "$1,025, not $1,025" (#21282). A dollar apart they are.
  const ends = (endLater: string, end: string): string =>
    startWords({ ...r, end, starts: { days: 30, endLater, all: 111, up: 60, down: 41, worst: null } }, test).split('. Of ')[0]!;
  expect(ends('1025', '1025')).toBe('Begun 30 days later, the same $1,000 would also have ended at $1,025');
  expect(ends('1025.31', '1024.72')).toBe('Begun 30 days later, the same $1,000 would also have ended at $1,025');
  expect(ends('9.999', '10')).toBe('Begun 30 days later, the same $1,000 would also have ended at $10');
  expect(ends('1024.49', '1025')).toBe('Begun 30 days later, the same $1,000 would have ended at $1,024, not $1,025');
  // A test of forty days shows no other start, and one from before the lab looked at days names none.
  expect(startWords({ ...r, starts: null }, { from, until: from + 41 * DAY })).toBe('Nobody can tell from only 41 days.');
  expect(startWords({ ...r, starts: 'old' }, test)).toBe('This test was made before the lab looked at that. Test it again to see.');
  expect(worstWords({ ...r, hurts: { ...r.hurts!, day: null } })).toMatch(/^From its highest point/);
  // Used, and it lost there.
  expect(newDaysWords(r, { ...kept, state: 'opened' }, { netPercent: '-2.4' })).toContain('it lost 2.4%');
});
