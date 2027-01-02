// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { GetPaidPart, Loose, Sale } from '../../plug/rooms/get-paid.ts';
import { still } from '../../base/known.ts';
import { HouseIs } from '../columns/kit.tsx';
import { CameLoose, InAnotherCoin, useCameElse } from './loose.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const one = (log: number, amount: string): Loose => ({
  tx: `0x${'a'.repeat(64)}`,
  log,
  from: `0x${'b'.repeat(40)}`,
  amount,
  at: '2027-01-02T07:00:00.000Z',
  same: amount === '15',
  transaction: null,
});
function draw(loose: Loose[], take: GetPaidPart['byHand'], paid = false, kind: Sale['offer']['kind'] = 'once') {
  const host = document.createElement('div'),
    stray = vi.fn(),
    offer = { code: 'ABC', amount: '15', paid, kind, state: 'open' } as Sale['offer'];
  act(() => createRoot(host).render(<CameLoose of={{ offer, loose }} take={take} stray={stray} />));
  const buttons = (): (string | null)[] => [...host.querySelectorAll('button')].map((b) => b.textContent);
  return {
    host,
    stray,
    buttons,
    press: (at: number) => act(async () => host.querySelectorAll('button')[at]?.click()),
  };
}

// Catches: a sale that can be called paid by less than it costs, or a second time.
it('offers what fits as its payment, and the rest only to go back', () => {
  const take = vi.fn<GetPaidPart['byHand']>();
  expect(draw([one(1, '15'), one(2, '14')], take).buttons()).toEqual(['It paid for this', 'Refund it', 'Refund it']);
  expect(draw([one(1, '15')], take, true).buttons()).toEqual(['Refund it']);
  expect(draw([], take).host.textContent).toBe('');
  expect(take).not.toHaveBeenCalled();
});
it('is gone once it is said, stays with the reason after a no, and one to go back opens where it goes back', async () => {
  const take = vi
    .fn<GetPaidPart['byHand']>()
    .mockResolvedValueOnce({ refused: 'get_paid.over', words: 'Somebody is paying this right now.' })
    .mockResolvedValue({ done: { payment: 'p1' } });
  const { host, press, stray } = draw([one(1, '15'), one(2, '14')], take);
  await press(0);
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Somebody is paying this right now.');
  await press(0);
  expect(take).toHaveBeenLastCalledWith('ABC', one(1, '15'), 'paid');
  expect(host.textContent).not.toContain('$15');
  expect(stray).not.toHaveBeenCalled();
  await press(0);
  expect(stray).toHaveBeenCalledWith('p1');
  expect(host.textContent).toBe('');
});
// Catches: a seller who takes a transfer for a membership and believes that whoever sent it is in the group now.
it('says beside a membership that a transfer lets nobody in, and how they get in', () => {
  const take = vi.fn<GetPaidPart['byHand']>(),
    says = 'This opens no group access. To give it, import them under Existing members.',
    member = draw([one(1, '15')], take, false, 'member');
  expect(member.buttons()).toEqual(['It paid for this', 'Refund it']);
  expect(member.host.textContent).toContain(says);
  expect(draw([one(1, '15')], take).host.textContent).not.toContain(says);
});

// Catches: somebody at another person's till who shows their own money there, and a sale that is paid and still asks for it.
it('shows another coin beside what it may have been for, only in the wallet that it pays, and sends it back filled in', async () => {
  const mine = `0x${'a'.repeat(40)}`,
    buyer = `0x${'b'.repeat(40)}`,
    at = Date.now() - 60_000,
    known = <T,>(value: T) => still<T>({ is: 'known', value, at }),
    plug = {
      money: {
        moves: known([
          {
            id: 'in',
            kind: 'receive',
            asset: 'ETH',
            amount: '0.01',
            from: { where: 'outside', address: buyer },
            to: { where: 'wallet' },
            startedAt: at,
            state: 'arrived',
          },
        ]),
      },
      holdings: known([{ asset: 'ETH', amount: '0.5', price: '1500', where: 'wallet' }]),
    },
    opens = vi.fn();
  function Here({ of, open }: { of: object; open: string }) {
    const wallet = { read: () => open, watch: () => () => {} };
    return <InAnotherCoin all={useCameElse(of as Sale['offer'], wallet)} opens={opens} />;
  }
  const shown = (of: object, open = mine) => {
    const host = document.createElement('div');
    act(() =>
      createRoot(host).render(
        <HouseIs.Provider value={{ plug } as never}>
          <Here of={{ amount: '15', wallet: mine, createdAt: new Date(at - 60_000).toISOString(), ...of }} open={open} />
        </HouseIs.Provider>,
      ),
    );
    return host;
  };
  const host = shown({});
  expect(host.textContent).toContain('0.01 ETH · about $15');
  await act(async () => host.querySelector('button')?.click());
  expect(opens).toHaveBeenCalledWith({ k: 'send', to: buyer, name: null, asset: 'ETH', amount: '0.01', from: 'wallet' });
  expect(shown({}, buyer).textContent).toBe('');
  expect(shown({ wallet: undefined }).textContent).toBe('');
  expect(shown({ paid: true }).textContent).toBe('');
});
