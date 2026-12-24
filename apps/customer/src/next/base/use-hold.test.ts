import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renew } from './use-hold';

/** A review that was read again under the thumb took the hold away: nothing went out, and the person had to begin anew. */
describe('a review is read again when its time is nearly over', () => {
  beforeEach(() => void vi.useFakeTimers({ now: 0 }));
  afterEach(() => void vi.useRealTimers());

  // Catches: a hold that ends well within its review and still leaves the order no time to be checked and sent.
  it('in time for what is held just before to be sent, when nobody holds the button', () => {
    const again = vi.fn();
    renew(30_000, again, () => false);
    vi.advanceTimersByTime(23_900);
    expect(again).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(again).toHaveBeenCalledOnce();
  });

  it('only once the hand has left, when it was already holding', () => {
    const again = vi.fn();
    let held = true;
    renew(30_000, again, () => held);
    vi.advanceTimersByTime(29_400);
    expect(again).not.toHaveBeenCalled();
    held = false;
    vi.advanceTimersByTime(50);
    expect(again).toHaveBeenCalledOnce();
  });

  it('before it is too old, however long the hand stays', () => {
    const again = vi.fn();
    renew(30_000, again, () => true);
    vi.advanceTimersByTime(29_900);
    expect(again).toHaveBeenCalledOnce();
  });

  it('never after it was closed', () => {
    const again = vi.fn();
    renew(30_000, again, () => true)();
    vi.advanceTimersByTime(60_000);
    expect(again).not.toHaveBeenCalled();
  });
});
