/** Cents have one home, so a mistake there stands on every screen at once: this is the strictest test of a figure we have. TEST figures. */
import { expect, it } from 'vitest';
import {
  CENT,
  eachAt,
  centsDown,
  centsNear,
  centsTo,
  centsUp,
  hundredths,
  nearest,
  noBetter,
  noLess,
  percentOf,
  sharedCents,
  usd,
} from './cents.ts';
import type { Part } from './cents.ts';
import { add, cmp, fromAtoms, isZero, sub, toAtoms } from './dec.ts';

/** The same random amounts on every run: small and huge, on both sides of nothing, many of them on a cent, on half a cent or a hair beside it. */
function amounts(many: number, start: number): bigint[] {
  let seed = start;
  const next = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below,
    near = [0n, 1n, -1n, CENT / 2n, CENT / 2n - 1n, CENT / 2n + 1n, CENT - 1n];
  return Array.from({ length: many }, () => {
    const cents = BigInt(next(9) ? next(1_000_000) : next(2_000_000_000)) * (next(7) ? 1n : 10n ** 12n),
      rest = next(3) ? near[next(near.length)]! : BigInt(next(2_000_000_000)) * 5_000_000n;
    return (cents * (next(5) ? CENT : 0n) + rest) * (next(2) ? 1n : -1n);
  });
}

it.each([
  // amount, what is got, what it costs, what was booked
  ['0', '0', '0', '0'],
  ['1', '1', '1', '1'],
  ['1.01', '1.01', '1.01', '1.01'],
  ['1.000000000000000001', '1', '1.01', '1'],
  ['1.004999999999999999', '1', '1.01', '1'],
  ['1.005', '1', '1.01', '1.01'],
  ['1.009999999999999999', '1', '1.01', '1.01'],
  ['0.004', '0', '0.01', '0'],
  ['-0.004', '-0.01', '0', '0'],
  ['-0.005', '-0.01', '0', '-0.01'],
  ['-1.000000000000000001', '-1.01', '-1', '-1'],
  ['-1.005', '-1.01', '-1', '-1.01'],
  ['12345678901234567890.999', '12345678901234567890.99', '12345678901234567891', '12345678901234567891'],
])('%s is never promised too high, never said too cheap, and booked to the nearest cent', (is, gets, costs, was) => {
  expect([noBetter(is), noLess(is), nearest(is)]).toEqual([gets, costs, was]);
});

it('counts the same in exact whole numbers as in text, and each direction keeps its word', () => {
  for (const a of amounts(20_000, 20270101)) {
    const text = fromAtoms(a),
      [down, up, near] = [centsDown(a), centsUp(a), centsNear(a)];
    expect([noBetter(text), noLess(text), nearest(text)]).toEqual([down, up, near].map(fromAtoms));
    expect([down % CENT, up % CENT, near % CENT].map(Number).map(Math.abs)).toEqual([0, 0, 0]);
    expect(down <= a && a < down + CENT && up >= a && a > up - CENT).toBe(true);
    const off = near - a;
    expect((off < 0n ? -off : off) * 2n <= CENT && (near === down || near === up)).toBe(true);
    // what one side gets the other one pays
    expect([centsUp(-a), centsNear(-a)]).toEqual([-down, -near]);
  }
});

it('writes an amount with its sign before the dollar, and never cuts a cent that is there', () => {
  expect(['1204.5', '-0.4', '0', '-0.001', '1000000'].map((a) => usd(a))).toEqual([
    '$1,204.50',
    '−$0.40',
    '$0.00',
    '$0.00',
    '$1,000,000.00',
  ]);
  expect(['2', '-2', '0'].map((a) => usd(a, { plus: true }))).toEqual(['+$2.00', '−$2.00', '$0.00']);
  expect(['300', '300.5', '-1000', '100.1', '0.1'].map((a) => usd(a, { bare: true }))).toEqual([
    '$300',
    '$300.50',
    '−$1,000',
    '$100.10',
    '$0.10',
  ]);
  // one coin under a dollar keeps its digits: to the cent it would cost nothing
  expect(['64250.129', '1', '0.004321', '0.00000001234'].map(eachAt)).toEqual(['64250.13', '1', '0.004321', '0.00000001']);
  expect(usd('1299.6', { places: 0 })).toBe('$1,300');
  expect([hundredths('2.345', 'floor'), percentOf('0.02345', 'ceil'), percentOf('0.02345', 'floor')]).toEqual(['2.34', '2.35', '2.34']);
});

