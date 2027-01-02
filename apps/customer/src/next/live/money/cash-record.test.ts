import { expect, it } from 'vitest';
import { dec } from '../../../data/decimal';
import { cashRecord } from './cash-record';

const day = '2027-01-01',
  at = Date.parse(day + 'T12:00:00Z');
const bank = {
  held: true as const,
  day,
  opening: '1',
  closing: '134.15',
  fromAside: [],
  changes: [
    { id: 'payday', kind: 'came', amount: '950', name: null, ref: { is: 'network' as const, transaction: 'friday' } },
    { id: 'rent', kind: 'bill_aside', amount: '-800', name: 'Rent', ref: null },
    { id: 'coffee', kind: 'card_held', amount: '-4.50', name: 'Cafe', ref: null },
    { id: 'lunch', kind: 'card_held', amount: '-12.35', name: 'Lunch', ref: null },
  ].map((item, i) => ({ ...item, at: new Date(at + 2 * i).toISOString() })),
};
const emptySpending = { held: true as const, day, opening: '0', closing: '0', changes: [], fromAside: [] };
const chain = {
  day,
  opens: { block: '1', at: '2026-12-31T23:59:59Z', wallet: '0', worth: '0' },
  closes: { block: '11', at: '2027-01-01T12:01:00Z', wallet: '105', worth: '396.69' },
  earned: '0.03',
};
type Movement = NonNullable<Parameters<typeof cashRecord>[3]>[number];
const move = (id: string, amount: string, words: string, save = '0'): Movement => ({
  id,
  at: id === 'withdraw' ? at + 1 : at + 7,
  kind: 'own',
  where: 'wallet',
  to: null,
  state: 'done',
  words,
  legs: [
    { where: 'wallet', asset: 'USDC', amount: dec(amount)! },
    { where: 'savings', asset: 'USDC', amount: dec(save)! },
  ],
});
const rows: Movement[] = [
  {
    ...move('payday', '0', 'To Spending'),
    where: 'trading',
    to: 'spending',
    legs: [{ where: 'spending', asset: 'USDC', amount: dec('950')! }],
    proof: { words: 'Reference', link: null, value: 'friday' },
  },
  move('withdraw', '999', 'From trading'),
  move('noodles', '-4.53', 'Paid a friend'),
  move('cocoa', '2.19', 'Request paid'),
  move('save', '-896.66', 'To savings', '896.66'),
  move('refill', '500', 'From savings', '-500'),
  move('dinner', '-500', 'Dinner'),
  move('guide', '5', 'Field guide'),
];
const check = (activity: Movement[]) => cashRecord(day, bank, chain, activity, 'Base');
it('reconciles a trader’s day against the three independent closings, never counting a refill as income', () => {
  const report = check(rows);
  if (!('statement' in report)) throw Error(JSON.stringify(report));
  expect(report.statement).toMatchObject({
    openingCash: '1',
    closingCash: '635.84',
    walletCash: '105',
    spendingCash: '134.15',
    savingsCash: '396.69',
  });
  expect(report.statement.changes.map((c) => c.amount)).toEqual([
    '950',
    '999',
    '-800',
    '-4.5',
    '-12.35',
    '-4.53',
    '2.19',
    '-500',
    '5',
    '0.03',
  ]);
  expect(report.statement.changes[0]?.words).toBe('From trading');
});
it('withholds every sum when a line goes missing or is counted twice, even two opposite duplicates', () => {
  expect(check(rows.filter((m) => m.id !== 'guide'))).toMatchObject({ why: expect.stringContaining('wallet') });
  expect(check([...rows, rows[1]!])).toMatchObject({ why: expect.stringContaining('twice') });
  expect(check([...rows, rows[4]!, rows[5]!])).toMatchObject({ why: expect.stringContaining('twice') });
  expect(cashRecord(day, { ...bank, changes: bank.changes.slice(1) }, chain, rows, 'Base')).toMatchObject({
    why: expect.stringContaining('Spending'),
  });
  expect(cashRecord(day, { ...bank, changes: [...bank.changes, bank.changes[1]!] }, chain, rows, 'Base')).toMatchObject({
    why: expect.stringContaining('twice'),
  });
});
it('never uses a balance to fill in a missing opening, an unknown day, or unknown savings earnings', () => {
  for (const side of [null, { ...chain, day: '2026-12-31' }, { ...chain, closes: null }]) {
    expect(cashRecord(day, bank, side, rows, 'Base')).toHaveProperty('why');
  }
  for (const side of [
    { ...chain, opens: null, earned: null },
    { ...chain, earned: null },
  ])
    expect(cashRecord(day, bank, side, rows, 'Base')).not.toHaveProperty('statement');
  expect(cashRecord(day, null, chain, rows, 'Base')).toHaveProperty('why');
  expect(cashRecord(day, bank, chain, null, 'Base')).toHaveProperty('why');
});
// Catches: a known day of moves withheld because the network forgot the midnight before it, or a total made up for that day.
it('still tells the moves of a day whose midnight nobody can read, with no total, and not when one is missing', () => {
  const unread = { ...chain, opens: null, earned: null };
  const told = cashRecord(day, bank, unread, rows, 'Base');
  if (!('moves' in told)) throw Error(JSON.stringify(told));
  expect(told.moves).toMatchObject({ day, opening: 'unread', interestUnread: true, fromAside: [] });
  expect(told.moves.changes.map((c) => c.amount)).toEqual(['950', '999', '-800', '-4.5', '-12.35', '-4.53', '2.19', '-500', '5']);
  for (const sum of ['openingCash', 'closingCash']) expect(told.moves).not.toHaveProperty(sum);
  const never = { ...unread, closes: { ...chain.closes, wallet: '5', worth: '0' } };
  const sale = cashRecord(day, emptySpending, never, [move('guide', '5', 'Field guide')], 'Base');
  expect(sale).toMatchObject({ moves: { changes: [{ amount: '5' }] } });
  expect(sale).not.toHaveProperty('moves.interestUnread');
  // More came in than lies there, so something that went out isn't in Activity yet.
  expect(cashRecord(day, emptySpending, never, [move('guide', '6', 'Field guide')], 'Base')).toHaveProperty('why');
  expect(cashRecord(day, { ...bank, changes: bank.changes.slice(1) }, unread, rows, 'Base')).toHaveProperty('why');
  expect(cashRecord(day, bank, unread, [...rows, rows[1]!], 'Base')).toHaveProperty('why');
});
it('keeps a bill paid from yesterday’s reserve beside the sum and preserves a fractional day of interest', () => {
  const prior = { ...bank, opening: '134.15', changes: [], fromAside: [bank.changes[1]!] };
  const c = {
    ...chain,
    opens: chain.closes,
    closes: { block: '11', at: '2027-01-01T12:01:00Z', wallet: '105', worth: '396.696' },
    earned: '0.006',
  };
  const result = cashRecord(day, prior, c, [], 'Base');
  expect(result).toMatchObject({
    statement: {
      openingCash: '635.84',
      closingCash: '635.84',
      fromAside: [{ amount: '-800' }],
      underCent: true,
      changes: [],
    },
  });
});

