import { formatAmount, parseAmount, sum } from '@intafaced/money-math';
import { expect, it } from 'vitest';
// @ts-expect-error the page is plain JavaScript
import { headingFor, readAs, readings } from '../../page/amounts.js';
import { TOKEN } from '../../src/chain/network.js';
import { checkList, readList } from '../../src/domain/list.js';
import { addressOf } from '../support/sim-chain.js';

/** What the page gives for a column of amounts, from what the service says about the same list. */
const FIRM = addressOf(900);
const list = (amounts: readonly string[]) =>
  readList({ csv: ['name;address;amount', ...amounts.map((a, i) => `P${i};${addressOf(i + 1)};${a}`)].join('\n') });
const problemsOf = (lines: ReturnType<typeof list>) =>
  checkList(lines, {
    firmWallet: FIRM,
    token: TOKEN,
    contract: addressOf(901),
    maxPeople: 100,
    maxPerPerson: parseAmount('1000000'),
    maxPerPayout: parseAmount('100000000'),
    blocked: new Set(),
    contracts: new Set(),
    takenReferences: new Map(),
    earlier: new Map(),
    paidForThis: new Map(),
    lately: new Map(),
    open: new Map(),
    alone: null,
    sameListAs: () => null,
  }).problems;
type Reading = { way: string; cells: Map<number, string>; from: string; to: string; total: string | null };
function offered(amounts: readonly string[]): Reading[] {
  const lines = list(amounts);
  const shown = lines.map((l) => ({ line: l.line, amount: l.amount === null ? l.amountText : formatAmount(l.amount) }));
  return readings({ lines: shown, problems: problemsOf(lines) }) as Reading[];
}
const said = (amounts: readonly string[]) => offered(amounts).map((r) => [r.way, r.from, r.to, r.total]);

it('a column from a European spreadsheet is read in one way, with its exact total', () => {
  expect(said(['1.250,50', '250,5', '1.000', '80'])).toEqual([['comma', '1.250,50', '1250.50', '2581']]);
  expect(said(['1.234.567,891', '0,000001'])).toEqual([['comma', '1.234.567,891', '1234567.8910', '1234567.891001']]);
  expect(said(['€ 1.250,50', '12,00 USDC'])).toEqual([['comma', '€ 1.250,50', '1250.50', '1262.5']]);
  expect(said(['1 250,50', "2'000,75"])).toEqual([['comma', '1 250,50', '1250.50', '3251.25']]);
  expect(said(['1,250.50', '1,000'])).toEqual([['point', '1,250.50', '1250.50', '2250.5']]);
});
it('what can be meant in two ways is asked, never settled', () => {
  expect(said(['1.250', '80'])).toEqual([
    ['comma', '1.250', '1250', '1330'],
    ['point', '1.250', '1.2500', '81.25'],
  ]);
  expect(said(['1,250'])).toEqual([
    ['comma', '1,250', '1.2500', '1.25'],
    ['point', '1,250', '1250', '1250'],
  ]);
});
it('a list that writes its cents in both ways, or in none, gets no answer for all of it', () => {
  expect(said(['1.250,50', '1,250.50'])).toEqual([]);
  // This one was read already, so a point stands before the cents here.
  expect(said(['250,50', '12.75'])).toEqual([]);
  expect(said(['1,250', '12.75'])).toEqual([['point', '1,250', '1250', '1262.75']]);
  for (const text of ['12.50.00', '1,2,3', '1.25,000.5', '01,5', '1,2345678', '0,00', '-5,5', 'abc', '', '1.250,50,', '12,3456.7'])
    expect(said([text]), text).toEqual([]);
  // Beside one that nobody can read, the others are read and no total is said.
  expect(said(['1.250,50', 'abc'])).toEqual([['comma', '1.250,50', '1250.50', null]]);
});
it('whatever is offered, the service then reads every amount exactly like that, and its sum is the one that was said', () => {
  let seed = 7;
  const next = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
  for (let round = 0; round < 400; round++) {
    const values = Array.from(
      { length: 1 + next(6) },
      () => [String(1 + next(999_999)), String(next(1_000_000)).padStart(6, '0').slice(0, next(7))] as const,
    );
    const [thousand, cent] = round % 2 ? ['.', ','] : [',', '.'];
    const written = values.map(([w, c]) => (next(2) ? w.replace(/\B(?=(\d{3})+$)/g, thousand!) : w) + (c && cent + c));
    const exact = values.map(([w, c]) => parseAmount(c ? `${w}.${c}` : w));
    const ways = offered(written);
    // Parts of a cent were read rightly, and are refused all the same.
    const wrong = new Set(problemsOf(list(written)).flatMap((p) => (p.code === 'amount_too_fine' ? [] : [p.line])));
    if (wrong.size === 0) continue;
    const right = ways.find((r) => [...r.cells].every(([line, v]) => parseAmount(v) === exact[line - 2]));
    // Our own way of writing never mixes, so the right one is always among those that are offered.
    expect(right, written.join(' | ')).toBeDefined();
    for (const way of ways) {
      const again = list(written.map((a, i) => way.cells.get(i + 2) ?? a));
      expect(
        again.every((l) => l.amount !== null),
        `${written.join(' | ')} as ${way.way}`,
      ).toBe(true);
      // One beside them with parts of a cent can't be paid as it stands, so there is no total before it is put right.
      const isFine = again.some((l) => !way.cells.has(l.line) && l.amount! % parseAmount('0.01') !== 0n);
      expect(way.total, written.join(' | ')).toBe(isFine ? null : formatAmount(sum(again.map((l) => l.amount!))));
    }
  }
});
it('a list without a first row gets one only when a single one is possible', () => {
  const [a, b] = [addressOf(1), addressOf(2)];
  expect(headingFor(`Ada,${a},12\nBram,${b},7.50\n`)).toBe('name,address,amount');
  expect(headingFor(`${a}\t12,50\r\n${b}\t1.250,00`)).toBe('address\tamount');
  expect(headingFor(`12;${a};Ada\n7;${b};Bram`)).toBe('amount;address;name');
  for (const text of [`${a},1,250`, `7,${a},12`, `Ada,${a},12\nBram,${b}`, `Ada,x,${a},12`, `Ada,${a},"12"`, `${a}`, '', `Ada,${a},twelve`])
    expect(headingFor(text), text).toBeNull();
});
it('without a doubt left: three decimals get a fourth', () => {
  expect(readAs('comma', '1,125')).toBe('1.1250');
  expect(readAs('point', '1.125')).toBe('1.1250');
});
