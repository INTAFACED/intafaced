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
  expect(checkCash(day, reduced, pay, false)).toMatchObject({
    places: { spending: '134.15', wallet: '101', savings: '396.69' },
    promised: '4',
    held: '480.84',
  });
});
// Catches: a statement that never appears because two places hold fractions that make a whole cent together (#23182). By hand: 105.509999 and 70.254999
// are 175.764998.
it('counts a cent that two places hold together, and refuses one that nobody has', () => {
  const closes: CashDay = {
    ...day,
    openingCash: '175.76',
    closingCash: '175.76',
    spendingCash: '105.509999',
    walletCash: '70.254999',
    savingsCash: '0',
  };
  const of = (spending: string, wallet: string): SpendNow['parts'] => [
    { pocket: 'spending', amount: spending },
    { pocket: 'wallet', amount: wallet },
  ];
  const { today: _, ...rest } = spend;
  const free: SpendNow = { ...rest, now: '175.76', atShop: '105.5', parts: of('105.5', '70.25'), split: of('105.51', '70.25') };
  const open = { most: '70.254999' } as PayNow;
  expect(checkCash(closes, free, open, false)).toEqual({
    payable: '175.76',
    held: '0',
    more: null,
    promised: '0',
    places: { spending: '105.51', wallet: '70.25', savings: '0' },
  });
  for (const now of ['175.75', '175.77']) expect(checkCash(closes, { ...free, now }, open, false)).toHaveProperty('why');
  expect(checkCash({ ...closes, closingCash: '175.75', openingCash: '175.75' }, free, open, false)).toHaveProperty('why');
  expect(checkCash({ ...closes, spendingCash: '105.501' }, free, open, false)).toHaveProperty('why');
  // 4.004 of the wallet is signed away: 66.250999 stay, and with Spending 171.760998. The next one leaves 171.754998.
  const less = (promised: string, now: string, wallet: string): SpendNow => ({
    ...free,
    promised,
    now,
    parts: of('105.5', wallet),
    split: of('105.51', wallet),
  });
  expect(checkCash(closes, less('4.004', '171.76', '66.25'), open, false)).toMatchObject({ payable: '171.76', promised: '4' });
  expect(checkCash(closes, less('4.01', '171.75', '66.24'), open, false)).toMatchObject({ payable: '171.75', promised: '4.01' });
  expect(checkCash(closes, less('4.006', '171.75', '66.24'), open, false)).toMatchObject({ payable: '171.75', promised: '4.01' });
  expect(checkCash(closes, less('4.006', '171.76', '66.24'), open, false)).toHaveProperty('why');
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
