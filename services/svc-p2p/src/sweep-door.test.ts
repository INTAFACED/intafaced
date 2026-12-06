import { describe, expect, it, vi } from 'vitest';
import { sweepPasses } from './sweep-door.js';

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

describe('sweepPasses', () => {
  it('a tick skips while a pass runs, as the timer always has', async () => {
    const first = gate();
    let runs = 0;
    const sweeps = sweepPasses(async () => {
      runs++;
      await first.opened;
      return runs;
    });
    const ticking = sweeps.tick();
    await sweeps.tick();
    expect(runs).toBe(1);
    first.open();
    await ticking;
    await sweeps.tick();
    expect(runs).toBe(2);
  });

  it("the door's pass waits out the running one and then runs a whole pass of its own", async () => {
    const first = gate();
    const order: string[] = [];
    let runs = 0;
    const sweeps = sweepPasses(async () => {
      const n = ++runs;
      order.push(`start ${n}`);
      if (n === 1) await first.opened;
      order.push(`end ${n}`);
      return n;
    });
    const ticking = sweeps.tick();
    const passing = sweeps.pass();
    await Promise.resolve();
    expect(order).toEqual(['start 1']);
    first.open();
    expect(await passing).toBe(2);
    await ticking;
    expect(order).toEqual(['start 1', 'end 1', 'start 2', 'end 2']);
  });

  it('two door calls at once run one pass each, never together', async () => {
    let inFlight = 0;
    let most = 0;
    const [one, two] = [gate(), gate()];
    let runs = 0;
    const sweeps = sweepPasses(async () => {
      const mine = runs++ === 0 ? one : two;
      inFlight++;
      most = Math.max(most, inFlight);
      await mine.opened;
      inFlight--;
      return 'done';
    });
    const both = Promise.all([sweeps.pass(), sweeps.pass()]);
    await Promise.resolve();
    expect(runs).toBe(1);
    one.open();
    await vi.waitFor(() => expect(runs).toBe(2));
    two.open();
    expect(await both).toEqual(['done', 'done']);
    expect(most).toBe(1);
  });

  it('a failed pass answers null, and the next pass still runs', async () => {
    let runs = 0;
    const sweeps = sweepPasses(async () => (++runs === 1 ? null : 'ok'));
    expect(await sweeps.pass()).toBeNull();
    expect(await sweeps.pass()).toBe('ok');
  });
});
