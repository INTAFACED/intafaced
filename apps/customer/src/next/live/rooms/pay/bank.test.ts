import { expect, it, vi } from 'vitest';
import type { SpendDeps } from '../../pay/spend.ts';
import type { CheckoutDeps } from '../checkout-deps.ts';
import type { BankPlan } from '../../../plug/rooms/bank.ts';
import { leaveAsked } from '../../pay/asked.ts';
import { bankPay, isBill, isInvoice } from './bank.ts';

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

const PLAN: BankPlan = {
  ...{ payee: 'p', debit: '1652', currency: 'IDR', fee: '0', minor: '300000', id: '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11' },
  ...{ source: 'new', cadence: 'once', times: '1', firstMs: 'now', shopCode: 'the code' },
};
// Catches: a wallet that signs for another bill, another price or a larger part of ours than the page said.
it('takes only the bill that was read for the one that gets signed', () => {
  const said = { code: 'the code', currency: 'IDR', minor: '300000', debit: '1652', ours: '32' },
    fits = isBill(PLAN, '32');
  expect(fits(JSON.stringify(said))).toBe(true);
  for (const lie of [{ code: 'other' }, { currency: 'THB' }, { minor: '300001' }, { debit: '1653' }, { ours: '33' }, { minor: 300000 }])
    expect(fits(JSON.stringify({ ...said, ...lie }))).toBe(false);
  for (const text of ['', 'null', '[]', '1652']) expect(fits(text)).toBe(false);
});

// Catches: a wallet that signs a bill for another account, another invoice or another sum than the page said.
it('takes only the bill and the account that were read for the one that gets signed', () => {
  const { shopCode: _, ...bill } = PLAN,
    said = { to: 'Test Cottage', country: 'GB', account: '0001', reference: 'INV-7', currency: 'IDR', minor: '300000', debit: '1652' },
    fits = isInvoice({ ...bill, reference: 'INV-7' }, { shop: 'Test Cottage', bill: { country: 'GB', tail: '0001' } });
  expect(fits(JSON.stringify({ ...said, perDollar: '18160' }))).toBe(true);
  for (const lie of [{ to: 'Other' }, { country: 'DE' }, { account: '0002' }, { reference: 'INV-8' }, { minor: '1' }, { debit: '1653' }])
    expect(fits(JSON.stringify({ ...said, ...lie }))).toBe(false);
});

it('asks the wallet for nothing when the payment is already on its way or over', async () => {
  const call = vi.fn().mockResolvedValue({ ok: true, data: { stage: 'submitting' } }),
    scopedRest = vi.fn();
  const bank = bankPay(
    partial<CheckoutDeps & SpendDeps>({
      api: () => partial<ReturnType<CheckoutDeps['api']>>({ call, scopedRest }),
      userId: { read: () => 'u1', watch: () => () => undefined },
      address: { read: () => null, watch: () => () => undefined },
    }),
  );
  await bank.fromWallet(PLAN, { shop: 'Kopi Satu', ours: '32', partner: `0x${'33'.repeat(20)}` });
  expect(call).toHaveBeenCalledTimes(1);
  expect(call.mock.calls[0]?.[1]).toMatchObject({ id: PLAN.id, from: 'wallet' });
  expect(scopedRest).not.toHaveBeenCalled();
});

// Catches: a bill that somebody left while the bank still answered, asked for in MetaMask afterwards and paid by a yes there.
it('asks a wallet they brought for nothing when they left before the bank answered, and frees the bill', async () => {
  const asked: string[] = [],
    call = vi.fn(async ({ path }: { path: string }) => {
      asked.push(path);
      if (path === 'bankPay.schedule') leaveAsked();
      return { ok: true, data: { stage: 'waiting' } };
    }),
    [scopedRest, sign] = [vi.fn(), vi.fn()],
    bank = bankPay(
      partial<CheckoutDeps & SpendDeps>({
        ...{ api: () => partial<ReturnType<CheckoutDeps['api']>>({ call: call as never, scopedRest }), sign },
        userId: { read: () => 'u1', watch: () => () => undefined },
        address: { read: () => `0x${'11'.repeat(20)}`, watch: () => () => undefined },
        brought: { read: () => 'MetaMask', watch: () => () => undefined },
        alone: async (_, work) => ({ done: await work() }),
      }),
    );
  await expect(bank.fromWallet(PLAN, { shop: 'Kopi Satu', ours: '32', partner: `0x${'33'.repeat(20)}` })).rejects.toMatchObject({
    name: 'BankRefusal',
    message: 'You went back before it was signed. Nothing was sent.',
  });
  expect(asked).toEqual(['bankPay.schedule', 'bankPay.cancel']);
  expect([scopedRest.mock.calls.length, sign.mock.calls.length]).toEqual([0, 0]);
});

