import { describe, expect, it, vi } from 'vitest';
import { dec } from '../../../data/decimal';
import { createCame, createNewer } from './unlisted';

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

describe('a wallet that is read more often than the list of what moved in it', () => {
  const start = () => {
    const ask = vi.fn();
    const came = createCame(ask);
    const at = (left: string, lay: number, told: number, whose = 'ann', each: string | null = '1') =>
      came(whose, [{ asset: 'USDC', left: dec(left)!, each: each === null ? null : dec(each)! }], lay * 1_000, told * 1_000);
    return { ask, at };
  };
  // Catches: "$0 came in" beside dollars that somebody just sent, and one read after the other asking for the list.
  it('waits for the list when more comes, asks for it once, and believes the first look', () => {
    const { ask, at } = start();
    expect([at('40', 1, 1), at('289', 10, 5), at('289', 12, 11), at('40', 14, 13)]).toEqual([false, true, true, false]);
    expect(ask).toHaveBeenCalledTimes(1);
    expect([at('289', 30, 29, 'ben'), at('40.9', 31, 30), at('200', 31, 30)]).toEqual([false, false, true]);
  });
  // Catches: half a minute of waiting after every move of their own: its row comes before the wallet has the money, and what they sent leaves it first.
  it('doesn’t wait where the list is the first to tell, nor for what left or has no price', () => {
    const { ask, at } = start();
    expect([at('0', 1, 1), at('-499', 5, 5), at('0', 14, 5), at('-300', 20, 20), at('0', 30, 30)]).toEqual(Array(5).fill(false));
    expect(at('5000', 40, 40, 'ann', null)).toBe(false);
    // a page that was opened between the two
    expect([at('-499', 41, 41, 'ben'), at('0', 50, 41, 'ben')]).toEqual([false, false]);
    expect(ask).not.toHaveBeenCalled();
  });
  // Catches: the sums of an open page gone for twenty seconds, though the list had the payment (a walk, 28 Dec 2026): the wallet had never held that coin.
  it('knows a coin that never lay there before, whichever of the two tells of it first', () => {
    const ask = vi.fn();
    const came = createCame(ask);
    const eth = (left: string, each: string | null) => [{ asset: 'ETH', left: dec(left)!, each: each === null ? null : dec(each)! }];
    expect([
      came('ann', [], 1_000, 1_000),
      came('ann', eth('-0.1', null), 2_000, 2_000),
      came('ann', eth('0', '1600'), 2_100, 2_000),
    ]).toEqual([false, false, false]);
    expect(ask).not.toHaveBeenCalled();
    expect(came('ann', eth('0.1', '1600'), 3_000, 2_000)).toBe(true);
  });
  it('ends when the list was asked for after the money came and still doesn’t tell of it', () => {
    const { at } = start();
    expect([at('0', 1, 1), at('249', 10, 5), at('249', 24, 24.9), at('249', 26, 25), at('249', 60, 40)]).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
  });
});
