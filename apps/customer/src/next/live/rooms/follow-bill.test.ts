import { expect, it, vi } from 'vitest';
import { payAndFollow } from './follow-bill.ts';
import { BANK_CARDS_BILL, BANK_CARDS_PAY_BILL } from '@intafaced/contracts/bank-cards-2-procedures';
const terms = { id: 'fixture', shop: 'Cafe', category: '5812', minor: '450' };
it('confirms once, reads the same receipt and refreshes Spending on arrival', async () => {
  vi.useFakeTimers();
  try {
    for (const lost of [false, true]) {
      const bill = { ...terms, mine: true, cardId: 'card' };
      const call = vi
        .fn()
        .mockResolvedValueOnce(lost ? null : { ok: true, data: { ...bill, state: 'checking' } })
        .mockResolvedValueOnce({ ok: true, data: { ...bill, state: 'paid' } });
      const moved = vi.fn();
      const done = payAndFollow({ api: () => ({ call }), userId: { read: () => 'one', watch: vi.fn() }, moved }, terms, 'card');
      await vi.runAllTimersAsync();
      expect((await done).state).toBe('paid');
      expect(call.mock.calls.map((c) => c[0])).toEqual([BANK_CARDS_PAY_BILL, BANK_CARDS_BILL]);
      expect(moved).toHaveBeenCalledTimes(lost ? 1 : 2);
    }
  } finally {
    vi.useRealTimers();
  }
});
