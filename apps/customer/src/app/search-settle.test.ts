import { describe, expect, it } from 'vitest';
import { runsOf, settle } from './search-settle';

describe('a list that fills in while a person reads it', () => {
  // Catches: a late position, order or Help answer pushing a different row under the cursor just before Enter.
  it('keeps every row down to the cursor where it was, and puts late ones below', () => {
    expect(settle(['price', 'desk', 'fees'], ['price', 'long', 'order', 'desk', 'fees'], 0)).toEqual([
      'price',
      'long',
      'order',
      'desk',
      'fees',
    ]);
    expect(settle(['price', 'desk', 'fees'], ['price', 'long', 'order', 'desk', 'fees'], 1)).toEqual([
      'price',
      'desk',
      'long',
      'order',
      'fees',
    ]);
    expect(settle(['dollars', 'coins'], ['late', 'coins', 'dollars'], -1)).toEqual(['dollars', 'coins', 'late']);
  });

  // Catches: rows drawn again in another order because the cursor moved.
  it('leaves the rows alone when only the cursor moves', () => {
    const found = ['price', 'long', 'order', 'desk', 'fees'];
    const shown = settle(['price', 'desk', 'fees'], found, 1);
    for (const cursor of [0, 1, 2, 4, -1]) expect(settle(shown, found, cursor)).toEqual(shown);
  });

  // Catches: a filled order still offered for cancelling because its row was held in place.
  it('drops a row that is no longer true, such as an order that has filled', () => {
    expect(settle(['price', 'order', 'desk'], ['price', 'desk'], 2)).toEqual(['price', 'desk']);
  });

  // Catches: the same heading twice in a row after late results join their group.
  it('names a group again only where another one stands in between', () => {
    const rows = [
      { key: 'a', group: 'x' },
      { key: 'b', group: 'x' },
      { key: 'c', group: 'y' },
      { key: 'd', group: 'x' },
    ];
    expect(runsOf(rows).map((run) => [run.group, run.rows.length])).toEqual([
      ['x', 2],
      ['y', 1],
      ['x', 1],
    ]);
  });
});
