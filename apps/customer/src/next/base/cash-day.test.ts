import { expect, it } from 'vitest';
import type { CashDay } from '../plug/cash-day.ts';
import type { SpendNow } from '../plug/spend.ts';
import type { PayNow } from '../plug/pay.ts';
import { checkCash } from './cash-day.ts';

const day: CashDay = {
  day: '2027-01-01',
  through: Date.parse('2027-01-01T12:34:56Z'),
  openingCash: '635.84',
  closingCash: '635.84',
  walletCash: '105',
  spendingCash: '134.15',
  savingsCash: '396.69',
  changes: [],
  fromAside: [],
};
const spend: SpendNow = {
  now: '635.84',
  today: '151',
  stillComing: '0',
  atShop: '134.15',
  bills: { amount: '800', many: 1, name: 'Rent', due: 900 },
  parts: [
    { pocket: 'spending', amount: '134.15' },
    { pocket: 'wallet', amount: '105' },
    { pocket: 'savings', amount: '396.69' },
  ],
};
const more = { amount: '150', from: 999 };
const pay = { most: '501.69', today: { left: '151', more } } as PayNow;
it('shows the same limit and release as Pay without subtracting rent twice', () => {
  expect(checkCash(day, spend, pay, false)).toMatchObject({ payable: '151', held: '484.84', more });
  expect(checkCash(day, spend, pay, true)).toMatchObject({ payable: '0', held: '635.84', more: null });
  expect(checkCash(day, spend, { ...pay, today: { left: '301', more } }, false)).toMatchObject({ more: null });
});
it('only explains the closing if every place and all entries agree', () => {
  expect(checkCash(day, { ...spend, parts: [...spend.parts, { pocket: 'wallet', amount: null }] }, pay, false)).toHaveProperty('why');
  expect(checkCash({ ...day, openingCash: '635.83' }, spend, pay, false)).toHaveProperty('why');
  expect(checkCash(day, { ...spend, now: '636' }, pay, false)).toHaveProperty('why');
  expect(checkCash(day, { ...spend, parts: spend.parts.slice(1) }, pay, false)).toHaveProperty('why');
});
it('keeps a wallet promise separate from booked payments', () => {
  const reduced = {
    ...spend,
    now: '631.84',
    promised: '4',
    parts: spend.parts.map((p) => (p.pocket === 'wallet' ? { ...p, amount: '101' } : p)),
  };
  expect(checkCash(day, reduced, pay, false)).toMatchObject({ freeWallet: '101', promised: '4', held: '480.84' });
});

it('never offers the wallet after payments stop, even if the previous limit is still visible', () => {
  expect(checkCash(day, spend, { ...pay, stopped: true }, false)).toMatchObject({ payable: '134.15', more: null });
  expect(checkCash(day, { ...spend, atShop: null }, { ...pay, stopped: true }, false)).toMatchObject({ payable: '0', more: null });
  expect(checkCash(day, spend, { ...pay, most: null }, false)).toHaveProperty('why');
  // Nobody stopped them: they can't be reached for a moment, and that is no "You can pay now $0.00".
  expect(checkCash(day, spend, { ...pay, off: 'Away.', away: true }, false)).toHaveProperty('why');
});

it('never promises an older, higher limit while a second screen catches up', () => {
  const older = { ...spend, today: '301' };
  expect(checkCash(day, older, pay, false, true)).toHaveProperty('why');
  expect(checkCash(day, { ...spend, stopped: true, today: '134.15' }, pay, false, true)).toMatchObject({ payable: '134.15', more: null });
});
