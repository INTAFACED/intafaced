/** Words that were spoken before the line's engine is here. */
import { expect, test, vi } from 'vitest';
import type { createRoomCommand } from '../room-command.ts';
import { HeldLine } from './held-line.ts';

const engine = () => {
  const c = { open: vi.fn(), type: vi.fn(), say: vi.fn(), watch: vi.fn(), read: () => ({ open: true }) };
  return { c, make: (() => ({ c })) as unknown as typeof createRoomCommand };
};

// Catches: "$50 or $15?" read as if it had been typed, so that Enter alone picks one of the two.
test('spoken words are handed over as spoken, with what else they may have been, and typed ones as typed', () => {
  const heard = new HeldLine({} as never),
    a = engine();
  heard.open();
  heard.say('buy fifty', ['buy fifteen']);
  heard.say('buy fifty eth', ['buy fifteen eth']);
  expect(heard.isSpoken()).toBe(true);
  heard.fill(a.make);
  expect(a.c.say.mock.calls).toEqual([['buy fifty eth', ['buy fifteen eth']]]);
  expect(a.c.type).not.toHaveBeenCalled();

  const typed = new HeldLine({} as never),
    b = engine();
  typed.open();
  typed.say('buy fifty', ['buy fifteen']);
  typed.type('buy 50');
  expect(typed.isSpoken()).toBe(false);
  typed.fill(b.make);
  expect(b.c.type.mock.calls).toEqual([['buy 50']]);
  expect(b.c.say).not.toHaveBeenCalled();
});

// Catches: a line that opens by itself when its file comes.
test('a closed line stays closed when its engine comes', () => {
  const line = new HeldLine({} as never),
    a = engine();
  line.open();
  line.type('eth');
  line.close();
  line.fill(a.make);
  expect(a.c.open).not.toHaveBeenCalled();
  expect(a.c.type).not.toHaveBeenCalled();
});