/** Every law of a sum in cents that this way of sharing it out breaks, over the same many sums. */
function broken(split: (parts: readonly Part[], whole: bigint) => readonly bigint[]): string[] {
  const all = amounts(9_000, 7),
    wrong = new Set<string>();
  for (let i = 0, many = 1; i + many <= all.length; i += many, many = (many % 8) + 1) {
    const exact = all.slice(i, i + many),
      whole = centsNear(exact.reduce((a, b) => a + b, 0n)),
      out = split(
        exact.map((of) => ({ of, last: 0 })),
        whole,
      );
    if (out.reduce((a, b) => a + b, 0n) !== whole) wrong.add('the parts come to the sum');
    for (const [n, of] of exact.entries()) {
      const is = out[n]!,
        off = is - of;
      if (is % CENT !== 0n) wrong.add('each part is whole cents');
      if (of === 0n && is !== 0n) wrong.add('what is nothing stays nothing');
      if ((of > 0n && is < 0n) || (of < 0n && is > 0n)) wrong.add('a gain is no loss');
      if ((off < 0n ? -off : off) >= CENT) wrong.add('each part is less than a cent beside what it is');
    }
  }
  return [...wrong].sort();
}
it('shares a sum out so that its parts are exactly the sum, and none is a cent beside itself', () => {
  expect(broken(sharedCents)).toEqual([]);
});
it('catches one wrong cent, wherever it is planted', () => {
  // each rounded for itself
  expect(broken((parts) => parts.map(({ of }) => centsNear(of)))).toContain('the parts come to the sum');
  // one cent too much in the first part
  expect(broken((parts, whole) => sharedCents(parts, whole).map((x, i) => (i ? x : x + CENT)))).toContain('the parts come to the sum');
  // moved from the last to the first, so that the sum still holds
  const moved = broken((parts, whole) => {
    const out = sharedCents(parts, whole);
    if (out.length > 1) [out[0], out[out.length - 1]] = [out[0]! + CENT, out.at(-1)! - CENT];
    return out;
  });
  expect(moved).toContain('each part is less than a cent beside what it is');
  expect(moved).toContain('what is nothing stays nothing');
  // the whole difference thrown onto the last part
  expect(
    broken((parts, whole) => {
      const out = parts.map(({ of }) => centsNear(of));
      out[out.length - 1]! += whole - out.reduce((a, b) => a + b, 0n);
      return out;
    }),
  ).toContain('each part is less than a cent beside what it is');
});

it('gives a cent to what reads as nothing only where no other part can take it', () => {
  expect(centsTo(['0.004', '5.0049', '5.0049'], '10.01')).toEqual(['0', '5.01', '5']);
  expect(centsTo(['0.004', '0.004'], '0.01')).toEqual(['0.01', '0']);
  // a figure that also stands by itself keeps its own rounding as long as another part is there
  const [stays, takes] = sharedCents(
    [
      { of: toAtoms('1.0049'), last: 3 },
      { of: toAtoms('2.0045'), last: 0 },
    ],
    toAtoms('3.01'),
  ).map(fromAtoms);
  expect([stays, takes]).toEqual(['1', '2.01']);
  // an exact amount stays what it is, also beside one that reads as nothing
  expect(centsTo(['50', '100', '0.004', '0.004'], '150.01')).toEqual(['50', '100', '0.01', '0']);
  // what no part can carry is left over, and never invented. Three cents between two parts are no rounding
  expect(centsTo(['0', '0'], '0.01')).toEqual(['0', '0']);
  expect(centsTo(['10.004', '0'], '10.04')).toEqual(['10', '0']);
  const parts = ['-284.954', '-6040.514', '0.008'],
    told = centsTo(parts, nearest(add(...parts)));
  expect(isZero(sub(add(...told), nearest(add(...parts))))).toBe(true);
  expect(told.every((x, i) => cmp(sub(x, parts[i]!), '0.01') < 0)).toBe(true);
});

// Catches: a page that stands still for ever, because a cent was given and taken back for a part of a cent that no cent can fill.
it('a whole that is no whole cent is met to its nearest cent', () => {
  const cents = (whole: bigint) => centsTo([100n * CENT, 50n * CENT], whole);
  expect(cents(150n * CENT + CENT / 10n)).toEqual([100n * CENT, 50n * CENT]);
  expect(cents(150n * CENT + CENT / 2n).reduce((a, b) => a + b)).toBe(151n * CENT);
  expect(cents(150n * CENT - 1n)).toEqual([100n * CENT, 50n * CENT]);
});