it('cancels only a transfer with the same reference, leaving its fee and a separate payment of the same size', () => {
  const arrived = move('spending:one', '19', 'From Spending');
  const sent: Movement = {
    ...arrived,
    where: 'spending',
    to: 'wallet',
    legs: [...arrived.legs, { where: 'spending', asset: 'USDC', amount: dec('-20')! }],
  };
  const transfer = {
    ...bank.changes[1]!,
    id: 'out',
    amount: '-20',
    kind: 'own_wallet',
    name: null,
    ref: { is: 'own_move' as const, id: 'one' },
  };
  const other = { ...transfer, kind: 'sent', id: 'friend', ref: null, name: 'A friend' };
  const today = { ...bank, opening: '40', closing: '0', changes: [other, transfer] };
  const readings = { ...chain, closes: { ...chain.closes, wallet: '19', worth: '0' }, earned: '0' };
  expect(cashRecord(day, today, readings, [sent], 'Base')).toMatchObject({
    statement: { changes: [{ words: 'Paid · A friend', amount: '-20' }, { amount: '-1' }], closingCash: '19' },
  });
  expect(cashRecord(day, { ...today, changes: [other, { ...transfer, ref: null }] }, readings, [sent], 'Base')).toMatchObject({
    statement: { changes: expect.arrayContaining([{ id: 'spending:one', words: 'From Spending', amount: '19', at: sent.at }]) },
  });
  expect(
    cashRecord(day, today, { ...readings, closes: { ...readings.closes, at: new Date(at).toISOString() } }, [sent], 'Base'),
  ).toHaveProperty('why');
});

