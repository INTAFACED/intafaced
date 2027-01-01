import {
  BANK_PAY_TILL,
  BANK_PAY_TILL_BOOK,
  BANK_PAY_TILL_CASH,
  BANK_PAY_TILL_CLOSE,
  BANK_PAY_TILL_COUNT,
  BANK_PAY_TILL_DAYS,
  BANK_PAY_TILL_DRAWER,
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
import type { CashKept, ShopPart, ShopSale } from '../../../plug/rooms/shop.ts';
import { keeper } from '../../kept.ts';
import type { CheckoutDeps } from '../checkout-deps.ts';

/** Why the shop's service won't write a cash sale down, however often it is asked. Anything else may have been written down, so it is asked again. */
const NO_CASH: Readonly<Record<string, string>> = {
  'bank.till_drawer': 'The drawer isn’t open. Open it first.',
  'bank.till_split_over': 'That is more than what is left of this bill.',
  'bank.validation_failed': 'This sale can’t be written down like this.',
};
const SHIFT_OVER = 'Your shift is over. Open your link again and type your PIN.';
const ANSWER_MS = 2_500;
type InCash = Pick<ShopSale, 'id' | 'minor' | 'what' | 'by' | 'split' | 'refunded' | 'refunds'> & { atMs: string; given: string };
/** A sale in cash has no code, and nothing of it ever arrives: it is there as soon as somebody wrote it down. */
const inCash = ({ atMs, given, ...one }: InCash): ShopSale => ({
  ...one,
  code: '',
  madeMs: atMs,
  arrivedMs: atMs,
  receipt: null,
  closed: false,
  cash: { given },
});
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
  const kept = keeper(userId, { visitor: false })<readonly CashKept[]>('shop-cash', []),
    now = (): readonly CashKept[] => {
      kept.look();
      const is = kept.read();
      return is.is === 'known' ? is.value : [];
    },
    /** False: this browser keeps nothing, so only the shop's answer makes it safe. */
    change = (id: string, to: (one: CashKept) => CashKept | null): boolean =>
      kept.set(now().flatMap((one) => (one.id === id ? (to(one) ?? []) : one)));
  /** What became of it: in the book, refused, or nobody knows yet. */
  async function write({ atMs: _at, doneMs: _done, why: _why, ...sale }: CashKept): Promise<{ why: string } | 'in' | 'unknown'> {
    const said = await asMe(() => api().call(BANK_PAY_TILL_CASH, sale));
    if (said.ok) {
      change(sale.id, (one) => ({ ...one, doneMs: Date.now(), why: undefined }));
      return 'in';
    }
    const why = said.code ? NO_CASH[said.code] : undefined;
    return why ? { why } : 'unknown';
  }
  /** Whatever still waits goes out again, and a refusal stays until somebody has read it. */
  async function goOut(): Promise<void> {
    for (const one of now()) {
      if (one.doneMs || one.why) continue;
      const said = await write(one);
      if (typeof said === 'object') change(one.id, (was) => ({ ...was, why: said.why }));
    }
  }
  return {
    owner: userId,
    kept,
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
      return { paid: off.data.arrivedMs !== null };
    },
    async openDrawer(drawer) {
      const open = await asMe(() => api().call(BANK_PAY_TILL_DRAWER, drawer));
      if (open.ok) return;
      if (open.code === 'bank.till_shift_over') throw new Error(SHIFT_OVER);
      throw new Error(open.code === 'bank.till_drawer' ? 'The drawer is open already.' : 'Not open yet. Press again: it opens once.');
    },
    async takeCash(sale) {
      const one: CashKept = { ...sale, atMs: String(Date.now()) },
        safe = kept.set([...now().filter(({ id }) => id !== one.id), one]),
        answer = write(one).catch(() => 'unknown' as const),
        said = await (safe ? Promise.race([answer, new Promise<'unknown'>((on) => setTimeout(() => on('unknown'), ANSWER_MS))]) : answer);
      if (typeof said === 'object') {
        change(one.id, () => null);
        throw new Error(said.why);
      }
      if (said === 'unknown' && !safe)
        throw new Error('No answer yet, and this browser can’t keep the sale. Press again: it stays one sale.');
    },
    async settle(id, how) {
      change(id, (one) => (how === 'again' ? { ...one, why: undefined } : null));
      await goOut();
    },
    async count(count) {
      const said = await asMe(() => api().call(BANK_PAY_TILL_COUNT, count));
      if (said.ok) return said.data.fits;
      if (said.code === 'bank.till_shift_over') throw new Error(SHIFT_OVER);
      if (said.code === 'bank.till_cash_moved') throw new Error('Cash went in or out while you counted. Count again.');
      throw new Error(said.code === 'bank.till_drawer' ? 'The drawer is closed already.' : 'Not counted yet. Press again: it counts once.');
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
    async closeDay(id, drawer) {
      const done = await asMe(() => api().call(BANK_PAY_TILL_CLOSE, { id, ...drawer }));
      if (done.ok) return done.data;
      if (done.code === 'bank.till_cash_moved') throw new Error('Cash went in or out while you counted. Count again.');
      if (done.code === 'bank.till_drawer') throw new Error('Count the cash in the drawer first.');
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
      const from = Date.now();
      void goOut().catch(() => undefined);
      const read = await asMe(() => api().call(BANK_PAY_TILL_SALES, undefined));
      if (read.ok) {
        const { cash, ...day } = read.data;
        // What the shop had written down before this was asked stands in its own list from now on.
        if (now().some((one) => one.doneMs && one.doneMs < from)) kept.set(now().filter((one) => !one.doneMs || one.doneMs >= from));
        return { ...day, sales: [...day.sales, ...(cash ?? []).map(inCash)].sort((a, b) => Number(b.madeMs) - Number(a.madeMs)) };
      }
      if (read.code === 'NOT_IMPLEMENTED') return null;
      throw new Error('The shop can’t be read right now.');
    },
  };
}
