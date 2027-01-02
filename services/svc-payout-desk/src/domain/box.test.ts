import type { Address } from 'viem';
import { expect, it } from 'vitest';
import { dice } from '../../test/support/lists.js';
import { boxMany, page, surroundings, view } from '../../test/support/many-lists.js';
import { checkList, readList } from './list.js';

it('put in again unchanged, every list that was accepted is the same list, with the same warnings on the same lines', async () => {
  const { lists, accepted, warned, other } = await boxMany(2, 60_000);
  expect(lists).toBe(60_000);
  for (const { box, lines, checked } of other) {
    expect(lines[0], box).toEqual(lines[1]);
    expect(checked[0], box).toEqual(checked[1]);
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
    expect(problems.map((p) => p.code)).toContain(amount === '1.125' ? 'amount_too_fine' : 'amount_two_ways');
    const box = page.csvOf(view(lines, problems));
    expect(box.split('\n')[2]).toMatch(new RegExp(`,${amount.replace('.', '\\.')}$`));
    expect(checkList(readList({ csv: box }), known).problems.filter((p) => p.level === 'error')).toMatchObject([
      { line: 3, code: 'amount_two_ways' },
    ]);
  }
});
