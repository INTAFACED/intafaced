import type { SpendingRow } from '@intafaced/contracts/bank-spending-procedures';
import { describe, expect, it } from 'vitest';
import { dec, str } from '../../../data/decimal';
import { dayDate } from '../../../shared/time';
import { moveAmounts, outcomeOf } from '../../ui/columns/outcome';
import { rowsOf } from './activity';
import { movedOf, type Lists } from './moved';
import { moveOf, movesOf } from './moves';
import { NOTHING, partsOf } from './past';
import { spentOf } from './spent';

const AT = Date.parse('2026-12-31T04:00:00Z');
const DUE = AT + 2 * 86_400_000;
const row = (more: Partial<SpendingRow>): SpendingRow => ({
  id: 'card:1:a',
  kind: 'card',
  atMs: String(AT),
  name: 'Corner Café',
  asset: 'USDC',
  cents: '450',
  gone: '450',
  waits: '0',
  stage: 'paid',
  reference: null,
  ...more,
});
const lists = (spent: readonly SpendingRow[]): Lists => ({
  address: '0xann',
  fills: [],
  funding: [],
  arrivals: [],
  landings: [],
  left: [],
  departed: [],
  apart: [],
  passed: [],
  own: [],
  spent: spent.map(spentOf),
  door: null,
});
const line = (more: Partial<SpendingRow>) => {
  const [one, second] = movedOf(lists([row(more)]));
  if (!one || second) throw new Error('one payment has to be one line');
  return { one, move: moveOf(one, AT + 40 * 86_400_000) };
};

