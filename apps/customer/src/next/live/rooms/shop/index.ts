import {
  BANK_PAY_TILL,
  BANK_PAY_TILL_BOOK,
  BANK_PAY_TILL_CLOSE,
  BANK_PAY_TILL_DAYS,
  BANK_PAY_TILL_ENTER,
  BANK_PAY_TILL_FIRE,
  BANK_PAY_TILL_GUESTS,
  BANK_PAY_TILL_HIRE,
  BANK_PAY_TILL_LEAVE,
  BANK_PAY_TILL_OFFER,
  BANK_PAY_TILL_REFUND,
  BANK_PAY_TILL_SALES,
  BANK_PAY_TILL_SHOP,
  BANK_PAY_TILL_VOID,
} from '@intafaced/contracts/bank-pay-procedures';
import type { ShopPart } from '../../../plug/rooms/shop.ts';
import type { CheckoutDeps } from '../checkout-deps.ts';

/** Selling for rupiah. What comes in is the bank's to say, and nothing here knows what a customer paid with. */
export function createShop({ api, userId }: Pick<CheckoutDeps, 'api' | 'userId'>): ShopPart {
  /** An answer that comes after somebody else has signed in is thrown away. */
  async function asMe<T>(ask: () => Promise<T>): Promise<T> {
    const user = userId.read(),
      said = await ask();
    if (!user || userId.read() !== user) throw new Error('Open the shop again for this account.');
    return said;
  }
  const isFrozen = (code?: string): boolean => code === 'bank.account_frozen_self' || code === 'bank.security_locked';
  return {
    owner: userId,
    async open(shop) {
      const open = await asMe(() => api().call(BANK_PAY_TILL_SHOP, shop));
      if (open.ok) return;
      throw new Error(isFrozen(open.code) ? 'Your account is frozen, so the shop stays as it is.' : 'Not saved yet. Press again.');
    },
    async sell(sale) {
      const made = await asMe(() => api().call(BANK_PAY_TILL, sale));
      if (made.ok) return;
      if (made.code === 'bank.till_split_over') throw new Error('That is more than what is left of this bill.');
      throw new Error(
        isFrozen(made.code) ? 'Your account is frozen, so no new code opens.' : 'No code yet. Press again: it stays one sale.',
      );
    },
    async cancel(id) {
      const off = await asMe(() => api().call(BANK_PAY_TILL_VOID, { id }));
      if (!off.ok) throw new Error('Not cancelled yet, so it can still be paid. Press again.');
    },
    async giveBack(refund) {
      const back = await asMe(() => api().call(BANK_PAY_TILL_REFUND, refund));
      if (back.ok) return back.data.state;
      if (back.code === 'bank.shop_refund_refused') throw new Error(back.message || 'This can’t be given back. Nothing has moved.');
      throw new Error(
        isFrozen(back.code) ? 'Your account is frozen, so nothing goes back.' : 'No answer yet. Press again: it goes back only once.',
      );
    },
    async guests() {
      const read = await asMe(() => api().call(BANK_PAY_TILL_GUESTS, undefined));
      if (!read.ok) throw new Error('This can’t be read right now.');
      return read.data;
    },
    async offer({ on, from, to, zone, most }) {
      const set = await asMe(() => api().call(BANK_PAY_TILL_OFFER, { on, from, to, zone, most }));
      if (set.ok) return;
      if (isFrozen(set.code)) throw new Error('Your account is frozen, so this can’t be switched on.');
      throw new Error(on ? 'Not saved yet. Press again.' : 'Not stopped yet. Press again.');
    },
    async book() {
      const read = await asMe(() => api().call(BANK_PAY_TILL_DAYS, undefined));
      if (!read.ok) throw new Error('The book can’t be read right now.');
      return read.data;
    },
    async closeDay(id) {
      const done = await asMe(() => api().call(BANK_PAY_TILL_CLOSE, { id }));
      if (done.ok) return done.data;
      throw new Error(done.code === 'bank.till_day_open' && done.message ? done.message : 'Not closed yet. Press again: it stays one day.');
    },
    async file(of, shop) {
      const { bookFile, monthOf, named } = await import('./file'),
        month = 'month' in of ? monthOf(of.month) : null,
        lines = await asMe(() =>
          api().call(BANK_PAY_TILL_BOOK, 'day' in of ? { day: of.day } : { fromMs: String(month!.from), toMs: String(month!.to) }),
        );
      if (!lines.ok)
        throw new Error(lines.code === 'bank.till_book_long' && lines.message ? lines.message : 'The file can’t be made right now.');
      return {
        name: named(shop, 'day' in of ? `day-${of.day}` : month!.name),
        type: 'text/csv;charset=utf-8',
        text: bookFile(lines.data),
      };
    },
    async hire(cashier) {
      const made = await asMe(() => api().call(BANK_PAY_TILL_HIRE, cashier));
      if (made.ok) return;
      throw new Error(
        isFrozen(made.code) ? 'Your account is frozen, so nobody new starts.' : 'Not added yet. Press again: it stays one cashier.',
      );
    },
    async dismiss(id) {
      const gone = await asMe(() => api().call(BANK_PAY_TILL_FIRE, { id }));
      if (!gone.ok) throw new Error('Not removed yet, so they can still sell. Press again.');
    },
    async enter(staff, pin) {
      const on = await asMe(() => api().call(BANK_PAY_TILL_ENTER, { staff, pin }));
      if (on.ok) return;
      if (on.code === 'bank.till_pin_wrong') throw new Error('This PIN doesn’t fit this link. Ask the owner for both.');
      if (on.code === 'bank.till_pin_locked') throw new Error(on.message || 'Too many wrong PINs. Try again later.');
      throw new Error('The till didn’t open. Press again.');
    },
    async leave() {
      const off = await asMe(() => api().call(BANK_PAY_TILL_LEAVE, undefined));
      if (!off.ok) throw new Error('You’re still at the till. Press again.');
    },
    async day() {
      const read = await asMe(() => api().call(BANK_PAY_TILL_SALES, undefined));
      if (read.ok) return read.data;
      if (read.code === 'NOT_IMPLEMENTED') return null;
      throw new Error('The shop can’t be read right now.');
    },
  };
}
