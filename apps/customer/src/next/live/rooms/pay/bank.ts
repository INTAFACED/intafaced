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
import type { CheckoutDeps } from '../checkout-deps.ts';
import type { BankPart } from '../../../plug/rooms/bank.ts';
const NOT_NOW = 'This shop can’t be paid right now. Nothing was sent. Pay another way.';
class BankRefusal extends Error {
  override name = 'BankRefusal';
}
/** The service says that there are no bank payments here, which is an answer. One that can't be reached says nothing. */
class NoBankHere extends Error {
  override name = 'NoBankHere';
}
export function bankPay({ api, userId, moved, again }: CheckoutDeps): BankPart {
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
      throw new BankRefusal('What comes back to you has changed. Look at the price again. Nothing was sent.');
    if (!answer.ok && answer.code === 'bank.shop_other_number')
      throw new BankRefusal('This code may not be the shop’s. Scan it again and read the warning. Nothing was sent.');
    // The bill of a shop: the bank says itself whose payment it was.
    if (!answer.ok && answer.code === 'bank.partner_move_conflict' && /already (?:been )?paid/.test(answer.message ?? ''))
      throw new BankRefusal(answer.message);
    if (!answer.ok && answer.code === 'bank.partner_move_conflict')
      throw new BankRefusal('A similar payment is already listed. Check the earlier one before you send another.');
    if (!answer.ok && answer.reason === 'not_supported' && answer.code === 'NOT_IMPLEMENTED')
      throw new NoBankHere('Bank payments aren’t open here yet.');
    if (!answer.ok) throw new Error('The bank hasn’t confirmed this. Check your transfers before trying again.');
    return answer.data;
  }
  async function cancel(choice: { id: string } | { monthlyPlan: string; skip: string }) {
    const orders = await request(() => api().call(BANK_PAY_CANCEL, choice), true);
    moved();
    const who = userId.read();
    if (who) again('next-money-pay-yourself:' + who, 'next-money-partner-holds:' + who, 'next-money-spaces:' + who);
    return orders;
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
    shop: async (code) => (await request(() => api().call(BANK_PAY_SHOP, { code }))).shop,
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
    cancel: (id) => cancel({ id }),
    skipMonth: (monthlyPlan, skip) => cancel({ monthlyPlan, skip }),
    orders: () => request(() => api().call(BANK_PAY_ORDERS, undefined)),
  };
}
