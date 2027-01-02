import {
  BANK_PAY_RECEIVE,
  BANK_PAY_HOME,
  BANK_PAY_ORDERS,
  BANK_PAY_SAVE,
  BANK_PAY_QUOTE,
  BANK_PAY_CANCEL,
  BANK_PAY_SCHEDULE,
  BANK_PAY_SHOP,
  BANK_PAY_SHOP_CODES,
  BANK_PAY_SHOP_ELSEWHERE,
  BANK_PAY_SHOP_OFFERS,
  BANK_PAY_SHOPS_OPEN,
} from '@intafaced/contracts/bank-pay-procedures';
import { press } from '../../pay/asked.ts';
import { createSpends, type SpendDeps } from '../../pay/spend.ts';
import type { CheckoutDeps } from '../checkout-deps.ts';
import type { BankPart, BankPlan, WalletRead } from '../../../plug/rooms/bank.ts';
const NOT_NOW = 'This shop can’t be paid right now. Nothing was sent. Pay another way.';
class BankRefusal extends Error {
  override name = 'BankRefusal';
}
/** Nobody answered before the wallet signed anything, so nothing can leave. Pressed again it is the same payment. */
class Unheard extends BankRefusal {
  readonly unheard = true;
}
/** A no that this file has no words for. `code`: the bank's own name of it, or none where nobody answered. */
class Unconfirmed extends Error {
  constructor(readonly code: string | undefined) {
    super('The bank hasn’t confirmed this. Check your transfers before trying again.');
  }
}
/** The service says that there are no bank payments here, which is an answer. One that can't be reached says nothing. */
class NoBankHere extends Error {
  override name = 'NoBankHere';
}
/** Cents as dollars, as a payment from the wallet names them. */
const dollars = (cents: string): string => `${BigInt(cents) / 100n}.${String(BigInt(cents) % 100n).padStart(2, '0')}`;
function says(agreed: string, wanted: Readonly<Record<string, string | undefined>>): boolean {
  try {
    const said: unknown = JSON.parse(agreed);
    return typeof said === 'object' && said !== null && Object.entries(wanted).every(([name, is]) => Reflect.get(said, name) === is);
  } catch {
    return false;
  }
}
/** Whether the text that gets signed is the bill they read: this code, this many rupiah, this price. */
export const isBill =
  (plan: BankPlan, ours: string) =>
  (agreed: string): boolean =>
    says(agreed, { code: plan.shopCode, currency: plan.currency, minor: plan.minor, debit: plan.debit, ours });
/** The same for a bill: this name, this account, this reference and exactly this much. */
export const isInvoice =
  (plan: BankPlan, { shop, bill }: Pick<WalletRead, 'shop' | 'bill'>) =>
  (agreed: string): boolean => {
    const { reference = '', currency, minor, debit } = plan;
    return !!bill && says(agreed, { to: shop, country: bill.country, account: bill.tail, reference, currency, minor, debit });
  };
