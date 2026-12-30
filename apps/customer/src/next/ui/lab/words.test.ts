/** The words and figures of "Test an idea". */
import { expect, it } from 'vitest';
import { add, round, sub } from '../../base/dec.ts';
import type { LabRates, LabResult } from '../../plug/lab.ts';
import { chartIn, coinIn, costRows, costsOf, offerIn } from './words.ts';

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
