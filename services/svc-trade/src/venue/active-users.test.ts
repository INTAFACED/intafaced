import { describe, expect, it } from 'vitest';
import { ActiveUsers } from './active-users.js';

// A person counts as on the desk for the window after their last call to the door, and no longer.
describe('the people on the desk now', () => {
  it('holds each person for the window after their last call, and forgets them after it', () => {
    let now = 0;
    const desk = new ActiveUsers(60_000, () => new Date(now));
    desk.touch('a');
    now = 30_000;
    desk.touch('b');
    expect([...desk.active().keys()].sort()).toEqual(['a', 'b']);
    now = 60_001;
    expect([...desk.active()]).toEqual([['b', 30_000]]);
    // A later call keeps a person on.
    desk.touch('b');
    now = 100_000;
    expect([...desk.active()]).toEqual([['b', 60_001]]);
    now = 200_000;
    expect(desk.active().size).toBe(0);
  });

  it('refuses a window that is not a whole number of ms above zero', () => {
    expect(() => new ActiveUsers(0)).toThrow(/active window/);
    expect(() => new ActiveUsers(1.5)).toThrow(/active window/);
  });
});
