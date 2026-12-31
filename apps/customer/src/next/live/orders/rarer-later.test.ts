import { expect, it, vi } from 'vitest';
import { bringRarer, rarerNow } from './rarer-later';

// Catches: a ladder or a changed order that never opens again after its file failed to come once.
it('asks for its file again after a line that dropped', async () => {
  vi.doMock('./rarer', () => {
    throw new Error('the line dropped');
  });
  await expect(bringRarer()).rejects.toThrow();
  expect(rarerNow()).toBeNull();
  vi.doUnmock('./rarer');
  await bringRarer();
  expect(rarerNow()?.judgeLadder).toBeTypeOf('function');
  expect(rarerNow()?.planChange).toBeTypeOf('function');
});
