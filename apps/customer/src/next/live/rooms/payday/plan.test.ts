import { beforeEach, expect, it, vi } from 'vitest';
import { edit } from './plan.ts';
const { call, read, reload } = vi.hoisted(() => ({ call: vi.fn(), read: vi.fn(), reload: vi.fn() }));
vi.mock('../../services', () => ({ userId: { read }, api: { read: () => ({ call }) } }));
vi.mock('../../../../features/trade/venue/shared-read', () => ({ reloadVenueReads: reload }));

const bill = { kind: 'bill', action: 'reserve', id: 'b', name: 'Rent', amount: '50', dueAt: '2027-01-01T00:00:00.000Z' } as const;
const keys = ['next-money-partner-holds:ann', 'next-money-spaces:ann', 'next-money-pay-yourself:ann'];
beforeEach(() => {
  vi.clearAllMocks();
  read.mockReturnValue('ann');
  call.mockResolvedValue({ ok: true });
});
it.each(['reserve', 'cancel'] as const)('refreshes free Spending and the bill together on %s', async (action) => {
  expect(await edit('ann', { ...bill, action })).toBe(true);
  expect(reload.mock.calls.flat()).toEqual(keys);
});
it('says when a bill is more than a day lets out', async () => {
  call.mockResolvedValueOnce({ ok: false, code: 'bank.personal_transfer_daily_limit_exceeded' });
  expect(await edit('ann', bill)).toBe('day');
  call.mockResolvedValueOnce({ ok: false, code: 'bank.unset' });
  expect(await edit('ann', bill)).toBe(false);
});
it('also checks what is free when the answer is lost', async () => {
  call.mockRejectedValueOnce(new Error('Offline'));
  await expect(edit('ann', bill)).rejects.toThrow('Offline');
  expect(reload.mock.calls.flat()).toEqual(keys);
});
it('never asks from the next account or confirms a previous account’s bill', async () => {
  read.mockReturnValueOnce('ann').mockReturnValue('bo');
  expect(await edit('ann', bill)).toBe(false);
  expect(await edit('ann', bill)).toBe(false);
  expect(call).toHaveBeenCalledTimes(1);
  expect(reload).not.toHaveBeenCalled();
});
