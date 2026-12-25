import { describe, expect, it, vi } from 'vitest';
import { cell } from './cell';

describe('cell', () => {
  // Catches: cell.set dropping at updates on 'known'/'old', ignoring 'unknown' why updates, or throwing on bigint values.
  it('preserves at and why updates, supports bigint values, and skips equal snapshots', () => {
    const c = cell<{ amount: bigint }>({ is: 'known', value: { amount: 50n }, at: 100 });
    const onChange = vi.fn();
    const stop = c.watch(onChange);

    const first = c.read();
    c.set({ is: 'known', value: { amount: 50n }, at: 100 });
    expect(onChange).toHaveBeenCalledTimes(0);
    expect(Object.is(c.read(), first)).toBe(true);

    c.set({ is: 'known', value: { amount: 50n }, at: 200 });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(c.read()).toEqual({ is: 'known', value: { amount: 50n }, at: 200 });

    c.set({ is: 'old', value: { amount: 50n }, at: 200 });
    c.set({ is: 'old', value: { amount: 50n }, at: 300 });
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(c.read()).toEqual({ is: 'old', value: { amount: 50n }, at: 300 });

    c.set({ is: 'unknown', why: 'offline' });
    c.set({ is: 'unknown', why: 'offline' });
    c.set({ is: 'unknown', why: 'timeout' });
    expect(onChange).toHaveBeenCalledTimes(5);
    expect(c.read()).toEqual({ is: 'unknown', why: 'timeout' });

    stop();
  });
});
