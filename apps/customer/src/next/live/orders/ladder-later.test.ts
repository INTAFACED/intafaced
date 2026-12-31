import { expect, it, vi } from 'vitest';
import { bringLadder, ladderNow } from './ladder-later';

// Catches: a ladder that never opens again after its file failed to come once.
it('asks for the ladder again after a line that dropped', async () => {
  vi.doMock('./ladder', () => {
    throw new Error('the line dropped');
  });
  await expect(bringLadder()).rejects.toThrow();
  expect(ladderNow()).toBeNull();
  vi.doUnmock('./ladder');
  await bringLadder();
  expect(ladderNow()?.judgeLadder).toBeTypeOf('function');
});