export function bankPay(deps: CheckoutDeps & SpendDeps): BankPart {
  const { api, userId, moved, again } = deps,
    spends = createSpends(deps),
    /** What the wallet signed from this page, or may have. */
    signed = new Set<string>(),
    /** What nobody signs any more and the bank hasn't heard of yet, with whose it is. */
    unheard = new Map<string, string>();
  async function request<T>(
    run: () => Promise<{ ok: false; code?: string | undefined; reason?: string; message?: string } | { ok: true; data: T }>,
    cancelling = false,
  ) {
    const user = userId.read();
    if (!user) throw new Error('Sign in to open your payments.');
    const answer = await run();
    if (userId.read() !== user) throw new Error('Open payments again for this account.');
    if (!answer.ok && answer.code === 'bank.partner_insufficient_funds') {
      const free = /^You have \$(\d+\.\d{2}) free\. Nothing was sent\.$/.exec(answer.message ?? '')?.[1];
      throw new BankRefusal(free ? `You have $${free} free. Nothing was sent.` : 'Not enough free in Spending. Nothing was sent.');
    }
    if (!answer.ok && cancelling && answer.code === 'bank.partner_move_conflict')
      throw new BankRefusal('The bank already received this payment. Check its receipt.');
    if (!answer.ok && answer.code === 'bank.personal_transfer_daily_limit_exceeded')
      throw new BankRefusal('That’s more than your limit for 24 hours still has room for. Nothing was sent. Choose a smaller amount.');
    // The shop's partner was asked before any dollars moved, so this is a sure no.
    if (!answer.ok && answer.code === 'bank.shop_not_now') throw new BankRefusal(NOT_NOW);
    if (!answer.ok && answer.code === 'bank.shop_back_changed')
      throw new BankRefusal('The amount you get back changed. Check the price again. Nothing was sent.');
    if (!answer.ok && answer.code === 'bank.shop_other_number')
      throw new BankRefusal('This code may not be the shop’s. Scan it again and read the warning. Nothing was sent.');
    // The bill of a shop: the bank says itself whose payment it was.
    if (!answer.ok && answer.code === 'bank.partner_move_conflict' && /already (?:been )?paid/.test(answer.message ?? ''))
      throw new BankRefusal(answer.message);
    if (!answer.ok && answer.code === 'bank.partner_move_conflict')
      throw new BankRefusal('A similar payment is already listed. Check the earlier one before you send another.');
    if (!answer.ok && answer.reason === 'not_supported' && answer.code === 'NOT_IMPLEMENTED')
      throw new NoBankHere('Bank payments aren’t open here yet.');
    if (!answer.ok) throw new Unconfirmed(answer.code);
    return answer.data;
  }
  async function cancel(choice: { id: string } | { monthlyPlan: string; skip: string }) {
    const orders = await request(() => api().call(BANK_PAY_CANCEL, choice), true);
    moved();
    const who = userId.read();
    if (who) again('next-money-pay-yourself:' + who, 'next-money-partner-holds:' + who, 'next-money-spaces:' + who);
    return orders;
  }
  /** Ends a payment that the wallet never signed, so that its bill is free again. A line that is cut takes this word too, so it goes out again with the next question. */
  async function free(): Promise<void> {
    const user = userId.read();
    for (const [id, whose] of unheard) {
      if (whose !== user) continue;
      const isSilent = await request(() => api().call(BANK_PAY_CANCEL, { id }), true).then(
        () => false,
        (error: unknown) => error instanceof Unconfirmed && error.code === undefined,
      );
      if (isSilent) return;
      unheard.delete(id);
    }
  }
  return {
    receive: () => request(() => api().call(BANK_PAY_RECEIVE, undefined)),
    async home() {
      try {
        return await request(() => api().call(BANK_PAY_HOME, undefined));
      } catch (error) {
        return error instanceof NoBankHere ? { directory: [], payees: [], orders: [], receiving: null } : null;
      }
    },
    async shop(code) {
      // Else their own unsigned payment stands in the way of the next one, and the till waits for it.
      await free();
      return (await request(() => api().call(BANK_PAY_SHOP, { code }))).shop;
    },
    shopsOpen: async () => (await request(() => api().call(BANK_PAY_SHOPS_OPEN, undefined))).open,
    async shopElsewhere(id) {
      const order = await request(() => api().call(BANK_PAY_SHOP_ELSEWHERE, { id }));
      moved();
      return order;
    },
    shopOffers: () => request(() => api().call(BANK_PAY_SHOP_OFFERS, undefined)),
    shopCodes: () => request(() => api().call(BANK_PAY_SHOP_CODES, undefined)),
    save: (details) => request(() => api().call(BANK_PAY_SAVE, details)),
    quote: (payee, minor, shopCode) => request(() => api().call(BANK_PAY_QUOTE, { payee, minor, ...(shopCode ? { shopCode } : {}) })),
    async schedule(plan) {
      const receipt = await request(() => api().call(BANK_PAY_SCHEDULE, plan));
      moved();
      const who = userId.read();
      if (who) again('next-money-pay-yourself:' + who, 'next-money-partner-holds:' + who, 'next-money-spaces:' + who);
      return receipt;
    },
    async announce(plan) {
      const waits = await request(() => api().call(BANK_PAY_SCHEDULE, { ...plan, from: 'wallet', announce: true }));
      moved();
      return waits;
    },
    fromWallet: (plan, { shop, ours, partner, bill, savings, straight }) =>
      press(deps, async (one) => {
        // Nothing leaves by this: it is written down, and the wallet signs next. Pressed again it is the same payment.
        // Where the dollars go straight to the partner, its address is made for one wallet, and for no other one afterwards.
        const payer = straight ? one.from : undefined;
        if (payer === null) throw new BankRefusal('Open your wallet first. Nothing was signed.');
        if (!straight && !partner) throw new Error('The price named nobody who pays the shop');
        const goes = () => request(() => api().call(BANK_PAY_SCHEDULE, { ...plan, from: 'wallet', ...(payer && { payer }) }));
        const { stage } = await goes().catch((error: unknown) => {
          if (error instanceof BankRefusal || signed.has(plan.id)) throw error;
          // The bank answered, and the wallet signed nothing yet, so this is a sure no. Only its own partner that didn't answer it is no answer.
          const code = error instanceof Unconfirmed ? error.code : undefined;
          if (bill && code === 'bank.validation_failed')
            throw new BankRefusal('Check the account, name, amount and date. No new transfer was started.');
          if (code?.startsWith('bank.') && code !== 'bank.partner_unavailable')
            throw new BankRefusal('The bank refused this payment. Nothing was sent.');
          throw new Unheard('The bank couldn’t be reached. Nothing was sent. Try again.');
        });
        if (stage !== 'waiting') return;
        const read = {
          amount: dollars(plan.debit),
          ours: dollars(ours),
          payee: shop,
          savings,
          partner,
          straight,
          fits: bill ? isInvoice(plan, { shop, bill }) : isBill(plan, ours),
        };
        signed.add(plan.id);
        const done = await spends.sign(plan.id, read, one);
        if ('refused' in done) {
          signed.delete(plan.id);
          // Nobody signs this one any more, so the bill is free for another try. Where nobody hears of it, it ends by itself after two minutes.
          const user = userId.read();
          if (user) unheard.set(plan.id, user);
          await free().catch(() => undefined);
          throw new BankRefusal(done.words);
        }
        // Asked again it goes on with it at once, and whoever pays reads how far it is meanwhile. If nobody asks, the bank goes on by itself.
        void goes().then(moved, () => undefined);
      }),
    async savedPart(id) {
      const is = await spends.read(id);
      if (!is.ok) throw new Error('Your wallet’s payment couldn’t be read.');
      return is.data.fromSavings ?? null;
    },
    cancel: (id) => cancel({ id }),
    skipMonth: (monthlyPlan, skip) => cancel({ monthlyPlan, skip }),
    orders: () => request(() => api().call(BANK_PAY_ORDERS, undefined)),
  };
}
