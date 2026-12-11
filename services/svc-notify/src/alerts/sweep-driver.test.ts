import { describe, expect, it } from 'vitest';



describe('serialSweep — one pass at a time', () => {
  it('skips a tick while a pass is still running, and runs the next once it is done', async () => {
    const { serialSweep } = await import('./sweep-driver.js');
    let release: () => void = () => {};
    let runs = 0;
    const once = serialSweep(async () => {
      runs += 1;
      await new Promise<void>((resolve) => (release = resolve));
    });
    const first = once();
    await once();
    expect(runs).toBe(1);
    release();
    await first;
    const second = once();
    expect(runs).toBe(2);
    release();
    await second;
  });

  it('a pass that throws frees the next one', async () => {
    const { serialSweep } = await import('./sweep-driver.js');
    let runs = 0;
    const once = serialSweep(async () => {
      runs += 1;
      throw new Error('boom');
    });
    await expect(once()).rejects.toThrow('boom');
    await expect(once()).rejects.toThrow('boom');
    expect(runs).toBe(2);
  });
});
