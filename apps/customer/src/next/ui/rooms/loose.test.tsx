// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { GetPaidPart, Loose, Sale } from '../../plug/rooms/get-paid.ts';
import { CameLoose } from './loose.tsx';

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
function draw(loose: Loose[], take: GetPaidPart['byHand'], paid = false) {
  const host = document.createElement('div'),
    stray = vi.fn(),
    offer = { code: 'ABC', amount: '15', paid } as Sale['offer'];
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
