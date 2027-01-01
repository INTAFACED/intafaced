import { expect, it, vi } from 'vitest';
import type { SpendDeps } from '../../pay/spend.ts';
import type { CheckoutDeps } from '../checkout-deps.ts';
import { bankPay } from './bank.ts';

const partial = <T>(fields: Partial<T>): T => fields as T;
const answering = (answer: object) =>
  bankPay(
    partial<CheckoutDeps & SpendDeps>({
      api: () => partial<ReturnType<CheckoutDeps['api']>>({ call: vi.fn().mockResolvedValue(answer) }),
      userId: { read: () => 'u1', watch: () => () => undefined },
    }),
  );
const HOME = { directory: [], payees: [{ id: 'p' }], orders: [{ id: 'o' }], receiving: null };

// Catches: "couldn't check your bank payments" for somebody who can't have any, and "none" where the bank only didn't answer.
it('tells "there is no bank here" apart from a bank that doesn’t answer', async () => {
  expect(await answering({ ok: true, data: HOME }).home()).toEqual(HOME);
  const offline = { ...HOME, unavailable: true };
  expect(await answering({ ok: true, data: offline }).home()).toEqual(offline);
  expect(await answering({ ok: false, reason: 'not_supported', code: 'bank.partner_unavailable' }).home()).toBeNull();
  expect(await answering({ ok: false, reason: 'not_supported', code: 'NOT_IMPLEMENTED' }).home()).toMatchObject({ payees: [], orders: [] });
  for (const reason of ['unreachable', 'error', 'invalid_response']) expect(await answering({ ok: false, reason }).home()).toBeNull();
});

it('explains why an accepted payment could not be cancelled', async () => {
  await expect(answering({ ok: false, reason: 'error', code: 'bank.partner_move_conflict' }).cancel('original')).rejects.toThrow(
    'The bank already received this payment.',
  );
});

it('clears a declined invoice and gives the spending figure checked by the bank', async () => {
  const message = 'You have $151.00 free. Nothing was sent.';
  const bank = answering({ ok: false, code: 'bank.partner_insufficient_funds', message });
  await expect(bank.schedule(partial<Parameters<typeof bank.schedule>[0]>({ id: 'invoice' }))).rejects.toMatchObject({
    name: 'BankRefusal',
    message,
  });
});

it('binds a skip to one month and keeps a whole-plan stop distinct', async () => {
  const call = vi.fn().mockResolvedValue({ ok: true, data: [] });
  const moved = vi.fn();
  const bank = bankPay(
    partial<CheckoutDeps & SpendDeps>({
      api: () => partial<ReturnType<CheckoutDeps['api']>>({ call }),
      userId: { read: () => 'u1', watch: () => () => undefined },
      moved,
      again: vi.fn(),
    }),
  );
  await bank.skipMonth?.('rent', 'february');
  await bank.cancel('rent');
  expect(call.mock.calls.map((args) => args[1])).toEqual([{ monthlyPlan: 'rent', skip: 'february' }, { id: 'rent' }]);
  expect(moved).toHaveBeenCalledTimes(2);
});