// Catches: "couldn't be reached" over a clear no of the bank (#22936), which the page then offers to send again as the same payment.
it('tells a refusal of the bank as one, and only silence as silence', async () => {
  const call = vi.fn(),
    bank = bankPay(
      partial<CheckoutDeps & SpendDeps>({
        api: () => partial<ReturnType<CheckoutDeps['api']>>({ call }),
        userId: { read: () => 'u1', watch: () => () => undefined },
        address: { read: () => null, watch: () => () => undefined },
      }),
    ),
    bill = { country: 'GB', tail: '0001' } as const,
    said = async (code: string | undefined, of?: typeof bill) => {
      call.mockResolvedValueOnce({ ok: false, reason: 'refused', ...(code ? { code } : {}) });
      const error: unknown = await bank
        .fromWallet(PLAN, { shop: 'Test Cottage', ours: '0', partner: `0x${'33'.repeat(20)}`, ...(of ? { bill: of } : {}) })
        .catch((one: unknown) => one);
      expect(error).toMatchObject({ name: 'BankRefusal' });
      return error instanceof Error ? [error.message, 'unheard' in error] : [];
    };
  expect(await said('bank.validation_failed', bill)).toEqual([
    'Check the account, name, amount and date. No new transfer was started.',
    false,
  ]);
  expect(await said('bank.validation_failed')).toEqual(['The bank refused this payment. Nothing was sent.', false]);
  expect(await said('bank.something_new', bill)).toEqual(['The bank refused this payment. Nothing was sent.', false]);
  for (const silent of [undefined, 'INTERNAL_SERVER_ERROR', 'bank.partner_unavailable'])
    expect(await said(silent, bill)).toEqual(['The bank couldn’t be reached. Nothing was sent. Try again.', true]);
  // From Spending it can be the second asking of a payment that went, so there it stays unconfirmed.
  call.mockResolvedValueOnce({ ok: false, reason: 'refused', code: 'bank.validation_failed' });
  await expect(bank.schedule(PLAN)).rejects.not.toMatchObject({ name: 'BankRefusal' });
});

// Catches: a guest whose line drops before their wallet signs, and who reads "Don't pay this again" for two minutes once it is back, while the till waits.
it('calls off a payment that nobody signed as soon as the line is back, and before the bill is read again', async () => {
  let isCut = false;
  const asked: string[] = [],
    call = vi.fn(async ({ path }: { path: string }, input: { id?: string }) => {
      if (isCut) return { ok: false, reason: 'unreachable' };
      asked.push(path + (input.id ? ` ${input.id === PLAN.id}` : ''));
      if (path === 'bankPay.schedule') isCut = true;
      return { ok: true, data: path === 'bankPay.shop' ? { shop: null } : path === 'bankPay.schedule' ? { stage: 'waiting' } : [] };
    }),
    bank = bankPay(
      partial<CheckoutDeps & SpendDeps>({
        api: () => partial<ReturnType<CheckoutDeps['api']>>({ call: call as never }),
        userId: { read: () => 'u1', watch: () => () => undefined },
        // No wallet is open, so nothing is signed.
        address: { read: () => null, watch: () => () => undefined },
      }),
    );
  await expect(bank.fromWallet(PLAN, { shop: 'Kopi Satu', ours: '32', partner: `0x${'33'.repeat(20)}` })).rejects.toMatchObject({
    name: 'BankRefusal',
  });
  await expect(bank.shop('the code')).rejects.toThrow();
  isCut = false;
  await bank.shop('the code');
  await bank.shop('the code');
  expect(asked).toEqual(['bankPay.schedule true', 'bankPay.cancel true', 'bankPay.shop', 'bankPay.shop']);
});

// Catches: "Don't pay again" where nothing was signed, and "Nothing was sent" where something may have been.
it('says that nothing was sent only where nobody was reached before the wallet signed', async () => {
  const call = vi.fn().mockResolvedValue({ ok: false, reason: 'unreachable' }),
    bank = bankPay(
      partial<CheckoutDeps & SpendDeps>({
        api: () => partial<ReturnType<CheckoutDeps['api']>>({ call }),
        userId: { read: () => 'u1', watch: () => () => undefined },
        address: { read: () => `0x${'11'.repeat(20)}`, watch: () => () => undefined },
        // The wallet was asked, and nobody knows what became of it.
        alone: async () => {
          throw new Error('lost');
        },
      }),
    ),
    pay = () => bank.fromWallet(PLAN, { shop: 'Kopi Satu', ours: '32', partner: `0x${'33'.repeat(20)}` });
  await expect(pay()).rejects.toMatchObject({ name: 'BankRefusal', unheard: true, message: expect.stringContaining('Nothing was sent.') });
  call.mockResolvedValueOnce({ ok: true, data: { stage: 'waiting' } });
  await expect(pay()).rejects.toThrow('lost');
  await expect(pay()).rejects.not.toMatchObject({ name: 'BankRefusal' });
  // From Spending the first request pays already, so without an answer nobody can say.
  await expect(bank.schedule(PLAN)).rejects.not.toMatchObject({ name: 'BankRefusal' });
});
