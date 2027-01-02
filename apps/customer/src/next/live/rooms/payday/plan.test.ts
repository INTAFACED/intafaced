import { beforeEach, expect, it, vi } from 'vitest';
import { edit, previewBill } from './plan.ts';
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
  call.mockResolvedValueOnce({ ok: true, data: { ...bill, stage: action === 'reserve' ? 'reserved' : 'cancelled', receipt: null } });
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
it('returns the payment receipt when a cancellation reached the bank too late', async () => {
  call.mockResolvedValueOnce({ ok: true, data: { ...bill, stage: 'paid', receipt: 'payment-17' } });
  expect(await edit('ann', { ...bill, action: 'cancel' })).toEqual({ paid: 'payment-17' });
  expect(reload.mock.calls.flat()).toEqual(keys);
});
it('does not treat a pending release as a completed cancellation', async () => {
  call.mockResolvedValueOnce({ ok: true, data: { ...bill, stage: 'cancelling', receipt: null } });
  expect(await edit('ann', { ...bill, action: 'cancel' })).toBe('releasing');
});
it('distinguishes a duplicate review from a bill above the extra allowance', async () => {
  call.mockResolvedValueOnce({ ok: false, code: 'bank.partner_move_conflict' });
  expect(await edit('ann', bill)).toBe('duplicate');
  call.mockResolvedValueOnce({ ok: false, code: 'bank.extra_controls_pending' });
  expect(await edit('ann', bill)).toBe('controls');
});
it('cannot use a different bill’s answer or claim a payment without a receipt', async () => {
  const cancel = { ...bill, action: 'cancel' as const };
  call.mockResolvedValueOnce({ ok: true, data: { ...bill, id: 'other', stage: 'cancelled', receipt: null } });
  expect(await edit('ann', cancel)).toBe(false);
  call.mockResolvedValueOnce({ ok: true, data: { ...bill, stage: 'paid', receipt: null } });
  expect(await edit('ann', cancel)).toBe(false);
});
it('tells the owner which stop took effect and refuses unreadable or separate security locks', async () => {
  const cancel = { ...bill, action: 'cancel' as const };
  call.mockResolvedValueOnce({ ok: true, data: { ...bill, stage: 'cancelling', releaseFrozen: true, receipt: null } });
  expect(await edit('ann', cancel)).toBe('frozen');
  call.mockResolvedValueOnce({ ok: false, code: 'bank.security_locked' });
  expect(await edit('ann', cancel)).toBe('locked');
  call.mockResolvedValueOnce({ ok: false, code: 'bank.security_lock_unavailable' });
  expect(await edit('ann', cancel)).toBe('unread');
});

it('shows only the time returned for the original account and bill when Pay now must wait', async () => {
  const retryAt = '2027-01-02T11:20:00.000Z';
  const decline = {
    ok: false,
    code: 'bank.personal_transfer_daily_limit_exceeded',
    message: 'Nothing was sent. Try again at ' + retryAt + '.',
  };
  call.mockResolvedValueOnce(decline);
  expect(await edit('ann', { ...bill, action: 'resume' })).toEqual({ retryAt });
  call.mockResolvedValueOnce(decline);
  expect(await edit('ann', bill)).toBe('day');
  call.mockResolvedValueOnce({ ok: true, data: { ...bill, stage: 'checking', bankRouted: true } });
  expect(await edit('ann', { ...bill, action: 'resume' })).toBe(true);
});

it('asks only for a timing estimate and discards it if the amount or person changed', async () => {
  const row = { ...bill, stage: 'waiting', receipt: null, wait: { reason: 'day', limit: '1000' } };
  call.mockResolvedValue({ ok: true, data: row });
  expect(await previewBill('ann', bill)).toEqual(row);
  expect(call.mock.calls[0]?.[1]).toEqual({ action: 'preview', id: bill.id, name: bill.name, amount: bill.amount, dueAt: bill.dueAt });
  expect(await previewBill('ann', { ...bill, amount: '60' })).toBeNull();
  read.mockReturnValueOnce('ann').mockReturnValue('bo');
  expect(await previewBill('ann', bill)).toBeNull();
  expect(reload).not.toHaveBeenCalled();
});

it.each([
  ['bank.extra_controls_pending', 'controls'],
  ['bank.personal_transfer_daily_limit_exceeded', 'day'],
  ['bank.security_locked', 'locked'],
  ['bank.account_frozen_self', 'frozen'],
  ['bank.validation_failed', 'date'],
  ['bank.pay_in_unset', 'spending'],
])('distinguishes %s from a lost preview', async (code, refused) => {
  call.mockResolvedValueOnce({ ok: false, code });
  expect(await previewBill('ann', bill)).toEqual({ id: bill.id, dueAt: bill.dueAt, refused });
  expect(reload).not.toHaveBeenCalled();
});
