import { describe, expect, it, vi } from 'vitest';
import type { Known } from '../../plug';
import type { Account, Offer, Protected, ProtectedOrder, ProtectedOutcome, ProtectedReviewed } from '../../plug/protected';
import { stopsToo } from './stop-all';

const partial = <T>(of: Partial<T>): T => of as T;
const live = <T>(value: T) => ({ read: (): Known<T> => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const account = (more: Partial<Account> = {}): Account =>
  partial<Account>({
    address: '0xacc',
    key: 'main',
    everydayHere: false,
    everyday: '0xday',
    inside: '1000',
    waiting: [],
    next: null,
    ...more,
  });
/** `out`: whether the network took it. `is`: how it ended. */
function stand(
  accounts: readonly Account[],
  { out = true, is = 'done', offer = {} }: { out?: boolean; is?: 'done' | 'refused' | 'never'; offer?: Partial<Offer> } = {},
) {
  const review = vi.fn(async (order: ProtectedOrder) => partial<ProtectedReviewed>({ order })),
    send = vi.fn(async (): Promise<ProtectedOutcome> =>
      is === 'never'
        ? new Promise(() => undefined)
        : is === 'done'
          ? { result: 'done', words: '' }
          : { result: 'refused', code: 'x', words: '' },
    ),
    part = { here: live(true), offer: live(partial<Offer>(offer)), accounts: live(accounts), review, send, out: async () => out };
  return { ...stopsToo(part as unknown as Protected, 50), review, send };
}

describe('what a freeze stops on the network', () => {
  it('is every account this device holds a key for, and says so only when it went through', async () => {
    const one = stand([account(), account({ address: '0xtwo', key: null, everydayHere: true })]);
    expect(one.says().join(' ')).toMatch(/stops on the network too.*face, finger or code/);
    expect(await one.run()).toBe('Your protected money is stopped on the network too.');
    expect(one.review.mock.calls.map(([order]) => order)).toEqual([
      { do: 'stop all', account: '0xacc' },
      { do: 'stop all', account: '0xtwo' },
    ]);
    // A second press after a mistyped password asks for no second face, and doesn't say that it failed.
    expect(one.says()).toEqual(['Protected money is stopped on the network already.']);
    expect(await one.run()).toBe('Your protected money is stopped on the network too.');
    expect(one.review).toHaveBeenCalledTimes(2);
  });

  // Catches: a freeze that hangs on a face nobody shows, or on a network that gives no answer.
  it('never keeps the freeze for longer than its few seconds', async () => {
    const hangs = stand([account()], { out: false, is: 'never' });
    expect(await hangs.run()).toContain('isn’t surely stopped on the network');
    // The network has it, and nobody saw it in a block yet.
    expect(await stand([account()], { is: 'never' }).run()).toMatch(/^The network has the stop/);
  });

  // Catches: "stopped" to somebody whose everyday wallet still pays.
  it('says it when it didn’t, or when nothing here can', async () => {
    expect(await stand([account()], { out: false, is: 'refused' }).run()).toContain('isn’t surely stopped');
    for (const [more, offer] of [
      [{ key: null }, {}],
      [{ key: null, everydayHere: true }, { onlySigns: true as const }],
      [{ key: 'other' as const }, {}],
    ] as const) {
      const one = stand([account(more)], { offer });
      expect(one.says().join(' ')).toContain('can’t be stopped on the network from here');
      expect(await one.run()).toContain('isn’t surely stopped');
      expect(one.review).not.toHaveBeenCalled();
    }
    const both = stand([account(), account({ address: '0xtwo', key: null })]);
    expect(await both.run()).toContain('isn’t surely stopped');
    expect(both.review).toHaveBeenCalledTimes(1);
  });

  it('asks nobody for their face where nothing can go out', async () => {
    const none = stand([account({ everyday: null }), account({ inside: '0' })]);
    expect([none.says(), await none.run()]).toEqual([[], null]);
    // What the main key asked for, or a new key that it named, can have been a thief's.
    const next = partial<NonNullable<Account['next']>>({ by: 'main key' });
    for (const more of [{ waiting: [partial<Account['waiting'][number]>({ id: '1' })] }, { next }])
      expect(await stand([account({ everyday: null, ...more })]).run()).toContain('is stopped on the network too');
  });
});
