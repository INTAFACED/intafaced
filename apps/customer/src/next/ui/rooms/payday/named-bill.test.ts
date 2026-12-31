import { expect, it, vi } from 'vitest';
import type { BankHome } from '../../../plug/rooms/bank.ts';
import { readInvoice } from '../pay/received-invoice.ts';
import { billStillFits, fromPast, namedReview, prepareBill } from './named-bill.ts';
const now = Date.parse('2026-12-31T10:30:00Z'),
  home: BankHome = {
    payees: [],
    orders: [],
    invoices: [],
    receiving: null,
    directory: [{ name: 'Test Apartment', country: 'US', bank: '000000000', account: '0000000001', currency: 'USD' }],
  };
const fields = readInvoice('From: Test Apartment\nAccount: 0000000001\nTotal: USD 800.01\nDue: 2027-01-01');
const bank = {
  save: vi.fn(async () => ({ id: 'us', match: 'exact' as const })),
  quote: vi.fn(async () => ({
    payee: 'us',
    minor: '80001',
    debit: '80001',
    fee: '0' as const,
    currency: 'USD' as const,
    preview: { atMs: String(now), perDollar: '100', dayLeft: '5000', nowLeft: '1000', leavesMs: String(now + 86400000) },
  })),
};
it('checks the recipient separately from the bill, keeps the exact charge, and gives the bank the requested time even when a hold ends later', async () => {
  const read = namedReview(home, 'Rent', fields, '06:00', false, now);
  const review = await prepareBill(bank, read, 'Rent', null);
  expect(review.plan).toMatchObject({
    source: 'bill',
    billLabel: 'Rent',
    payee: 'us',
    firstMs: String(Date.parse('2027-01-01T06:00:00Z')),
    minor: '80001',
    debit: '80001',
  });
  expect(review.plan.reference).toBeUndefined();
  expect(review.plan.invoiceDueDay).toBeUndefined();
  expect(review.leaves).toBe(now + 86400000);
  await expect(prepareBill(bank, read, 'Rent', 'other')).rejects.toThrow();
});
it('keeps the printed invoice day when a bill uses a different time zone', async () => {
  const read = namedReview(home, 'Rent', { ...fields, reference: 'APT-9' }, '06:00', true, now, 'UTC+8');
  const review = await prepareBill(bank, read, 'Rent', null);
  expect(review.plan).toMatchObject({
    invoiceDueDay: '2027-01-01',
    firstMs: String(Date.parse('2026-12-31T22:00:00Z')),
  });
});

it('requires invoice evidence for a pasted bill and refuses a name or ambiguous saved account', () => {
  expect(namedReview(home, 'Rent', fields, '06:00', true, now).problem).toMatch(/reference/);
  expect(namedReview(home, 'Rent', { ...fields, name: 'Someone else' }, '06:00', false, now).problem).toMatch(/match/);
  const x = home.directory[0]!;
  expect(fromPast({ ...home, directory: [x, { ...x, account: '9999990001' }] }, { ...x, tail: '0001', id: 'prior' })).toBeNull();
});

it('keeps the local due time in the person’s chosen zone', () => {
  expect(namedReview(home, 'Rent', fields, '06:00', false, now, 'UTC+8').due).toBe(Date.parse('2026-12-31T22:00:00Z'));
});

it('counts a bill due within a day with cards and transfers, and uses bill room for later dates', async () => {
  const limited = {
    ...bank,
    quote: async () => {
      const q = await bank.quote();
      return { ...q, preview: { ...q.preview, nowLeft: '800' } };
    },
  };
  await expect(prepareBill(limited, namedReview(home, 'Rent', fields, '10:30', false, now), 'Rent', null)).rejects.toThrow(/within a day/);
  const later = await prepareBill(limited, namedReview(home, 'Rent', fields, '10:31', false, now), 'Rent', null);
  expect(later.room).toEqual({ soon: false, left: '5000' });
  expect(await billStillFits(limited, later)).toBe(true);
  const update = await limited.quote();
  update.preview.atMs = String(now + 60_000);
  expect(await billStillFits({ quote: async () => update }, later)).toBe(false);
});
