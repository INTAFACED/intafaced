import { describe, expect, it, vi } from 'vitest';
import type { Known } from '../../plug';
import type { Account, Offer, ProtectedOrder, ProtectedOutcome, ProtectedReviewed } from '../../plug/protected';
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
    allowances: [],
    now: 100,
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
  return { ...stopsToo(part, 50), review, send };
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
    const none = stand([account({ everyday: null }), account({ inside: '0', everyday: null })]);
    expect([none.says(), await none.run()]).toEqual([[], null]);
    // Nothing is in it, and what comes in tomorrow can be taken: that is said.
    const empty = stand([account({ inside: '0' })]);
    expect([empty.says(), await empty.run()]).toEqual([[expect.stringContaining('with nothing in it isn’t stopped')], null]);
    expect(empty.review).not.toHaveBeenCalled();
    // What the main key asked for, or a new key that it named, can have been a thief's.
    const next = partial<NonNullable<Account['next']>>({ by: 'main key' });
    for (const more of [{ waiting: [partial<Account['waiting'][number]>({ id: '1' })] }, { next }])
      expect(await stand([account({ everyday: null, ...more })]).run()).toContain('is stopped on the network too');
  });

  // Catches: an app or a person who goes on taking after the one stop, because no everyday wallet was named beside them.
  it('stops an account of which only an allowance takes, and one whose allowances nobody could read', async () => {
    const allowed = (until: number, total: string) => [partial<NonNullable<Account['allowances']>[number]>({ until, total })],
      of = (more: Partial<Account>) => stand([account({ everyday: null, ...more })]);
    for (const more of [{ allowances: allowed(200, '5') }, { allowances: null }]) {
      const one = of(more);
      expect(one.says().join()).toContain('every allowance');
      expect(await one.run()).toContain('is stopped on the network too');
    }
    // One that is over, or used up, takes nothing any more.
    for (const over of [allowed(100, '5'), allowed(200, '0')]) expect(await of({ allowances: over }).run()).toBeNull();
    expect(of({ allowances: allowed(200, '5'), inside: '0' }).says()).toEqual([
      expect.stringContaining('with nothing in it isn’t stopped'),
    ]);
  });

  // Catches: a freeze that ends the claim with which somebody's friends bring them back, after which a thief with the main key pays on for weeks.
  it('leaves an account alone that friends are claiming, and says so', async () => {
    const next = partial<NonNullable<Account['next']>>({ by: 'guardians', yours: true, overrules: false }),
      one = stand([account({ next, restsUntil: 9 })]);
    expect(one.says()).toEqual([expect.stringContaining('claim on your protected money goes on, and nothing leaves it meanwhile')]);
    expect(await one.run()).toContain('goes on, and nothing leaves it meanwhile');
    const both = stand([account({ next }), account({ address: '0xtwo' })]);
    expect(await both.run()).toMatch(/is stopped on the network too\. Your friends’ claim/);
    expect([one, both].map(({ review }) => review.mock.calls.map(([order]) => order))).toEqual([
      [],
      [{ do: 'stop all', account: '0xtwo' }],
    ]);
  });

  // Catches: "stopped" about one that the network turned down or has in no block yet, when a mistyped password makes somebody press again.
  it('calls only that stopped which is in a block, also at the second press', async () => {
    let refuse = (): void => undefined;
    const send = vi
        .fn<(of: ProtectedReviewed) => Promise<ProtectedOutcome>>()
        .mockImplementationOnce(() => new Promise((resolve) => void (refuse = () => resolve({ result: 'refused', code: 'x', words: '' }))))
        .mockResolvedValue({ result: 'done', words: '' }),
      { review } = stand([account()]),
      one = stopsToo(
        { here: live(true), offer: live(partial<Offer>({})), accounts: live([account()]), review, send, out: async () => true },
        300,
      );
    expect(await one.run()).toContain('it isn’t through yet');
    // While it is on its way nobody is asked for a second face, and it isn't called stopped.
    expect(await one.run()).toContain('it isn’t through yet');
    expect(send).toHaveBeenCalledTimes(1);
    refuse();
    await vi.waitFor(async () => expect(await one.run()).toBe('Your protected money is stopped on the network too.'));
    expect(send).toHaveBeenCalledTimes(2);
  });

  // Catches: a stop that is "on its way" for good, because the network's yes and its refusal came at the same moment. It was never sent again.
  it('sends it again when it was refused at the very moment the network said it had it', async () => {
    // Its yes is heard a few turns after the refusal, without a clock.
    const out = async (): Promise<true> => {
        for (let turn = 0; turn < 9; turn++) await Promise.resolve();
        return true;
      },
      send = vi
        .fn<(of: ProtectedReviewed) => Promise<ProtectedOutcome>>()
        .mockResolvedValueOnce({ result: 'refused', code: 'x', words: '' })
        .mockResolvedValue({ result: 'done', words: '' }),
      { review } = stand([account()]),
      part = { here: live(true), offer: live(partial<Offer>({})), accounts: live([account()]), review, send, out },
      one = stopsToo(part, 300);
    expect(await one.run()).toContain('isn’t surely stopped');
    expect(await one.run()).toBe('Your protected money is stopped on the network too.');
    expect(send).toHaveBeenCalledTimes(2);
  });

  // Catches: a freeze out of Search, where nobody has read the accounts yet, that passes an open everyday wallet over in silence.
  it('waits for the accounts to be read, asks for them, and says it when it couldn’t look', async () => {
    let now: Known<readonly Account[]> = { is: 'loading' };
    const watching = new Set<() => void>(),
      { review, send } = stand([]),
      accounts = { read: () => now, watch: (tell: () => void) => (watching.add(tell), () => void watching.delete(tell)) },
      part = { here: live(true), offer: live(partial<Offer>({})), accounts, review, send, out: async () => true },
      one = stopsToo(part, 2_000);
    expect(one.says().join()).toContain('If you have protected money');
    const going = one.run();
    expect(watching.size).toBe(1);
    now = { is: 'known', value: [account()], at: 0 };
    for (const tell of watching) tell();
    expect(await going).toBe('Your protected money is stopped on the network too.');
    expect(watching.size).toBe(0);
    for (const is of [{ is: 'loading' }, { is: 'unknown', why: '' }] as const) {
      now = is;
      expect(await stopsToo(part, 20).run()).toMatch(/^We couldn’t look.*Stop everything/);
    }
    expect(await stopsToo({ ...part, here: live(false) }, 20).run()).toBeNull();
  });
});
