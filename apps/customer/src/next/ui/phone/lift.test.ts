// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { afterLift } from './opens.ts';

// Catches: a receipt that stays on "Sent" for good, because the page never heard that the finger had left.
it.each(['blur', 'pagehide', 'visibilitychange'])('what waits for the finger opens when the page is put away: %s', (type) => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true),
    [waits, next] = [vi.fn(), vi.fn()];
  window.dispatchEvent(new Event('pointerdown'));
  afterLift(waits);
  expect(waits).not.toHaveBeenCalled();
  (type === 'visibilitychange' ? document : window).dispatchEvent(new Event(type));
  expect(waits).toHaveBeenCalledTimes(1);
  afterLift(next);
  expect(next).toHaveBeenCalledTimes(1);
  hidden.mockRestore();
});
