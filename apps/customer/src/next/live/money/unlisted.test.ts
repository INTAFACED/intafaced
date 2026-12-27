import { describe, expect, it, vi } from 'vitest';
import { dec } from '../../../data/decimal';
import { createNewer } from './unlisted';

describe('a trading account that is read more often than the lists of what moved in it', () => {
  const start = () => {
    const ask = vi.fn();
    const newer = createNewer(ask);
    const at = (left: string, lay: number, told: number, isOld: boolean | null = false, whose = 'ann') =>
      newer(whose, { left: dec(left)!, most: dec('1')!, isOld: () => isOld, lay: lay * 1_000, told: told * 1_000 });
    return { ask, at };
  };
  // Catches: a list from before a deposit that counts as whole, one that is awaited for good, and every read asking for all of them again.
  it('asks once and waits until each list was asked for after the money came', () => {
    const { ask, at } = start();
    expect([at('500', 1, 1, null), at('0.9', 2, 1), ask.mock.calls.length]).toEqual([true, false, 0]);
    expect([at('500', 20, 9), at('500', 22, 21), at('500', 34, 34.999), at('500', 36, 35)]).toEqual([true, true, true, false]);
    expect(ask).toHaveBeenCalledTimes(1);
    expect([at('0', 40, 40), at('500', 50, 49), at('-500', 50, 49, false, 'ben')]).toEqual([false, true, true]);
    expect(ask).toHaveBeenCalledTimes(3);
  });
  // Catches: $40 a trade made, or the next deposit, unnoticed or waited for twice on an account with a move in its past that no list tells.
  it('counts from then on what no list ever told of', () => {
    const { ask, at } = start();
    expect([at('300', 1, 1, true), at('300.4', 60, 50), ask.mock.calls.length]).toEqual([false, false, 0]);
    expect([at('800', 62, 60), at('300', 63, 63), at('800', 90, 80), at('800', 106, 105)]).toEqual([true, false, true, false]);
    // the list of a deposit came at last, and the next one is as large
    expect([at('300', 110, 108, true), at('800', 120, 110)]).toEqual([false, true]);
  });
});
