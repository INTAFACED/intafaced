import { expect, it } from 'vitest';
import type { Outcome, Plug } from '../../plug.ts';
import { keepTyped } from './typed.ts';

// Catches: words kept for an order that never left, which would stand under a trade that somebody never asked for in them.
it('keeps what was typed only for the order that was taken', () => {
  let kept: unknown = [];
  const plug = {
    kept: () => ({
      read: () => ({ is: 'known', value: kept, at: 0 }),
      watch: () => () => undefined,
      set: (next: unknown) => (kept = next),
    }),
  } as Partial<Plug> as Plug;
  const taken: Outcome = { result: 'accepted', filled: '1', price: null, orders: ['0xAB'], protected: false };
  keepTyped(plug, 'long sol $60', { result: 'refused', code: 'x', words: 'No.' });
  keepTyped(plug, 'long sol $60', { result: 'unanswered', words: 'No answer yet.' });
  keepTyped(plug, undefined, taken);
  expect(kept).toEqual([]);
  keepTyped(plug, ' long sol $60 stop 4% ', taken);
  expect(kept).toEqual([['0xab', 'long sol $60 stop 4%']]);
});
