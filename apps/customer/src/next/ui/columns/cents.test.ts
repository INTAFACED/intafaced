/** The headline of Activity, its parts and its days are one sum, to the cent. TEST figures. */
import { expect, test } from 'vitest';
import { add } from '../../base/dec.ts';
import { centsTo, madeIn, partsIn } from './cents.ts';

const day = (closed: string, funding: string, fees: string, cents: string) => ({ closed, funding, fees, cents });
const written = (all: readonly string[]) => add('0', ...all.map((one) => one.replace('−', '-').replace(/[$,+]/g, '')));

// Catches: +$1,207.25 over days that came to $1,207.26, and parts beside it that came to neither (a walk on the beta, 25 Dec 2026).
test('what days made is their sum as they are written, and so are its parts', () => {
  const all = madeIn([day('998.124', '-7.753', '-380.004', '610.37'), day('1000.004', '-8.004', '-395.114', '596.89')]);
  expect(all.made).toBe('1207.26');
  expect(written(partsIn(all))).toBe('1207.26');
});
test('a cent that is left over goes to no part that is nothing, up or down', () => {
  expect(centsTo(['10.004', '0', '-3'], '7.01')).toEqual(['10.01', '0', '-3']);
  expect(centsTo(['10.004', '0', '-3.004'], '6.99')).toEqual(['10', '0', '-3.01']);
  expect(centsTo(['0', '0', '0'], '0')).toEqual(['0', '0', '0']);
});
test('a fee under a dime is told as it is, and not as none', () => {
  expect(partsIn(madeIn([day('0', '0', '-0.0045', '0')]))[2]).toBe('−$0.0045');
});