describe('what was paid from Spending', () => {
  it.each([
    ['GBP', '200', '£2.00'],
    ['EUR', '225', '€2.25'],
    ['IDR', '40000', 'Rp 40,000'],
    ['USD', '250', '$2.50'],
  ] as const)('keeps the %s delivery distinct from the debit in Spending', (currency, minor, received) => {
    const bank = { kind: 'bank', name: 'Cottage', cents: '250', gone: '250', currency, minor } as const;
    const { move, one } = line(bank);
    expect(one.amount).toBe('-2.5');
    expect(outcomeOf(move)).toMatchObject({ line: `Cottage received ${received}`, figure: received, under: 'You paid $2.50, no fee' });
    expect(moveAmounts(move)).toEqual([
      ['Left', '$2.50'],
      ['Fee', 'None'],
      ['Arrived', received, true],
    ]);
    expect(outcomeOf(line({ ...bank, stage: 'on_way' }).move).line).toBe(`${received} to Cottage`);
    expect(outcomeOf(line({ ...bank, stage: 'returned', gone: '0' }).move).line).toBe('$2.50 back from Cottage');
  });

  it('says what of a shop’s payment is ours, and takes the same share of it back with a refund', () => {
    const shop = { kind: 'shop', name: 'Kopi Satu', cents: '247', gone: '247', currency: 'IDR', minor: '45000', ours: '4' } as const;
    expect(outcomeOf(line(shop).move).under).toBe('You paid $2.47, including the $0.04 fee');
    expect(moveAmounts(line(shop).move)).toContainEqual(['Fee', '$0.04']);
    for (const [more, fee] of [
      [{ stage: 'on_way', gone: '0', waits: '247' }, '0.04'],
      [{ stage: 'partly_returned', gone: '124' }, '0.03'],
      [{ stage: 'returned', gone: '0' }, '0'],
      [{ stage: 'released', gone: '0' }, '0'],
      // What they get for a first bill takes nothing of ours along.
      [{ stage: 'partly_returned', cents: '16521', gone: '15712', firstBack: '809', ours: '324' }, '3.24'],
      [{ stage: 'partly_returned', gone: '118', firstBack: '6' }, '0.03'],
      [{ ours: null }, '0'],
    ] as const)
      expect(line({ ...shop, ...more }).move.fee).toBe(fee);
    // Its line in Activity names the same fee, and what it did to all they have stays the whole price.
    const { one } = line(shop);
    expect(one.amount).toBe('-2.47');
    expect(rowsOf([one], () => null, [])[0]).toMatchObject({ fee: '0.04', effect: '-2.47', paidFor: 'shops' });
    expect(line({ ...shop, stage: 'returned', gone: '0' }).one.fee).toBeNull();
    expect(line({ ...shop, stage: 'set_aside', gone: '0', waits: '247' }).one.fee).toBeNull();
  });

  // Catches: somebody who paid a café with their phone reads that they made a bank transfer.
  it('says of a shop that it was paid there by QRIS, and what the shop gave back', () => {
    const shop = {
      kind: 'shop',
      name: 'Kopi Satu',
      cents: '247',
      gone: '247',
      currency: 'IDR',
      minor: '45000',
      dueMs: String(AT),
    } as const;
    for (const [more, words, under, stands, step] of [
      [{}, 'Paid Kopi Satu', 'Paid at the shop by QRIS', 'arrived', 'Paid at the shop by QRIS'],
      [
        { stage: 'partly_returned', gone: '166' },
        'Paid Kopi Satu',
        'Paid at the shop by QRIS, the shop gave back $0.81',
        'arrived',
        'The shop gave back $0.81',
      ],
      [
        { stage: 'returned', gone: '0' },
        '$2.47 came back from Kopi Satu',
        'Paid at the shop by QRIS, and the shop gave it back',
        'came back',
        'The shop gave it back',
      ],
      // The shop gave nothing back here, so nobody reads that it did.
      [
        { stage: 'returned', gone: '0', undone: 'elsewhere' },
        '$2.47 for Kopi Satu came back',
        'At the shop by QRIS, you paid another way, so it came back',
        'came back',
        'You paid another way, so it came back',
      ],
      [
        { stage: 'returned', gone: '0', undone: 'unpaid' },
        '$2.47 for Kopi Satu came back',
        'At the shop by QRIS, the shop couldn’t be paid, so it came back',
        'came back',
        'The shop couldn’t be paid, so it came back',
      ],
      [{ stage: 'on_way' }, 'Payment to Kopi Satu', 'At the shop by QRIS, the payment is being checked', 'moving', 'Reaches Kopi Satu'],
      [{ stage: 'review' }, 'Payment to Kopi Satu', 'At the shop by QRIS, the payment is being checked', 'asking', null],
      [
        { stage: 'released', gone: '0' },
        '$2.47 wasn’t taken by Kopi Satu',
        'At the shop by QRIS, it is free again',
        'came back',
        'Free again',
      ],
      [{ stage: 'set_aside', gone: '0', waits: '247' }, 'Set aside for Kopi Satu', 'At the shop by QRIS, not sent yet', 'moving', null],
    ] as const) {
      const { one, move } = line({ ...shop, ...more });
      expect([one.words, one.more, move.state]).toEqual([words, under, stands]);
      if (step) expect(move.steps.at(-1)!.words).toBe(step);
      expect(`${one.more} ${move.now.words} ${move.steps.map((s) => s.words).join(' ')}`).not.toMatch(/bank/i);
      expect(move.bankDelivery).toEqual({ currency: 'IDR', minor: '45000' });
    }
    const unpaid = line({ ...shop, stage: 'returned', gone: '0', undone: 'unpaid' });
    expect(unpaid.move.steps.map((s) => s.words)).not.toContain('Paid at the shop by QRIS');
    for (const [undone, under] of [
      ['elsewhere', 'You paid another way, so it came back'],
      ['unpaid', 'The shop couldn’t be paid, so it came back'],
    ] as const)
      expect(outcomeOf(line({ ...shop, stage: 'returned', gone: '0', undone }).move)).toEqual({
        lead: 'Back in Spending',
        figure: '$2.47',
        under,
        line: '$2.47 for Kopi Satu came back',
      });
    expect(outcomeOf(line({ ...shop, stage: 'returned', gone: '0' }).move).lead).toBe('Kopi Satu gave it back');
    for (const stage of ['on_way', 'review'] as const)
      expect(line({ ...shop, stage }).move.now.words).toBe('The payment is being checked. Don’t pay it again.');
  });

  it('does not describe the dollar debit as the delivery when the bank supplied no currency', () => {
    const { move } = line({ kind: 'bank', name: 'Cottage', cents: '250', gone: '250' });
    expect(outcomeOf(move).lead).toBe('Left Spending');
    expect(moveAmounts(move)).toContainEqual(['Arrived', null, true]);
  });

  it.each([
    [
      { stage: 'held', gone: '0', waits: '450' },
      'on its way',
      'Payment to Corner Café',
      'By card, held until the shop takes it',
      '-4.5',
      'moving',
    ],
    [{ stage: 'paid' }, 'done', 'Paid Corner Café', 'By card', '-4.5', 'arrived'],
    [{ stage: 'partly_returned', gone: '300' }, 'done', 'Paid Corner Café', 'By card, $1.50 came back', '-3', 'arrived'],
    [{ stage: 'returned', gone: '0' }, 'done', '$4.50 came back from Corner Café', 'By card', null, 'came back'],
    [{ stage: 'released', gone: '0' }, 'failed', '$4.50 wasn’t taken by Corner Café', 'By card, it is free again', null, 'came back'],
    [
      { kind: 'bill', name: 'Rent', cents: '12000', gone: '0', stage: 'cancelled' },
      'failed',
      '$120.00 for Rent was called off',
      'A bill, from Spending, it is free again',
      null,
      'stopped',
    ],
    [{ stage: 'review' }, 'on its way', 'Payment to Corner Café', 'By card, the bank is looking into it', '-4.5', 'asking'],
    [{ name: null }, 'done', 'Paid a shop', 'By card', '-4.5', 'arrived'],
    [
      { kind: 'bill', name: 'Rent', cents: '80000', gone: '0', waits: '80000', stage: 'set_aside' },
      'on its way',
      'Set aside for Rent',
      'A bill, from Spending, not sent yet',
      '-800',
      'moving',
    ],
    [
      {
        kind: 'bill',
        name: 'Rent',
        cents: '80000',
        gone: '0',
        waits: '80000',
        stage: 'set_aside',
        dueMs: String(DUE),
      },
      'on its way',
      `Set aside for Rent, due ${dayDate(DUE)}`,
      'A bill, from Spending, not sent yet',
      '-800',
      'moving',
    ],
    [
      { kind: 'bank', name: 'Studio', cents: '21005', gone: '21005', stage: 'on_way', reference: 'INV-7' },
      'on its way',
      'Payment to Studio',
      'By bank transfer, reference INV-7',
      '-210.05',
      'moving',
    ],
    [{ kind: 'arrival', name: null, cents: '10000', gone: '-10000' }, 'done', 'Received by bank', 'Into Spending', '100', 'arrived'],
    [
      { kind: 'arrival', name: null, cents: '700', gone: '-700', stage: 'review' },
      'done',
      'Received by bank',
      'Into Spending. The sending bank has asked for it back',
      '7',
      'arrived',
    ],
    [
      { kind: 'arrival', name: null, cents: '800', gone: '0', stage: 'review' },
      'on its way',
      'A payment by bank is being checked',
      'Into Spending, the bank is looking into it',
      null,
      'asking',
    ],
    [
      { kind: 'arrival', name: null, cents: '500', gone: '0', stage: 'returned' },
      'failed',
      '$5.00 by bank was taken back',
      'Into Spending',
      null,
      'came back',
    ],
    [{ kind: 'sale', gone: '-450' }, 'done', 'A sale by card', 'At Corner Café', '4.5', 'arrived'],
    [{ kind: 'sale', gone: '-450', name: null }, 'done', 'A sale by card', 'Into Spending', '4.5', 'arrived'],
    [{ kind: 'sale', gone: '0', stage: 'returned' }, 'done', '$4.50 from a sale was given back', 'At Corner Café', null, 'came back'],
  ] as const)('%j is told as it stands', (more, state, words, under, amount, stands) => {
    const { one, move } = line(more);
    expect([one.state, one.words, one.more, one.amount]).toEqual([state, words, under, amount]);
    // The line and the balance say the same: only what left is taken from Spending. What waits there still stands in its balance.
    const left = amount === null || 'waits' in more ? [] : [['spending', 'USDC', amount]];
    expect(one.legs.map((leg) => [leg.where, leg.asset, str(leg.amount)])).toEqual(left);
    // A bill waits for weeks without being late, and nobody is told not to send it again.
    expect([move.state, move.late, move.id]).toEqual([stands, false, one.id]);
    expect(JSON.stringify(move)).not.toMatch(/address you|network|confirmation/i);
  });

  // Catches: rent set aside for next month told as gone, beside a balance that still has it: a past that was richer than it was.
  it('changes no worth while the money still waits in Spending', () => {
    const past = (more: Partial<SpendingRow>) => {
      const { one } = line({ kind: 'bill', name: 'Rent', cents: '80000', ...more });
      return partsOf(one, () => null);
    };
    expect(past({ stage: 'set_aside', gone: '0', waits: '80000' })).toEqual(NOTHING);
    expect(past({ stage: 'on_way', gone: '80000' })).toEqual({ ...NOTHING, withdrawals: dec('-800') });
  });
  // A shop that took a part and holds the rest.
  it('takes only the part that a shop has', () => {
    const { one } = line({ stage: 'held', gone: '150', waits: '300' });
    expect([one.amount, ...one.legs.map((leg) => str(leg.amount))]).toEqual(['-4.5', '-1.5']);
  });

  // Catches: a payment that is still held or set aside, told as paid.
  it('says "paid" and "received" only once it is', () => {
    for (const stage of ['held', 'set_aside', 'on_way', 'review', 'released', 'cancelled', 'returned'] as const)
      expect(`${line({ stage }).one.words} ${line({ stage }).one.more}`).not.toMatch(/\bpaid\b|\breceived\b/i);
  });
  // Catches: a bill that is set aside for later, told as leaving now (#23440). A shop at its till is paid at once.
  it('gives the last step of a bill that waits its day, and not "now"', () => {
    const last = (more: Partial<SpendingRow>) => line({ stage: 'set_aside', gone: '0', waits: '450', ...more }).move.steps.at(-1);
    const bill = { kind: 'bill', name: 'Rent' } as const;
    expect(last({ ...bill, dueMs: String(DUE) })).toEqual({ words: 'It goes to Rent', at: null, state: 'next', due: dayDate(DUE) });
    expect(last(bill)).toEqual({ words: 'It goes to Rent', at: null, state: 'next' });
    expect(last({ kind: 'shop', dueMs: String(DUE) })).toMatchObject({ state: 'now' });
  });
  it('is the same line from its hold to its refund', () => {
    const ids = (['held', 'paid', 'partly_returned', 'returned'] as const).map((stage) => line({ stage }).one.id);
    expect(new Set(ids).size).toBe(1);
  });
  it('names who was paid on its own page', () => {
    expect(outcomeOf(line({ stage: 'paid' }).move)).toMatchObject({
      lead: 'Corner Café received',
      figure: '$4.50',
      under: 'You paid $4.50, no fee',
    });
    expect(outcomeOf(line({ stage: 'held' }).move).lead).toBe('Corner Café should receive');
  });
  // Catches: a shop that was paid and gave the money back, told as one that never got it, and a payment nobody took told as given back.
  it('tells a refund apart from money that never left', () => {
    const page = (more: Partial<SpendingRow>) => {
      const { lead, under, line: said } = outcomeOf(line(more).move);
      return [lead, under, said];
    };
    expect(page({ stage: 'returned', gone: '0' })).toEqual([
      'Corner Café gave it back',
      'All of it is back',
      '$4.50 back from Corner Café',
    ]);
    expect(page({ stage: 'released', gone: '0' })).toEqual([
      'Still in Spending',
      'Corner Café received nothing',
      'Not sent: $4.50 to Corner Café',
    ]);
    expect(page({ kind: 'arrival', name: null, stage: 'returned', gone: '0' })).toEqual([
      'Taken back',
      'The bank it came from took it back',
      '$4.50 was taken back',
    ]);
  });
  // Catches: a sale that is being given back told as gone while the money still stands in the seller's Spending.
  it('keeps a sale in Spending until it has gone back', () => {
    const { one, move } = line({ kind: 'sale', gone: '-450', waits: '450', stage: 'held' });
    expect([one.state, one.more, ...one.legs.map((leg) => str(leg.amount))]).toEqual([
      'done',
      'At Corner Café, it is going back to who paid',
      '4.5',
    ]);
    expect([move.state, move.now.where, move.arrives]).toEqual(['arrived', 'spending', '4.5']);
  });
  it('stands beside everything else, the open ones first', () => {
    const all = movesOf(movedOf(lists([row({ id: 'a', stage: 'paid', atMs: String(AT + 5) }), row({ id: 'b', stage: 'held' })])), AT + 10);
    expect(all.map((one) => one.id)).toEqual(['spent:b', 'spent:a']);
  });
});
