import { expect, it, vi } from 'vitest';
import type { BankHome } from '../../../plug/rooms/bank.ts';
import {
  recentPayment,
  checkInvoice,
  checkoutIn,
  datesOf,
  dueDay,
  inspect,
  invoiceIn,
  linesOf,
  priceOf,
  readInvoice,
  receiptLine,
  roomFor,
} from './received-invoice.ts';
const original = 'From: Test Cottage\nAccount: 0000 0001\nTotal: GBP 10.01\nDue: 2027-01-15\nInvoice # GB-105';
const fields = readInvoice(original);
const home: BankHome = {
  receiving: null,
  directory: [{ country: 'GB', bank: '000000', name: 'Test Cottage', currency: 'GBP', account: '00000001' }],
  payees: [{ id: 'old', country: 'GB', tail: '0001', name: 'Test Cottage', currency: 'GBP' }],
  orders: [],
  invoices: [{ plan: 'last', payee: 'old' }],
};
it('reads the labelled original locally, preserving leading zeroes and rejecting duplicate totals and impossible dates', () => {
  expect(fields).toMatchObject({ account: '0000 0001', reference: 'GB-105', amount: 'GBP 10.01' });
  expect(readInvoice(original + '\nAmount: 999').amount).toBe('');
  for (const label of ['Recipient', 'Pay to', 'Beneficiary name', 'Landlord'])
    expect(readInvoice(label + ': Test Cottage').name).toBe('Test Cottage');
  expect(readInvoice('Subtotal: 1\nDate: 4/5/26')).toMatchObject({ amount: '', due: '' });
  expect(dueDay('2027-02-29')).toBeNull();
  expect(priceOf('GBP 1,234.05')).toEqual({ currency: 'GBP', minor: '123405' });
  expect(priceOf('Rp 125,000')).toEqual({ currency: 'IDR', minor: '125000' });
  for (const text of ['USD 1.231', 'EUR -1', 'IDR 10.50', 'USD 1e3', '1,01', '1.12', '£1 USD', 'USD 0.00', 'EUR 10000000000'])
    expect(priceOf(text)).toBeNull();
});
it('takes an invoice from the line where people pay, as pasted lines or as the code on a European one', () => {
  const at = 'https://here.test';
  expect(invoiceIn(original, at)).toBe(original);
  expect(invoiceIn('Coffee with Maya\nTotal: USD 4', at)).toBeNull();
  const code = (amount: string, reference = '') =>
    ['BCD', '002', '1', 'SCT', '', 'Test House', 'DE09000000000000000001', amount, '', '', reference].join('\n');
  expect(readInvoice(invoiceIn(code('EUR45.5', 'RE-17'), at) ?? '')).toEqual({
    name: 'Test House',
    account: 'DE09000000000000000001',
    bank: '',
    amount: 'EUR 45.5',
    due: '',
    reference: 'RE-17',
  });
  expect(readInvoice(invoiceIn(code('EUR1,000'), at) ?? '').amount).toBe('');
  expect(invoiceIn(code('EUR45.5').replace('SCT', 'INST'), at)).toBeNull();
});
// Catches: an Australian branch read together with the account beside it, and "$" on such an invoice taken for US dollars.
it('reads an Australian invoice, with its branch and account on one line or on two', () => {
  const invoice = (bank: string, total = 'A$120.00') => `Pay to: Test Beach House\n${bank}\nTotal: ${total}\nReference: AU-7`;
  for (const bank of ['BSB: 062-000\nAccount number: 1234 5678', 'BSB 062-000 Acc: 1234 5678', 'BSB: 062 000, Account No.: 1234 5678'])
    expect(readInvoice(invoice(bank))).toMatchObject({
      name: 'Test Beach House',
      bank: '062-000'.replace('-', bank.includes('062 ') ? ' ' : '-'),
      account: '1234 5678',
    });
  for (const total of ['A$1,250.50', 'AU$1,250.50', 'AUD 1,250.50', '1,250.50 AUD', '$1,250.50 AUD'])
    expect(priceOf(total)).toEqual({ currency: 'AUD', minor: '125050' });
  const there = {
    ...home,
    directory: [{ country: 'AU', bank: '062000', name: 'Test Beach House', currency: 'AUD', account: '12345678' }],
  } as BankHome;
  expect(inspect(readInvoice(invoice('BSB 062-000 Acc: 1234 5678')), there).problem).toBeNull();
  expect(inspect(readInvoice(invoice('BSB 062-000 Acc: 1234 5678', '$120.00')), there).problem).toContain('takes AUD');
});
// Catches: a Swiss slip whose buyer, or whoever gets the money in the end, is paid instead of the one on top; and a sum that is guessed where the slip has none.
it('reads the code on a Swiss invoice, and pays who stands on top of it', () => {
  const at = 'https://here.test',
    iban = 'CH0900000000000000001',
    nobody = Array(7).fill(''),
    buyer = ['S', 'Test Buyer', 'Testweg', '7', '8000', 'Test Town', 'CH'];
  const code = (sum: string, end: readonly string[], money = 'CHF', from = iban) =>
    [
      'SPC',
      '0200',
      '1',
      from,
      'S',
      'Test Chalet',
      'Testgasse',
      '1',
      '3000',
      'Test City',
      'CH',
      ...nobody,
      sum,
      money,
      ...buyer,
      ...end,
      'EPD',
    ].join('\r\n');
  const QRR = ['QRR', '210000000003139471430009017', 'TEST Order of 15 June'];
  const read = (text: string) => readInvoice(invoiceIn(text, at) ?? '');
  expect(read(code('1949.75', QRR))).toEqual({
    name: 'Test Chalet',
    account: iban,
    bank: '',
    amount: 'CHF 1949.75',
    due: '',
    reference: '210000000003139471430009017',
  });
  expect(read(code('', ['NON', '', 'INV-7']))).toMatchObject({ amount: '', reference: 'INV-7' });
  expect(read(code('50.00', QRR, 'EUR')).amount).toBe('EUR 50.00');
  for (const no of [
    code('50.00', QRR, 'USD'),
    code('50.00', QRR, 'CHF', 'DE09000000000000000001'),
    code('50.00', ['QRR', '', '']),
    code('50.00', QRR).replace('\r\nTestgasse', ''),
  ])
    expect(invoiceIn(no, at)).toBeNull();
  for (const sum of ['CHF 1’949.75', "1'949.75 CHF", 'Fr. 1949.75', 'SFr. 1,949.75'])
    expect(priceOf(sum)).toEqual({ currency: 'CHF', minor: '194975' });
  expect(priceOf("CHF 1'94.75")).toBeNull();
  const there = { ...home, directory: [{ country: 'CH', bank: '', name: 'Test Chalet', currency: 'CHF', account: iban }] } as BankHome;
  expect(inspect(read(code('1949.75', QRR)), there).problem).toBeNull();
});
// Catches: an invoice that was copied as one line and is called unreadable, or a figure of it that runs into the next one.
it('gives an invoice that came as one line its lines back, and leaves everything else alone', () => {
  expect(
    readInvoice(linesOf('Invoice: INV-78 Pay to: Test House IBAN: DE09 0000 0000 0000 0000 01 Total due: EUR 5.00 Due date: 2027-01-20')),
  ).toEqual({
    name: 'Test House',
    account: 'DE09 0000 0000 0000 0000 01',
    bank: '',
    amount: '',
    due: '2027-01-20',
    reference: 'INV-78',
  });
  // Catches: EUR 19.00 offered for an invoice of EUR 119.00. Which figure is the total can't be known without the lines, so it is asked for.
  for (const sums of [
    'Total incl. VAT: EUR 119.00 VAT amount: EUR 19.00',
    'Net amount: EUR 100.00 Total: EUR 119.00',
    'VAT 19% amount: EUR 19.00',
    'Sub total: EUR 100.00',
    'Amount = EUR 19.00',
  ])
    expect(readInvoice(linesOf(`Pay to: Test House IBAN: DE09 Reference: INV-78 ${sums}`))).toMatchObject({
      name: 'Test House',
      amount: '',
    });
  for (const text of ['maya 25 dinner', 'https://here.test/pay/abcdef1234567890', 'ana 20 from: me', original])
    expect(linesOf(text)).toBe(text);
});
it('hands a seller link back to checkout without relying on pasted terms', () => {
  const link = '/pay/abcdef1234567890';
  expect(checkoutIn(original + '\nhttps://here.test' + link, 'https://here.test')).toBe(link);
  // Without the seller's address behind it, its buyer would be stopped.
  const whole = link + '#to=0x' + 'a1'.repeat(20);
  for (const end of ['', '.', '\nThank you']) expect(checkoutIn('Pay: https://here.test' + whole + end, 'https://here.test')).toBe(whole);
  expect(checkoutIn('https://away.test' + link, 'https://here.test')).toBeNull();
});
it('checks the full beneficiary id even with the same last four digits, keeps exactly one reference and stops before payment', async () => {
  const schedule = vi.fn();
  const bank = {
    save: vi.fn(async () => ({ match: 'exact' as const, id: 'new' })),
    quote: vi.fn(async () => ({
      minor: '1001',
      payee: 'new',
      currency: 'GBP' as const,
      fee: '0' as const,
      debit: '1252',
      preview: { atMs: '1900000000000', perDollar: '80', dayLeft: '830', nowLeft: '300' },
    })),
    schedule,
  };
  const checked = await checkInvoice(bank, inspect(fields, home));
  expect(checked.changed).toBe(true);
  expect(checked.terms).toMatchObject({
    previousInvoice: 'last',
    invoiceDueDay: '2027-01-15',
    reference: 'GB-105',
    payee: 'new',
    minor: '1001',
    debit: '1252',
    cadence: 'once',
    times: '1',
  });
  expect(bank.save).toHaveBeenCalledWith({
    country: 'GB',
    account: '00000001',
    bank: '000000',
    name: 'Test Cottage',
    id: expect.any(String),
  });
  expect(schedule).not.toHaveBeenCalled();
  // What goes within a day shares its room with the card, also when it is set aside until tomorrow. A later one is a bill.
  const at = Number(checked.preview.atMs);
  expect(roomFor(checked, 'now')).toEqual({ left: '300', soon: true });
  expect(roomFor({ ...checked, due: at + 86_400_000 }, 'due')).toEqual({ left: '300', soon: true });
  expect(roomFor({ ...checked, due: at + 86_400_001 }, 'due')).toEqual({ left: '830', soon: false });
  const order = { ...checked.terms, stage: 'reserved' as const, plan: 'plan', number: '1', payee: 'old', dueMs: '1900000000000' };
  expect(receiptLine(order)).toContain('Set aside');
  await expect(checkInvoice(bank, inspect(fields, { ...home, orders: [order] }))).rejects.toThrow();
  await expect(checkInvoice(bank, inspect({ ...fields, account: '99990001' }, home))).rejects.toThrow();
  expect(bank.save).toHaveBeenCalledTimes(1);
});

