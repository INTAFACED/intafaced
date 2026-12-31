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
        .mockResolvedValueOnce(lost ? { ok: false, reason: 'uncertain' } : { ok: true, data: { ...bill, state: 'checking' } })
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
it('stops following the previous customer on a session change', async () => {
  vi.useFakeTimers();
  try {
    let owner = 'one';
    const call = vi.fn().mockResolvedValue({ ok: false, reason: 'uncertain' });
    const moved = vi.fn();
    const done = payAndFollow({ api: () => ({ call }), userId: { read: () => owner, watch: vi.fn() }, moved }, terms, 'card');
    const refused = expect(done).rejects.toThrow();
    owner = 'two';
    await vi.runAllTimersAsync();
    await refused;
    expect(call).toHaveBeenCalledTimes(1);
    expect(moved).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
