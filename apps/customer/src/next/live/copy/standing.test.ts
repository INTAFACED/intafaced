/** What of a copy is kept on the device: that it stands, and nothing of whose it was. */
import { expect, it } from 'vitest';
import type { Copied, CopyNow } from '../../plug/copy';
import { standingOf } from './standing';

const made: Copied = {
  address: '0x00000000000000000000000000000000000000aa',
  at: 1,
  copied: 2,
  byKey: 'This is a key that only trades.',
  others: [{ name: 'Second', address: '0x00000000000000000000000000000000000000bb' }],
  restless: null,
  there: '100',
  here: '100',
  elsewhere: null,
  left: [{ what: 'coin', name: 'PURR', worth: '4', words: 'Your 12 PURR aren’t here yet, worth $4.' }],
  leftInAll: 1,
  turned: [],
  line: '1 coin left out',
  trades: 3,
  orders: 0,
  coins: 1,
  past: null,
};

it('keeps when the copy was made and drops every address and what was in it', () => {
  const kept = standingOf({ at: 'copied', made, found: null, asks: 'Sure?', refused: null });
  expect(kept).toMatchObject({ at: 'copied', made: { copied: 2, at: 1, address: null }, found: null, asks: null });
  expect(JSON.stringify(kept)).not.toMatch(/0x|PURR|key that/);
});
it('forgets the copy once there is none, and learns nothing from a read on its way', () => {
  expect(standingOf({ at: 'none' })).toEqual({ at: 'none' });
  expect(standingOf({ at: 'reading', ahead: 0, made } satisfies CopyNow)).toBeNull();
});
