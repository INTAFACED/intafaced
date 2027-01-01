/** The shops and invoices somebody paid, among their recent payments: from their own wallet as from Spending, each once. */
import { useCallback } from 'react';
import { rupiah } from '../../../base/rupiah.ts';
import type { Dec } from '../../../plug.ts';
import type { BankOrder } from '../../../plug/rooms/bank.ts';
import type { AbroadPaid, PayPart } from '../../../plug/rooms/pay.ts';
import type { PayItem } from '../../../plug/pay.ts';
import { fromMinor, useAsked } from '../family.tsx';
import { placeOf, STATE } from './abroad.tsx';

export interface ShopPaid {
  readonly id: string;
  readonly at: number;
  readonly shop: string;
  /** What the shop got, or what it was for, and what became of it before that. */
  readonly says: string;
  /** In dollars. */
  readonly amount: Dec;
  /** Nobody has it: it came back. */
  readonly back: boolean;
  /** Its receipt in this room. */
  readonly where: string;
}
const ofSpending = (o: BankOrder): ShopPaid => {
  const back = o.stage === 'returned',
    total = rupiah(o.minor);
  return {
    ...{ id: o.plan, shop: o.shop!, amount: fromMinor(o.debit), back, where: `shop/${o.plan}` },
    at: Number(o.leftMs ?? o.dueMs),
    says: o.stage === 'arrived' ? total : `${back ? 'Money back' : 'Paying'} · ${total}`,
  };
};
/** Our own till gets the dollars that stand beside it, so what it was for stands here. */
const saysOfSpend = ({ way, state, shop, total, sharedBy }: AbroadPaid): string =>
  [state === 'paid' ? '' : STATE[state], way === 'card' && total === shop ? '' : total, sharedBy ? `@${sharedBy}’s card` : '']
    .filter(Boolean)
    .join(' · ') || STATE.paid;
/** What never left is no payment, and one from the wallet stands in both lists under one number. */
export const shopsPaid = (spends: readonly (AbroadPaid & { readonly id: string })[], orders: readonly BankOrder[]): readonly ShopPaid[] => {
  const own = new Set(spends.map((one) => one.id));
  return [
    ...spends.map((one) => ({
      ...{ id: one.id, at: one.at, shop: one.shop, amount: one.amount, back: one.state === 'returned', where: placeOf(one) },
      says: saysOfSpend(one),
    })),
    ...orders.filter((o) => o.shop && !o.fromWallet && !own.has(o.plan) && o.leftMs && o.stage !== 'cancelled').map(ofSpending),
  ].sort((a, b) => b.at - a.at);
};
/** `lost`: a part of it can't be read, so nobody may take the list for all there is. Null: not read yet. */
export function useShopsPaid({ abroad, bank }: Pick<PayPart, 'abroad' | 'bank'>): { all: readonly ShopPaid[] | null; lost: boolean } {
  const spends = useAsked(
      useCallback(() => abroad.lately(), [abroad]),
      15_000,
    ),
    home = useAsked(
      useCallback(() => bank.home(), [bank]),
      15_000,
    ),
    lost = spends.lost !== null || home.lost !== null || home.is === null;
  return {
    all: (spends.is && home.is !== undefined) || lost ? shopsPaid(spends.is ?? [], home.is?.orders ?? []) : null,
    lost,
  };
}
/** Payments to people and to shops in one list, the newest first. */
export const together = (items: readonly PayItem[], shops: readonly ShopPaid[] | null): readonly (PayItem | ShopPaid)[] =>
  [...items, ...(shops ?? [])].sort((a, b) => b.at - a.at);
export const isShop = (one: PayItem | ShopPaid): one is ShopPaid => 'shop' in one;
