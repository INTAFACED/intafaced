/** The words and figures of "Test an idea". */
import { expect, it } from 'vitest';
import { add, round, sub } from '../../base/dec.ts';
import type { LabCheck, LabRates, LabResult, LabVerdict } from '../../plug/lab.ts';
import { answerOf, chartIn, coinIn, costRows, costsOf, lineTone, offerIn, openWords, resultTone, waitWords, whyWords } from './words.ts';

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

// Catches: a green "made $90" over 14 trades, or one without what holding cost, which somebody takes for money the idea earns.
it('has no colour and no praise where the lab isn’t sure, and gives the reason first', () => {
  const known = { name: 'enough_trades', state: 'good', says: '' } as const,
    funding = { name: 'funding', state: 'not_known', says: 'For 12 hours the exchange does not say what holding cost.' } as const,
    of = (verdict: LabVerdict, checks: readonly LabCheck[], trades = 30, net = '90') => ({
      gross: '100',
      net,
      start: '1000',
      trades,
      trust: { verdict, says: '', checks, luckIn100: null, realCosts: true },
    });
  // Thirty trades with every cost known keep their colour, and so does a loss.
  const sure = of('nothing_against_it', [known]);
  expect([resultTone(sure), openWords(sure), answerOf(sure)[0]]).toEqual(['up', null, 'After costs this would have']);
  expect(resultTone(of('lost_money', [known], 14, '-90'))).toBe('down');

  const few = of('too_little', [known], 14);
  expect([resultTone(few), openWords(few)]).toEqual(['', 'Too few trades to say anything: only 14.']);
  expect([lineTone('9', 'too_little'), lineTone('9', 'not_known'), lineTone('9', 'nothing_against_it')]).toEqual(['', '', 'up']);
  for (const one of [of('not_known', [known, funding]), of('maybe_luck', [funding]), of('lost_money', [funding], 14, '-90')]) {
    expect(resultTone(one)).toBe('');
    expect(openWords(one)).toContain('does not say what holding cost');
    expect(answerOf(one)[0]).toBe('After the costs we know this would have');
  }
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
});
