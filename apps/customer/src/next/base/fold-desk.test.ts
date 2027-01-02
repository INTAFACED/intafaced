// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { deskHere, whenDeskHere } from './fold-desk';

// The first press can bring the desk itself. A second click there must still belong to that press.
it('passes the pointer to the arriving desk once, and leaves a closed page alone', () => {
  const gone = vi.fn(),
    mounted = vi.fn(),
    later = vi.fn();
  const cancel = whenDeskHere(gone);
  const stop = whenDeskHere(mounted);
  cancel();
  window.dispatchEvent(new PointerEvent('pointerdown', { clientX: 17, clientY: 52 }));
  expect(mounted).not.toHaveBeenCalled();
  const way = { go: () => false, close: () => {} };
  const open = vi.fn(() => way);
  deskHere(open);
  window.dispatchEvent(new PointerEvent('pointermove', { clientX: 88, clientY: 101 }));
  expect(gone).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledExactlyOnceWith({ x: 17, y: 52 });
  expect(mounted).toHaveBeenCalledExactlyOnceWith(way);
  stop();
  const off = whenDeskHere(later);
  expect(later).toHaveBeenCalledExactlyOnceWith(way);
  off();
});
