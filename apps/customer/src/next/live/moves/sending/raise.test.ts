import { beforeEach, expect, it, vi } from 'vitest';
import type { Fate } from '../../../../features/protocol/embedded-wallet/what-became';
import type { Entry } from './book';
import { ceilingOf, inWei, raising } from './raise';
import type { Paid } from './send';
import { KNOWS, OWNER, reviewed, T0, toFriend, world } from './sending.testkit';

beforeEach(() => void vi.useFakeTimers({ now: T0 }));
const MINUTE = 60_000;
const WAITS: Fate = { is: 'waits', hash: '0xaa', words: null };

/** A payment to a friend that left and waits, and what raises it. */
async function hangs() {
  const w = world({ wallet: '80' });
  const tab = w.tab();
  await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS);
  const one = () => w.kept()[0]!;
  const kept = {
    of: () => one(),
    change: (id: string, next: Partial<Entry>, from?: Entry['is']) => {
      const was = one();
      if (from === undefined || was.is === from) w.text.set([...w.text.keys()][0]!, JSON.stringify({ ...was, ...next, id }));
    },
  } as never;
  const state = { first: one().count, price: 5n * 10n ** 9n, paid: { is: 'sent', hash: '0xBB' } as Paid };
  const pay = vi.fn(async () => state.paid);
  const its = raising({
    node: () => async (method) => (method === 'eth_gasPrice' ? `0x${state.price.toString(16)}` : '0xfde8'),
    next: async () => state.first,
    pay,
    ours: () => w.state.ours,
    now: () => Date.now(),
  });
  return {
    w,
    one,
    state,
    pay,
    looks: (fate = WAITS) => its.looks(kept, one(), fate),
    raises: (most: string) => its.raises(kept, one(), most),
  };
}

it('the review’s ceiling is what the wallet is told to hold, rounded up and never past the most that one fee may be', async () => {
  const { w } = await hangs();
  expect(w.kept()[0]!.gas).toEqual({ coin: 'ETH', fee: '0.000065', most: '0.000195' });
  expect([ceilingOf('0.00000123456', 84_532), ceilingOf('5', 84_532), ceilingOf('5', 8_453)]).toEqual(['0.00000371', '0.1', '0.01']);
  expect(inWei('0.000195', 84_532)).toBe(`0x${(195n * 10n ** 12n).toString(16)}`);
});

// Catches: a button that costs money and moves nothing.
it('is offered after two minutes, only for the next one of our wallet, and its figure stands still', async () => {
  const h = await hangs();
  expect([await h.looks(), h.one().raise]).toEqual([false, null]);
  vi.setSystemTime(T0 + 2 * MINUTE);
  h.state.first = h.one().count! - 1;
  expect([await h.looks(), h.one().raise]).toEqual([false, null]);
  h.state.first = h.one().count;
  h.w.state.ours = false;
  expect([await h.looks(), h.one().raise]).toEqual([false, null]);
  h.w.state.ours = true;
  expect([await h.looks(), h.one().raise, h.w.row().move.raise]).toEqual([true, { most: '0.000975' }, { asset: 'ETH', most: '0.000975' }]);
  h.state.price += 10n ** 8n;
  expect([await h.looks(), h.one().raise]).toEqual([false, { most: '0.000975' }]);
  expect([await h.looks({ is: 'done', hash: '0xaa', block: 4 }), h.one().raise]).toEqual([true, null]);
});

it('goes out with the very figure on the button, under the number and the call it had', async () => {
  const h = await hangs();
  vi.setSystemTime(T0 + 3 * MINUTE);
  await h.looks();
  const was = h.one();
  expect(await h.raises('0.0005')).toMatchObject({ refused: 'next.changed' });
  expect(h.pay).not.toHaveBeenCalled();
  expect(await h.raises('0.000975')).toBeNull();
  expect(h.pay.mock.calls).toEqual([[was.call, OWNER, was.count, { ceiling: inWei('0.000975', 84_532), raise: true }]]);
  expect(h.one()).toMatchObject({ is: 'left', tx: '0xbb', count: was.count, raise: null, raisedAt: T0 + 3 * MINUTE });
  expect(h.one().gas!.most).toBe('0.000975');
  expect(
    h.w
      .row()
      .move.steps.map(({ words, state }) => [words, state])
      .slice(0, 2),
  ).toEqual([
    ['Your wallet sent it', 'done'],
    ['You raised the network’s fee to at most 0.000975 ETH', 'done'],
  ]);
  // A second press of the same button finds nothing to raise.
  expect(await h.raises('0.000975')).toMatchObject({ refused: 'next.not_here' });
  expect(h.pay).toHaveBeenCalledTimes(1);
});

it('nobody hears that nothing was sent: it waits as before, or only one of the two goes through', async () => {
  const h = await hangs();
  vi.setSystemTime(T0 + 3 * MINUTE);
  await h.looks();
  const was = h.one();
  h.state.paid = { is: 'lost', unraised: 'passkey' };
  const no = await h.raises('0.000975');
  expect(no).toMatchObject({ refused: 'next.not_raised', words: expect.stringContaining('still waits with the fee it had') });
  expect(h.one()).toEqual({ ...was, raise: null });
  await h.looks();
  h.state.paid = { is: 'lost' };
  expect(await h.raises('0.000975')).toMatchObject({ words: expect.stringContaining('Only one of the two can go through') });
  expect(h.one()).toMatchObject({ is: 'left', tx: was.tx, gas: { most: '0.000975' } });
});