it('asks for a new yes for the same amount and recipient within one minute', () => {
  const one = {
    id: 'first',
    plan: 'p',
    payee: 'one',
    minor: '1100',
    currency: 'USD',
    debit: '1100',
    fee: '0',
    number: '1',
    times: '1',
    cadence: 'once',
    stage: 'accepted',
    dueMs: '60000',
  } as const;
  expect(recentPayment([one], one, 120000)).toBe(one);
  expect(recentPayment([one], one, 120001)).toBeUndefined();
  expect(recentPayment([one], { ...one, payee: 'two' }, 60001)).toBeUndefined();
  expect(recentPayment([{ ...one, stage: 'returned' }], one, 60001)).toBeUndefined();
  const second = { ...one, id: 'second', repeatedFrom: one.id };
  expect(recentPayment([one, second], one, 60001)).toBe(second);
  const later = { ...second, dueMs: '120000' };
  expect(recentPayment([later, one], one, 0)).toBe(later);
  expect(recentPayment([later, one], one, 180000)).toBe(later);
  const cancelled = { ...later, stage: 'cancelled' as const };
  const third = { ...one, id: 'third', dueMs: '0', repeatedFrom: later.id };
  expect(recentPayment([third, cancelled, one], one, 60000)).toBe(one);
});
it('says the day printed on the bill beside when its money went and came', () => {
  const at = String(new Date(2099, 0, 12, 9, 5).getTime());
  expect(datesOf({ invoiceDueDay: '2099-01-15' })).toBe('Due 15 Jan 2099');
  expect(datesOf({ invoiceDueDay: '2099-01-15', leftMs: at })).toMatch(/^Due 15 Jan 2099 · sent 12 Jan 2099, 09:05/);
  // An older transfer has no such day, and then nobody invents one.
  expect(datesOf({ leftMs: at, arrivedMs: at })).toMatch(/^Sent 12 Jan 2099, .* · arrived 12 Jan 2099/);
  expect(datesOf({})).toBeNull();
});

// Catches: a bill from the wallet that reads as paid, or as back, before it is.
it('says how far a bill from the wallet is', () => {
  const says = (stage: BankHome['orders'][number]['stage']) =>
    receiptLine({
      ...{ id: 'o', plan: 'o', payee: 'old', number: '1', minor: '1', debit: '1', fee: '0', currency: 'GBP', cadence: 'once', times: '1' },
      ...{ dueMs: String(Date.now() - 90_000_000), stage, fromWallet: true },
    });
  expect(says('arrived')).toBe('Arrived in their account.');
  for (const stage of ['waiting', 'submitting', 'review', 'on_way', 'cancelling', 'cancelled', 'returned'] as const)
    expect(says(stage)).not.toMatch(/Arrived|Spending/);
  expect(says('cancelling')).toContain('on its way back to your wallet');
  expect(says('returned')).toContain('back in your wallet');
  expect(says('cancelled')).toContain('Nothing left your wallet');
});

it('still asks for a day that it can’t read', () => {
  expect(inspect({ ...fields, due: '' }, home)).toMatchObject({ problem: null, due: null });
  for (const due of ['15/01/2027', '2027-02-30', 'soon'])
    expect(inspect({ ...fields, due }, home).problem).toContain('Use a due date like');
});
