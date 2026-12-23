import { expect, it } from 'vitest';
import { EMPTY, nameOf, reduce, visible, type State } from './state';

const entry = (id: string, more = {}) => ({ id, name: id, group: 'first' as const, pinned: false, hidden: false, ...more });
const start: State = { ...EMPTY, entries: [entry('a'), entry('b'), entry('c')] };

it("keeps the person's order, with the pinned ones first", () => {
  const pinned = reduce(reduce(start, { do: 'pin', id: 'c' }), { do: 'move', id: 'a', by: 1 });
  expect(visible(pinned).map((one) => one.id)).toEqual(['c', 'b', 'a']);
});

it('closes an entry that is hidden, and never leaves a name empty', () => {
  const hidden = reduce(reduce(start, { do: 'open', id: 'b' }), { do: 'hide', id: 'b' });
  expect(hidden.open).toBeNull();
  expect(visible(hidden).map((one) => one.id)).toEqual(['a', 'c']);
  expect(nameOf('   ', 'before')).toBe('before');
});