it('says of a shop that it was paid there by QRIS, and what came back from it', () => {
  const at = '2027-01-01T09:00:00.000Z';
  const line = (id: string, kind: string, amount: string) => ({ id, at, kind, amount, name: 'Kopi Satu', ref: null });
  const shops = {
    ...bank,
    opening: '40',
    closing: '38',
    changes: [line('a', 'shop_aside', '-3'), line('b', 'shop_back', '1')],
    fromAside: [],
  };
  const still = { ...chain, closes: chain.opens, earned: '0' };
  expect(cashRecord(day, shops, still, [], 'Base')).toMatchObject({
    statement: {
      changes: [
        { words: 'Shop payment by QRIS · Kopi Satu', amount: '-3' },
        { words: 'Given back by the shop · Kopi Satu', amount: '1' },
      ],
    },
  });
});

it('requires a confirmed empty Spending day even if the other balances add up without it', () => {
  const untouched = { ...chain, closes: chain.opens, earned: '0' };
  expect(cashRecord(day, { held: false }, untouched, [], 'Base')).toEqual({ why: 'Spending history is unavailable.' });
  expect(cashRecord(day, emptySpending, untouched, [], 'Base')).toMatchObject({ statement: { openingCash: '0', closingCash: '0' } });
});

it('counts wallet and savings alone only when the bank confirms there is no account and Activity agrees', () => {
  const absent = { held: false, noAccount: true } as const;
  const wallet = { ...chain, opens: { ...chain.opens, wallet: '100', worth: '396.66' } };
  const sale = [move('guide', '5', 'Field guide')];
  expect(cashRecord(day, absent, wallet, sale, 'Base')).toMatchObject({
    statement: {
      openingCash: '496.66',
      closingCash: '501.69',
      spendingCash: '0',
      walletCash: '105',
      savingsCash: '396.69',
      changes: [{ amount: '5' }, { words: 'Savings earned', amount: '0.03' }],
    },
  });
  for (const missing of [null, { held: false } as const])
    expect(cashRecord(day, missing, wallet, sale, 'Base')).toEqual({ why: 'Spending history is unavailable.' });
  expect(cashRecord(day, absent, wallet, [rows[0]!, ...sale], 'Base')).toEqual({ why: 'Waiting for Spending and Activity to agree.' });
  expect(cashRecord(day, absent, null, sale, 'Base')).toHaveProperty('why');
  expect(cashRecord(day, absent, wallet, [], 'Base')).toHaveProperty('why');
});

