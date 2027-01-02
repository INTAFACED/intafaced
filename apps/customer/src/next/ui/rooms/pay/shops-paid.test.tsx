import { expect, it } from 'vitest';
import type { BankOrder } from '../../../plug/rooms/bank.ts';
import type { AbroadPaid } from '../../../plug/rooms/pay.ts';
import { dayOf } from '../../pay/more-words.ts';
import { shopsPaid } from './shops-paid.ts';

const spend = (id: string, some: Partial<AbroadPaid>): AbroadPaid & { id: string } => ({
  ...{ id, way: 'shop-sg', state: 'paid', final: true, amount: '5.05', ours: '0.09', refunded: '0', shop: id, total: 'SGD 6.40', at: 1 },
  ...some,
});
const order = (plan: string, some: Partial<BankOrder>): BankOrder =>
  ({ plan, id: `o-${plan}`, shop: plan, minor: '45000', debit: '243', dueMs: '1', leftMs: '2', stage: 'arrived', ...some }) as BankOrder;

const on = (day: number) => new Date(2026, 0, day, 12).getTime();
// Catches: a purchase that still stands there as paid after the shop gave some of it or all of it back.
it('says in the row how much came back and when', () => {
  const back = (amount: string, day: number) => ({ amount, at: on(day) });
  const row = (backs: AbroadPaid['backs'], more: Partial<AbroadPaid> = {}) =>
    shopsPaid([spend('till', { way: 'card', amount: '9', total: 'Coffee', ...(backs !== undefined && { backs }), ...more })], []).map(
      ({ says, amount, back: gone }) => [says, amount, gone],
    )[0];
  expect(row([])).toEqual(['Coffee', '9', false]);
  expect(row([back('3.33', 5)])).toEqual([`$3.33 refunded, ${dayOf(on(5))} · Coffee`, '9', false]);
  expect(row([back('3.33', 5), back('1.5', 6)])).toEqual([`$4.83 refunded, ${dayOf(on(6))} · Coffee`, '9', false]);
  expect(row([back('3.33', 5), back('5.67', 7)])).toEqual([`Refunded, ${dayOf(on(7))} · Coffee`, '9', true]);
  expect(row(null)).toEqual(['Coffee', '9', false]);
  // Straight from the wallet, without a card, it reads the same.
  expect(row([back('3.33', 5)], { way: 'till' })).toEqual([`$3.33 refunded, ${dayOf(on(5))} · Coffee`, '9', false]);
  expect(row(undefined, { sharedBy: 'ada' })).toEqual(['Coffee · @ada’s card', '9', false]);
});

// Catches: "Paying" for days beside a payment that the partner has said no to.
it('says in the row where dollars are that went straight to the partner', () => {
  const row = (dollars: 'there' | 'returning' | 'kept') =>
    shopsPaid([spend('till', { way: 'shop', state: 'held', total: 'Rp 45,000', straight: { dollars, backBy: null } })], [])[0]!;
  expect((['there', 'returning', 'kept'] as const).map((dollars) => [row(dollars).says, row(dollars).back])).toEqual([
    ['Paying · Rp 45,000', false],
    ['On its way back · Rp 45,000', false],
    ['Not paid · Rp 45,000', false],
  ]);
});

// Catches: a shop that is missing from the recent payments, or stands there twice, so that somebody pays it again or looks for a payment that never was.
it('has every shop once, from the wallet and from Spending, the newest first and each with its own receipt', () => {
  const list = shopsPaid(
    [
      spend('one', { at: 30 }),
      spend('back', { at: 20, state: 'returned' }),
      spend('rupiah', { at: 10, way: 'shop', total: 'Rp 45,000' }),
      spend('invoice', { at: 5, way: 'bill', total: '€5.00' }),
      spend('own card', { at: 4, way: 'card', total: 'Coffee' }),
      spend('their card', { at: 3, way: 'card', total: 'Rice', state: 'sending', sharedBy: 'ada' }),
      spend('untitled', { at: 2, way: 'card', total: 'untitled' }),
    ],
    [
      order('rupiah', { fromWallet: true }),
      order('spent', { leftMs: '25' }),
      order('invoice', { shop: undefined, reference: 'INV-91', fromWallet: true }),
      order('going', { leftMs: '15', stage: 'on_way' }),
      order('called off', { stage: 'cancelled' }),
      order('waits', { leftMs: undefined, stage: 'waiting' }),
      order('no shop', { shop: undefined, reference: 'INV-1' }),
    ],
  );
  expect(list.map(({ id, says, amount, back, where }) => [id, says, amount, back, where])).toEqual([
    ['one', 'SGD 6.40', '5.05', false, 'shop/from-wallet-one'],
    ['spent', 'Rp 45,000', '2.43', false, 'shop/spent'],
    ['back', 'Money back · SGD 6.40', '5.05', true, 'shop/from-wallet-back'],
    ['going', 'Paying · Rp 45,000', '2.43', false, 'shop/going'],
    ['rupiah', 'Rp 45,000', '5.05', false, 'shop/rupiah'],
    ['invoice', '€5.00', '5.05', false, 'invoice/invoice'],
    ['own card', 'Coffee', '5.05', false, 'shop/from-wallet-own card'],
    ['their card', 'Paying · Rice · @ada’s card', '5.05', false, 'shop/from-wallet-their card'],
    ['untitled', 'Paid', '5.05', false, 'shop/from-wallet-untitled'],
  ]);
});
