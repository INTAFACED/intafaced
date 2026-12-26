import { formatAmount, parseAmount } from '@intafaced/money-math';
import type { Problem } from '@intafaced/payout-desk-contract';
import { getAddress, type Address } from 'viem';
import { expect, it } from 'vitest';
import { dice, write, type Dice } from '../../test/support/lists.js';
import { checkList, personKey, readList, type Known, type ReadLine } from './list.js';

/** "Change the list" puts the list into the box. Somebody who presses "Replace the list" without touching it has to get the same list. */
interface Seen {
  lines: Array<{ line: number; name: string | null; reference: string | null; address: string; amount: string }>;
  problems: Problem[];
}
const page: { csvOf: (p: Seen) => string } = await import(new URL('../../page/csv.js', import.meta.url).href);
/** As the desk shows it. */
const view = (lines: readonly ReadLine[], problems: Problem[]): Seen => ({
  problems,
  lines: lines.map((l) => ({
    line: l.line,
    name: l.name,
    reference: l.reference,
    address: l.address === null ? l.addressText : getAddress(l.address),
    amount: l.amount === null ? l.amountText : formatAmount(l.amount),
  })),
});
const plain = (lines: readonly ReadLine[]) => lines.map((l) => [l.line, l.name, l.reference, l.address, l.amount]);

/** Of everything that a warning can come from, something for some of the people. */
function surroundings(d: Dice, lines: readonly ReadLine[]): Known {
  const some = () => lines.filter((l) => l.address !== null && l.amount !== null && d.chance(0.2));
  return {
    firmWallet: `0x${'f1'.repeat(20)}`,
    contract: `0x${'de'.repeat(20)}`,
    maxPeople: 400,
    maxPerPerson: parseAmount('1000000000'),
    maxPerPayout: parseAmount('1000000000'),
    blocked: new Set(),
    contracts: new Set(some().map((l) => l.address!)),
    takenReferences: new Map(),
    earlier: new Map(some().map((l) => [personKey(l.address!, l.amount!), { title: 'November', amount: '1', paidAt: null }])),
    paidForThis: new Map(),
    lately: new Map(),
    open: new Map(some().map((l) => [l.address!, [{ title: 'December', name: 'Ada', amount: parseAmount('1.5') }]])),
    alone: null,
    sameListAs: () => (d.chance(0.2) ? 'October' : null),
  };
}

it('put in again unchanged, every list that was accepted is the same list, with the same warnings on the same lines', () => {
  const d = dice(2);
  let [accepted, warned] = [0, 0];
  for (let i = 0; i < 60_000; i++) {
    let lines: ReadLine[];
    try {
      lines = readList({ csv: write(d).csv });
    } catch {
      continue;
    }
    // Somebody twice, now and then.
    if (lines.length > 1 && d.chance(0.2)) lines[1] = { ...lines[1]!, address: lines[0]!.address };
    const known = surroundings(d, lines);
    const same = known.sameListAs('0x');
    const before = checkList(lines, { ...known, sameListAs: () => same });
    if (before.errors > 0) continue;
    accepted++;
    if (before.warnings > 0) warned++;
    const box = page.csvOf(view(lines, before.problems));
    const again = readList({ csv: box });
    const after = checkList(again, { ...known, sameListAs: () => same });
    expect(plain(again), box).toEqual(plain(lines));
    expect(after, box).toEqual(before);
  }
  expect(accepted).toBeGreaterThan(5_000);
  expect(warned).toBeGreaterThan(1_000);
});

it('an amount of a program that can be read in two ways is not made certain by the box: it is refused there', () => {
  const address = `0x${'a1'.repeat(20)}` as Address;
  const known = surroundings(dice(1), []);
  for (const amount of ['1.250', '2.000', '1.125', '12.500']) {
    const lines = readList({
      lines: [
        { address, amount: '7.1' },
        { address, amount },
      ],
    });
    const { problems } = checkList(lines, known);
    expect(problems.map((p) => p.code)).toContain('amount_two_ways');
    const box = page.csvOf(view(lines, problems));
    expect(box.split('\n')[2]).toMatch(new RegExp(`,${amount.replace('.', '\\.')}$`));
    expect(checkList(readList({ csv: box }), known).problems.filter((p) => p.level === 'error')).toMatchObject([
      { line: 3, code: 'amount_two_ways' },
    ]);
  }
});
