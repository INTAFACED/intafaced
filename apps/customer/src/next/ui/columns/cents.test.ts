/** The headline of Activity, its parts and its days are one sum, to the cent. TEST figures. */
import { expect, test } from 'vitest';
import { add } from '../../base/dec.ts';
import { centsTo } from './cents.ts';
import { groupedCents, knownSubtotal, madeIn, partsIn, rowsIn, withRest } from './cents-of.ts';

const day = (closed: string, funding: string, fees: string, cents: string) => ({ closed, funding, fees, cents });
const written = (all: readonly string[]) => add('0', ...all.map((one) => one.replace('−', '-').replace(/[$,+]/g, '')));

// Catches: +$1,207.25 over days that came to $1,207.26, and parts beside it that came to neither (a walk on the beta, 25 Dec 2026).
test('what days made is their sum as they are written, and so are its parts', () => {
  const all = madeIn([day('998.124', '-7.753', '-380.004', '610.37'), day('1000.004', '-8.004', '-395.114', '596.89')]);
  expect(all.made).toBe('1207.26');
  expect(written(partsIn(all))).toBe('1207.26');
});
// Catches: a small known debit vanishing into the rounding of an incomplete day.
test('keeps the sign of small known amounts and distinguishes offsetting parts from no evidence', () => {
  expect(knownSubtotal(madeIn([day('0', '0', '-0.0045', '0')]))).toBe('-0.0045');
  expect(knownSubtotal(madeIn([day('1', '-0.5', '-0.5', '0')]))).toBe('0');
  expect(knownSubtotal(madeIn([day('0', '0', '0', '0')]))).toBeNull();
});
test('a cent that is left over goes to no part that is nothing, up or down', () => {
  expect(centsTo(['10.004', '0', '-3'], '7.01')).toEqual(['10.01', '0', '-3']);
  expect(centsTo(['10.004', '0', '-3.004'], '6.99')).toEqual(['10', '0', '-3.01']);
  expect(centsTo(['0', '0', '0'], '0')).toEqual(['0', '0', '0']);
});
test('a fee under a dime is told as it is, and not as none', () => {
  expect(partsIn(madeIn([day('0', '0', '-0.0045', '0')]))[2]).toBe('−$0.0045');
});
// Catches: parts that stopped short of the figure as soon as one of them was under a dime.
test('beside a small fee the other parts still come to the figure, over a thousand dollars too', () => {
  expect(partsIn(madeIn([day('1672.826', '-26.793', '-0.0045', '1646.03')]))).toEqual(['+$1,672.82', '−$26.79', '−$0.0045']);
});
// Catches: a known subtotal of +$1,036.91 over parts that come to $1,036.92, and another amount for funding in Search than in Activity (#23793).
test('the parts of a known subtotal come to it, with the coins that were sold apart or not', () => {
  const sums = madeIn([{ ...day('1674.052', '-26.792', '-610.346', '0'), sold: '1.226' }]),
    [both, ...costs] = partsIn(sums, 1),
    [closed, sold, ...rest] = rowsIn(sums, 1);
  expect(written([both!, ...costs])).toBe('1036.91');
  expect(written([closed!, sold!])).toBe(written([both!]));
  expect(rest).toEqual(costs);
  // a subtotal under a dime has more digits than cents, and so have its parts
  const tiny = madeIn([day('5.0123', '-5', '0', '0')]);
  expect(knownSubtotal(tiny)).toBe('0.0123');
  expect(written(partsIn(tiny, 1))).toBe('0.0123');
});
// Catches: "Made by" came to −$113.92 under a headline of −$119.00, because what is still open and some fees had no line.
test('a list of what made it comes to the figure above it, with one line for what no other line holds', () => {
  const more = withRest(['-203.104', '89.184'], '-119', '-119.0004');
  expect(more).toEqual({ lines: ['-203.1', '89.18'], rest: '-5.08' });
  expect(add(more.rest!, ...more.lines)).toBe('-119');
  // only the roundings differ: they go into the lines
  const { lines, rest } = withRest(['-203.104', '84.238', '-0.14'], '-119', '-119.006');
  expect([rest, add('0', ...lines)]).toEqual([null, '-119']);
  // a fee of five cents is no rounding, however many days there are, and a trade of $10.00 stays one
  expect(withRest(['10'], '9.95', '9.95')).toEqual({ lines: ['10'], rest: '-0.05' });
  // more than the lines can take in single cents stands by itself
  expect(withRest(['10', '0'], '10.03', '10')).toEqual({ lines: ['10', '0'], rest: '0.03' });
});

// A lone trade on a market keeps the amount on its receipt, while the groups still add up to the headline.
test('Made by preserves a single trade beside a group with a rounding remainder', () => {
  const btc = { sum: '-10.304998', all: [1] };
  const eth = { sum: '-169.623247', all: [1, 2, 3, 4] };
  expect(groupedCents([btc, eth], '-179.93', '-179.928245')).toEqual({ lines: ['-10.3', '-169.63'], rest: null });
  expect(groupedCents([eth, btc], '-179.93', '-179.928245')).toEqual({ lines: ['-169.63', '-10.3'], rest: null });
  expect(groupedCents([btc, eth], '-180', '-180').rest).toBe('-0.08');
});