it('counts a late withdrawal when the wallet receives it even across midnight', () => {
  const start = Date.parse(day + 'T00:00:00Z');
  const request: Movement = {
    ...move('after', '999', 'Moved to wallet'),
    at: start - 5,
    where: 'trading',
    to: 'wallet',
    proof: { words: 'Receipt', link: null, value: 'AB' },
  };
  const settled = [{ hash: 'ab', at: start }];
  const received = { ...chain, closes: { ...chain.closes, wallet: '999', worth: '0' }, earned: '0' };
  const bank = emptySpending;
  expect(cashRecord(day, bank, received, [request], 'Base', settled)).toMatchObject({
    statement: { openingCash: '0', closingCash: '999', changes: [{ words: 'From trading to wallet', amount: '999', at: start }] },
  });
  const previous = '2026-12-31';
  expect(
    cashRecord(
      previous,
      { ...bank, day: previous },
      { ...received, day: previous, closes: { ...chain.opens, wallet: '0', worth: '0' } },
      [request],
      'Base',
      settled,
    ),
  ).toMatchObject({ statement: { changes: [], closingCash: '0' } });
});

it('after midnight, keeps the available cent of interest without calling the fraction a loss', () => {
  const saved = {
    day,
    opens: { ...chain.opens, wallet: '100', worth: '899.00006' },
    closes: { ...chain.closes, wallet: '100', worth: '899.019694' },
    earned: '0.019634',
  };
  expect(cashRecord(day, emptySpending, saved, [], 'Base')).toMatchObject({
    statement: { openingCash: '999', closingCash: '999.01', changes: [{ words: 'Savings earned', amount: '0.01' }] },
  });
  const kept = { ...chain, closes: { ...chain.closes, wallet: '100', worth: '898.999999' }, earned: '-0.000001' };
  expect(
    cashRecord(day, emptySpending, kept, [move('arrival', '999', 'From trading'), move('save', '-899', 'To savings', '899')], 'Base'),
  ).toMatchObject({
    statement: {
      openingCash: '0',
      closingCash: '998.99',
      changes: [{ amount: '999' }, { words: 'Rounding · Pay uses whole cents', amount: '-0.01' }],
    },
  });
});

it('waits for a later block with the very same time, even if two payments cancel out', () => {
  const when = Date.parse(chain.closes.at);
  const pending = { ...chain, closes: { ...chain.closes, wallet: '0', worth: '0' }, earned: '0' };
  const pair = ['in', 'out'].map((id, i) => ({ ...move(id, i ? '5' : '-5', id), proof: { words: 'Receipt', value: id, link: null } }));
  const receipts = pair.map((m) => ({ at: when, hash: m.id, block: 12 }));
  const read = (block: string) =>
    cashRecord(day, emptySpending, { ...pending, closes: { ...pending.closes, block } }, pair, 'Base', receipts);
  expect(read('11')).toEqual({ why: expect.stringContaining('latest transfer') });
  expect(read('12')).toMatchObject({ statement: { through: when, closingCash: '0', changes: [{ amount: '-5' }, { amount: '5' }] } });
});

type Day = Extract<NonNullable<Parameters<typeof cashRecord>[1]>, { held: true }>;
// Catches: a closing balance a cent under "You can spend", because each place was rounded down for itself (#23182).
it('rounds the day down once, with the cent that two places hold together', () => {
  const both = {
    ...chain,
    opens: { ...chain.opens, wallet: '70.254999', worth: '0' },
    closes: { ...chain.closes, wallet: '70.254999', worth: '0' },
    earned: '0',
  };
  const spending = (opening: string, closing: string, changes: Day['changes'] = []) => ({ ...bank, opening, closing, changes });
  // Nothing moved, so no line stands there, and no rounding either.
  expect(cashRecord(day, spending('105.509999', '105.509999'), both, [], 'Base')).toMatchObject({
    statement: {
      openingCash: '175.76',
      closingCash: '175.76',
      changes: [],
      spendingCash: '105.509999',
      walletCash: '70.254999',
      savingsCash: '0',
    },
  });
  // 100.5 and 70.254999 began the day with 170.754999, and 5.009999 came in.
  const came = { ...bank.changes[1]!, id: 'came', kind: 'came', amount: '5.009999', name: null };
  expect(cashRecord(day, spending('100.5', '105.509999', [came]), both, [], 'Base')).toMatchObject({
    statement: { openingCash: '170.75', closingCash: '175.76', changes: [{ amount: '5.01' }] },
  });
});
