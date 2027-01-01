import { expect, it, vi } from 'vitest';
import { saleCards } from './sale.ts';

function till(services = ['bank', 'get-paid']) {
  let user = 'buyer';
  const call = vi.fn().mockResolvedValueOnce({ ok: true, data: { ready: true, checkout: true } });
  const again = vi.fn(),
    moved = vi.fn();
  const engine = saleCards({
    running: { read: () => ({ is: 'known', value: services.map((name) => ({ name })), at: 1 }), watch: vi.fn() },
    userId: { read: () => user, watch: vi.fn() },
    address: { read: () => null },
    api: vi.fn().mockReturnValue({ call }),
    again,
    moved,
    alone: async <T>(_user: string, work: () => Promise<T>) => ({ done: await work() }),
  });
  return {
    call,
    engine,
    again,
    moved,
    leave: () => {
      user = 'another';
    },
  };
}
it('will not turn a third decimal into a price or offer a card while the shop is closed', async () => {
  const { call, engine } = till();
  await expect(engine.send('one', 'shop', '4.501', 'pay')).rejects.toThrow();
  expect(call).toHaveBeenCalledTimes(1);
  call.mockResolvedValueOnce({ ok: true, data: { ready: true } });
  expect(await engine.offer('4.50', 'Corner')).toBeNull();
  expect(call).toHaveBeenCalledTimes(2);
});
it('rechecks the same sale after a lost payment answer without repeating pay', async () => {
  vi.useFakeTimers();
  try {
    const { engine, call, moved } = till();
    call.mockResolvedValueOnce({ ok: false, reason: 'uncertain' }).mockResolvedValueOnce({ ok: true, data: { state: 'paid' } });
    const answer = engine.send('one', 'shop', '4.50', 'pay');
    await vi.advanceTimersByTimeAsync(1300);
    await answer;
    expect(call.mock.calls.slice(1).map((c) => c[1])).toEqual([
      { id: 'one', code: 'shop', minor: '450', action: 'pay' },
      { id: 'one', code: 'shop', minor: '450', action: 'read' },
    ]);
    expect(moved).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
// Catches: "Checking the refund…" or "Don’t pay again" for good, about something that never got there.
it('says that nobody answered when no answer came at all, and never repeats a press by itself', async () => {
  vi.useFakeTimers();
  try {
    for (const [action, reads] of [
      ['pay', 8],
      ['back', 0],
    ] as const) {
      const { engine, call } = till();
      call.mockResolvedValue({ ok: false, reason: 'unreachable' });
      const answer = engine.send('one', 'shop', '4.50', action);
      await vi.advanceTimersByTimeAsync(12_000);
      expect(await answer).toBe('unanswered');
      expect(call.mock.calls.slice(1).map((c) => c[1].action)).toEqual([action, ...Array<string>(reads).fill('read')]);
    }
    const { engine, call } = till();
    call.mockResolvedValueOnce({ ok: true, data: { state: 'checking' } });
    expect(await engine.send('one', 'shop', '4.50', 'back')).toBe('taken');
  } finally {
    vi.useRealTimers();
  }
});
it('an answer belongs only to the signed-in seller who asked for the return', async () => {
  const { engine, call, leave, again } = till();
  call.mockImplementationOnce(async () => {
    leave();
    return { ok: true, data: { state: 'refunded' } };
  });
  await expect(engine.send('ref', 'shop', '4.5', 'back')).rejects.toThrow(/account changed/);
  expect(again).not.toHaveBeenCalled();
});

it.each(['bank', 'get-paid'])('offers no card at a till with only %s running', async (one) => {
  const { engine, call } = till([one]);
  expect(await engine.offer('4.50', 'Corner')).toBeNull();
  await expect(engine.send('one', 'shop', '4.50', 'pay')).rejects.toThrow();
  expect(call).not.toHaveBeenCalled();
});
